import base64
import io
import os
import re
from typing import Any, Literal

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from PIL import Image
from pydantic import BaseModel, Field

app = FastAPI(title="LabPoc Local OCR Service (PaddleOCR & EasyOCR)", version="1.0.0")

_PADDLE_CACHE: dict[str, Any] = {}
_PADDLE_TABLE_CACHE: dict[str, Any] = {}
_EASYOCR_CACHE: dict[str, Any] = {}


def _is_installed(module_name: str) -> bool:
    try:
        __import__(module_name)
        return True
    except Exception:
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


def _get_paddle_ocr(lang: str, use_gpu: bool):
    from paddleocr import PaddleOCR

    key = f"{lang}:{use_gpu}"
    if key not in _PADDLE_CACHE:
        _PADDLE_CACHE[key] = PaddleOCR(
            use_angle_cls=True,
            lang=lang,
            use_gpu=use_gpu,
            show_log=False,
        )
    return _PADDLE_CACHE[key]


def _get_paddle_structure(lang: str, use_gpu: bool):
    from paddleocr import PPStructure

    key = f"table:{lang}:{use_gpu}"
    if key not in _PADDLE_TABLE_CACHE:
        _PADDLE_TABLE_CACHE[key] = PPStructure(
            table=True,
            ocr=True,
            lang=lang,
            use_gpu=use_gpu,
            show_log=False,
        )
    return _PADDLE_TABLE_CACHE[key]


def _get_easyocr_reader(languages: list[str], use_gpu: bool):
    import easyocr

    key = f"{','.join(sorted(languages))}:{use_gpu}"
    if key not in _EASYOCR_CACHE:
        _EASYOCR_CACHE[key] = easyocr.Reader(languages, gpu=use_gpu)
    return _EASYOCR_CACHE[key]


class OcrRequest(BaseModel):
    image_base64: str
    mime_type: str = "image/jpeg"
    engine: Literal["paddleocr", "easyocr"] = "paddleocr"
    languages: list[str] = Field(default_factory=lambda: ["fa", "en"])
    use_table_structure: bool = True
    reconstruct_lines: bool = True
    use_gpu: bool = False


@app.get("/health")
def health():
    return {
        "ok": True,
        "engines": {
            "paddleocr": _is_installed("paddleocr"),
            "easyocr": _is_installed("easyocr"),
        },
    }


@app.post("/ocr")
def run_ocr(
    req: OcrRequest,
    authorization: str | None = Header(default=None),
):
    expected_token = os.getenv("LOCAL_OCR_API_KEY", "").strip()
    if expected_token:
        provided = (authorization or "").replace("Bearer ", "").strip()
        if provided != expected_token:
            raise HTTPException(status_code=401, detail="Invalid OCR service token.")

    try:
        raw_bytes = base64.b64decode(req.image_base64)
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        img_np = np.array(image)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}")

    lines: list[dict[str, Any]] = []
    confidences: list[float] = []
    table_chunks: list[str] = []

    if req.engine == "easyocr":
        if not _is_installed("easyocr"):
            raise HTTPException(status_code=503, detail="easyocr is not installed.")
        langs = req.languages or ["fa", "en"]
        reader = _get_easyocr_reader(langs, req.use_gpu)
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
            raise HTTPException(status_code=503, detail="paddleocr is not installed.")
        paddle_lang = "fa" if any(l.lower().startswith("fa") for l in req.languages) else "en"

        if req.use_table_structure:
            try:
                struct_engine = _get_paddle_structure(paddle_lang, req.use_gpu)
                regions = struct_engine(img_np)
                for region in regions:
                    if region.get("type") == "table":
                        html = (region.get("res") or {}).get("html", "")
                        if html:
                            table_chunks.append(html)
                    else:
                        for item in region.get("res") or []:
                            txt = str(item.get("text") or "").strip()
                            conf = float(item.get("confidence") or 0.85)
                            if txt:
                                confidences.append(conf)
                                lines.append({"text": txt, "confidence": conf})
            except Exception:
                table_chunks = []

        if not lines and not table_chunks:
            ocr = _get_paddle_ocr(paddle_lang, req.use_gpu)
            result = ocr.ocr(img_np, cls=True) or []
            for page_res in result:
                if not page_res:
                    continue
                for entry in page_res:
                    bbox, (text, conf) = entry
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

    return {
        "engine": req.engine,
        "extracted_text": extracted_text,
        "quality_score": max(0, min(100, quality_score)),
        "lines": lines,
    }
