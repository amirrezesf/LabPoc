import base64
import io
import logging
import os
import re
import sys
import time
from typing import Any, Literal

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from PIL import Image
from pydantic import BaseModel, Field

logger = logging.getLogger("ocr_service")
if not logger.handlers:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        logging.Formatter("%(asctime)s [ocr-service] %(levelname)s: %(message)s")
    )
    logger.addHandler(handler)
logger.setLevel(logging.INFO)
logger.propagate = False

app = FastAPI(title="LabPoc Local OCR Service (PaddleOCR & EasyOCR)", version="1.1.0")

_PADDLE_CACHE: dict[str, Any] = {}
_PADDLE_TABLE_CACHE: dict[str, Any] = {}
_EASYOCR_CACHE: dict[str, Any] = {}


def _is_installed(module_name: str) -> bool:
    try:
        __import__(module_name)
        return True
    except Exception:
        return False


# ---------------------------------------------------------------------------
# GPU / CUDA detection
# ---------------------------------------------------------------------------
def _paddle_cuda_available() -> bool:
    """True only if paddlepaddle-gpu is installed AND a CUDA device is visible."""
    try:
        import paddle

        return bool(
            paddle.device.is_compiled_with_cuda()
            and paddle.device.cuda.device_count() > 0
        )
    except Exception:
        return False


def _torch_cuda_available() -> bool:
    """True only if a CUDA-enabled PyTorch is installed AND a CUDA device is visible."""
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _resolve_paddle_device(use_gpu: bool) -> str:
    """Return 'gpu:0' if the caller wants GPU and CUDA is usable, else 'cpu'."""
    if use_gpu:
        if _paddle_cuda_available():
            return "gpu:0"
        logger.warning(
            "use_gpu=True but Paddle CUDA is not available "
            "(install paddlepaddle-gpu and check drivers); falling back to CPU."
        )
    return "cpu"


def _resolve_easyocr_gpu(use_gpu: bool) -> bool:
    """Return True if the caller wants GPU and CUDA-enabled torch can see a device."""
    if use_gpu:
        if _torch_cuda_available():
            return True
        logger.warning(
            "use_gpu=True but torch CUDA is not available "
            "(install a CUDA build of PyTorch and check drivers); falling back to CPU."
        )
    return False


def _is_predominantly_rtl(text: str) -> bool:
    rtl = len(re.findall(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]", text))
    ltr = len(re.findall(r"[A-Za-z0-9]", text))
    return rtl > ltr


def _reconstruct_table_lines(items: list[dict[str, Any]]) -> str:
    if not items:
        return ""

    positioned = []
    for item in items:
        bbox = item.get("bbox") or []
        txt = str(item.get("text") or "").strip()
        if not txt or len(bbox) < 4:
            continue
        xs = [float(p[0]) for p in bbox]
        ys = [float(p[1]) for p in bbox]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        positioned.append(
            {
                "text": txt,
                "min_x": min_x,
                "max_x": max_x,
                "mid_y": (min_y + max_y) / 2.0,
                "height": max(4.0, max_y - min_y),
            }
        )

    if not positioned:
        return "\n".join(str(i.get("text") or "").strip() for i in items if i.get("text"))

    positioned.sort(key=lambda w: w["mid_y"])
    rows: list[dict[str, Any]] = []
    for w in positioned:
        matched = None
        for row in reversed(rows):
            tol = max(8.0, max(row["avg_h"], w["height"]) * 0.55)
            if abs(w["mid_y"] - row["anchor_y"]) <= tol:
                matched = row
                break
            if w["mid_y"] - row["anchor_y"] > tol * 2:
                break
        if matched:
            matched["items"].append(w)
            n = len(matched["items"])
            matched["anchor_y"] = (matched["anchor_y"] * (n - 1) + w["mid_y"]) / n
            matched["avg_h"] = (matched["avg_h"] * (n - 1) + w["height"]) / n
        else:
            rows.append({"anchor_y": w["mid_y"], "avg_h": w["height"], "items": [w]})

    out_lines: list[str] = []
    for row in rows:
        by_x = sorted(row["items"], key=lambda w: w["min_x"])
        gap_threshold = max(14.0, row["avg_h"] * 1.45)
        cells: list[list[dict[str, Any]]] = []
        for w in by_x:
            if not cells or (w["min_x"] - cells[-1][-1]["max_x"]) > gap_threshold:
                cells.append([w])
            else:
                cells[-1].append(w)

        formatted_cells: list[str] = []
        for cell in cells:
            sample = " ".join(c["text"] for c in cell)
            if _is_predominantly_rtl(sample):
                ordered = sorted(cell, key=lambda c: c["max_x"], reverse=True)
            else:
                ordered = cell
            formatted_cells.append(" ".join(c["text"] for c in ordered))

        out_lines.append(" | ".join(formatted_cells))

    return "\n".join(out_lines)


def _paddle_backend_kwargs(device: str) -> dict[str, Any]:
    """
    GPU  -> native Paddle backend on CUDA (requires paddlepaddle-gpu).
    CPU  -> ONNX Runtime backend (same behavior as before).
    """
    if device.startswith("gpu"):
        return {"device": device}
    return {"engine": "onnxruntime", "device": "cpu"}


def _get_paddle_ocr(lang: str, use_gpu: bool):
    from paddleocr import PaddleOCR

    device = _resolve_paddle_device(use_gpu)
    key = f"{lang}:{device}"
    if key not in _PADDLE_CACHE:
        logger.info("Initializing PaddleOCR model (lang=%s, device=%s)...", lang, device)
        try:
            _PADDLE_CACHE[key] = PaddleOCR(
                lang=lang,
                use_textline_orientation=True,
                **_paddle_backend_kwargs(device),
            )
            logger.info("PaddleOCR initialized and cached for key=%s", key)
        except Exception:
            logger.exception("Failed to initialize PaddleOCR (key=%s)", key)
            raise
    return _PADDLE_CACHE[key]


def _get_paddle_structure(lang: str, use_gpu: bool):
    from paddleocr import PPStructureV3

    device = _resolve_paddle_device(use_gpu)
    key = f"table:{lang}:{device}"
    if key not in _PADDLE_TABLE_CACHE:
        logger.info("Initializing PPStructureV3 model (lang=%s, device=%s)...", lang, device)
        try:
            _PADDLE_TABLE_CACHE[key] = PPStructureV3(
                lang=lang,
                use_table_recognition=True,
                **_paddle_backend_kwargs(device),
            )
            logger.info("PPStructureV3 initialized and cached for key=%s", key)
        except Exception:
            logger.exception("Failed to initialize PPStructureV3 (key=%s)", key)
            raise
    return _PADDLE_TABLE_CACHE[key]


def _get_easyocr_reader(languages: list[str], use_gpu: bool):
    import easyocr

    gpu = _resolve_easyocr_gpu(use_gpu)
    key = f"{','.join(sorted(languages))}:{gpu}"
    if key not in _EASYOCR_CACHE:
        logger.info("Initializing EasyOCR reader (languages=%s, gpu=%s)...", languages, gpu)
        try:
            _EASYOCR_CACHE[key] = easyocr.Reader(languages, gpu=gpu)
            logger.info("EasyOCR reader initialized and cached for key=%s", key)
        except Exception:
            logger.exception("Failed to initialize EasyOCR reader (key=%s)", key)
            raise
    return _EASYOCR_CACHE[key]


class OcrRequest(BaseModel):
    image_base64: str
    mime_type: str = "image/jpeg"
    engine: Literal["paddleocr", "easyocr"] = "easyocr"
    languages: list[str] = Field(default_factory=lambda: ["fa", "en"])
    use_table_structure: bool = True
    reconstruct_lines: bool = True
    use_gpu: bool = True  # True -> use CUDA if available, otherwise CPU


@app.get("/health")
def health():
    engines = {
        "paddleocr": _is_installed("paddleocr"),
        "easyocr": _is_installed("easyocr"),
    }
    cuda = {
        "paddle": _paddle_cuda_available(),
        "torch": _torch_cuda_available(),
    }
    logger.info("GET /health -> engines=%s cuda=%s", engines, cuda)
    return {
        "ok": True,
        "engines": engines,
        "cuda": cuda,
    }


@app.post("/ocr")
def run_ocr(
    req: OcrRequest,
    authorization: str | None = Header(default=None),
):
    started = time.perf_counter()
    logger.info(
        "POST /ocr received -> engine=%s languages=%s table_structure=%s reconstruct_lines=%s use_gpu=%s mime=%s b64_len=%d",
        req.engine,
        req.languages,
        req.use_table_structure,
        req.reconstruct_lines,
        req.use_gpu,
        req.mime_type,
        len(req.image_base64 or ""),
    )

    expected_token = os.getenv("LOCAL_OCR_API_KEY", "").strip()
    if expected_token:
        provided = (authorization or "").replace("Bearer ", "").strip()
        if provided != expected_token:
            logger.warning("POST /ocr rejected: invalid or missing Bearer token (provided=%s)", bool(provided))
            raise HTTPException(status_code=401, detail="Invalid OCR service token.")

    try:
        raw_bytes = base64.b64decode(req.image_base64)
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        img_np = np.array(image)
        logger.info("Decoded image -> bytes=%d shape=%s", len(raw_bytes), img_np.shape)
    except Exception as exc:
        logger.exception("Failed to decode image payload")
        raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}")

    lines: list[dict[str, Any]] = []
    confidences: list[float] = []
    table_chunks: list[str] = []

    try:
        if req.engine == "easyocr":
            if not _is_installed("easyocr"):
                logger.error("EasyOCR requested but easyocr package is not installed")
                raise HTTPException(status_code=503, detail="easyocr is not installed.")
            langs = req.languages or ["fa", "en"]
            reader = _get_easyocr_reader(langs, req.use_gpu)
            logger.info("Running EasyOCR readtext (langs=%s)...", langs)
            results = reader.readtext(img_np, detail=1, paragraph=False)
            for bbox, text, conf in results:
                clean = str(text or "").strip()
                if not clean:
                    continue
                c = float(conf)
                confidences.append(c)
                lines.append(
                    {
                        "text": clean,
                        "confidence": c,
                        "bbox": [[float(pt[0]), float(pt[1])] for pt in bbox],
                    }
                )
        else:
            if not _is_installed("paddleocr"):
                logger.error("PaddleOCR requested but paddleocr package is not installed")
                raise HTTPException(status_code=503, detail="paddleocr is not installed.")
            paddle_lang = "fa" if any(l.lower().startswith("fa") for l in req.languages) else "en"

            if req.use_table_structure:
                try:
                    struct_engine = _get_paddle_structure(paddle_lang, req.use_gpu)
                    logger.info("Running PPStructureV3.predict (lang=%s)...", paddle_lang)
                    for region in struct_engine.predict(img_np):
                        html = str(region.get("html") or "").strip()
                        if html:
                            table_chunks.append(html)
                        markdown = str(region.get("markdown") or "").strip()
                        if markdown:
                            table_chunks.append(markdown)
                    logger.info("PPStructureV3 produced %d table chunks", len(table_chunks))
                except Exception:
                    logger.exception("PPStructureV3 failed; falling back to PaddleOCR.predict")
                    table_chunks = []

            if not lines and not table_chunks:
                ocr = _get_paddle_ocr(paddle_lang, req.use_gpu)
                logger.info("Running PaddleOCR.predict (lang=%s)...", paddle_lang)
                result = ocr.predict(img_np) or []
                for page in result:
                    texts = page.get("rec_texts") or []
                    scores = page.get("rec_scores") or []
                    boxes = page.get("rec_polys") or page.get("dt_polys") or []
                    for index, text in enumerate(texts):
                        clean = str(text or "").strip()
                        if not clean:
                            continue
                        c = float(scores[index]) if index < len(scores) else 0.85
                        confidences.append(c)
                        item: dict[str, Any] = {"text": clean, "confidence": c}
                        if index < len(boxes):
                            item["bbox"] = [
                                [float(pt[0]), float(pt[1])] for pt in boxes[index]
                            ]
                        lines.append(item)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Unhandled OCR execution error (engine=%s)", req.engine)
        raise HTTPException(status_code=500, detail=f"OCR execution failed ({req.engine}): {exc}")

    if table_chunks:
        text_part = (
            _reconstruct_table_lines(lines)
            if req.reconstruct_lines and lines
            else "\n".join(l["text"] for l in lines)
        )
        extracted_text = "\n\n".join(p for p in [text_part, *table_chunks] if p).strip()
    elif req.reconstruct_lines and any("bbox" in l for l in lines):
        extracted_text = _reconstruct_table_lines(lines)
    else:
        extracted_text = "\n".join(l["text"] for l in lines)

    quality_score = (
        int(round((sum(confidences) / len(confidences)) * 100))
        if confidences
        else (85 if len(extracted_text) >= 20 else 15)
    )
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    logger.info(
        "POST /ocr completed -> engine=%s lines=%d table_chunks=%d chars=%d quality=%d elapsed=%dms",
        req.engine,
        len(lines),
        len(table_chunks),
        len(extracted_text),
        quality_score,
        elapsed_ms,
    )

    return {
        "engine": req.engine,
        "extracted_text": extracted_text,
        "quality_score": max(0, min(100, quality_score)),
        "lines": lines,
    }