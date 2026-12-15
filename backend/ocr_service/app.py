import base64
import io
import logging
import os

os.environ.setdefault("USE_HUB_KERNELS", "0")

import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Literal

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

MODEL_PRESET = "granite_docling_v2_500m"

app = FastAPI(
    title="LabPoc Local OCR Service (Granite Docling V2 500M)",
    version="2.0.0",
)

_CONVERTER_CACHE: dict[tuple[str, bool], Any] = {}
_CONVERTER_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()

_MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/tiff": ".tif",
    "image/tif": ".tif",
    "image/bmp": ".bmp",
}


def _is_installed(module_name: str) -> bool:
    try:
        __import__(module_name)
        return True
    except Exception:
        return False


def _torch_cuda_available() -> bool:
    """True only if a CUDA-enabled PyTorch is installed AND a CUDA device is visible."""
    try:
        import torch

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _torch_cuda_device_name() -> str | None:
    try:
        import torch

        if torch.cuda.is_available():
            return str(torch.cuda.get_device_properties(0).name)
    except Exception:
        pass
    return None


def _resolve_device(use_gpu: bool) -> str:
    if use_gpu:
        if _torch_cuda_available():
            return "cuda"
        logger.warning(
            "use_gpu=True but PyTorch CUDA is not available; falling back to CPU."
        )
    return "cpu"


def _resolve_flash_attn() -> bool:
    raw = os.getenv("GRANITE_USE_FLASH_ATTN", "0").strip().lower()
    return raw in ("1", "true", "yes", "on")


def _get_converter(use_gpu: bool):
    from docling.datamodel.accelerator_options import (
        AcceleratorDevice,
        AcceleratorOptions,
    )
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import (
        VlmConvertOptions,
        VlmPipelineOptions,
    )
    from docling.document_converter import DocumentConverter, ImageFormatOption
    from docling.pipeline.vlm_pipeline import VlmPipeline

    device_str = _resolve_device(use_gpu)
    use_flash_attn = _resolve_flash_attn() if device_str == "cuda" else False
    cache_key = (device_str, use_flash_attn)

    with _CONVERTER_LOCK:
        if cache_key not in _CONVERTER_CACHE:
            logger.info(
                "Initializing Granite Docling V2 converter (preset=%s, device=%s, flash_attn=%s)...",
                MODEL_PRESET,
                device_str,
                use_flash_attn,
            )
            started = time.perf_counter()
            vlm_options = VlmConvertOptions.from_preset(MODEL_PRESET)
            accel = AcceleratorOptions(
                device=(
                    AcceleratorDevice.CUDA
                    if device_str == "cuda"
                    else AcceleratorDevice.CPU
                ),
                num_threads=os.cpu_count() or 4,
            )
            if use_flash_attn:
                accel.cuda_use_flash_attention2 = True

            pipeline_options = VlmPipelineOptions(
                vlm_options=vlm_options,
                accelerator_options=accel,
            )
            converter = DocumentConverter(
                allowed_formats=[InputFormat.IMAGE],
                format_options={
                    InputFormat.IMAGE: ImageFormatOption(
                        pipeline_cls=VlmPipeline,
                        pipeline_options=pipeline_options,
                    )
                },
            )
            converter.initialize_pipeline(InputFormat.IMAGE)
            _CONVERTER_CACHE[cache_key] = converter
            logger.info(
                "Granite Docling V2 ready in %.2fs (key=%s)",
                time.perf_counter() - started,
                cache_key,
            )
        return _CONVERTER_CACHE[cache_key]


class OcrRequest(BaseModel):
    image_base64: str
    mime_type: str = "image/jpeg"
    engine: str = MODEL_PRESET
    languages: list[str] = Field(default_factory=lambda: ["fa", "en"])
    use_table_structure: bool = True
    reconstruct_lines: bool = True
    use_gpu: bool = True  # True -> use CUDA if available, otherwise CPU
    output_format: Literal["markdown", "text"] = "markdown"


@app.get("/health")
def health():
    docling_ok = _is_installed("docling")
    torch_ok = _is_installed("torch")
    ready = docling_ok and torch_ok
    engines = {
        MODEL_PRESET: ready,
        "docling": docling_ok,
    }
    cuda = {
        "torch": _torch_cuda_available(),
        "device_name": _torch_cuda_device_name(),
    }
    logger.info("GET /health -> engines=%s cuda=%s", engines, cuda)
    return {
        "ok": True,
        "engine": MODEL_PRESET,
        "engines": engines,
        "cuda": cuda,
        "output_format": "markdown",
    }


@app.post("/ocr")
def run_ocr(
    req: OcrRequest,
    authorization: str | None = Header(default=None),
):
    started = time.perf_counter()
    logger.info(
        "POST /ocr received -> engine=%s output_format=%s use_gpu=%s mime=%s b64_len=%d",
        req.engine,
        req.output_format,
        req.use_gpu,
        req.mime_type,
        len(req.image_base64 or ""),
    )

    expected_token = os.getenv("LOCAL_OCR_API_KEY", "").strip()
    if expected_token:
        provided = (authorization or "").replace("Bearer ", "").strip()
        if provided != expected_token:
            logger.warning(
                "POST /ocr rejected: invalid or missing Bearer token (provided=%s)",
                bool(provided),
            )
            raise HTTPException(status_code=401, detail="Invalid OCR service token.")

    if not _is_installed("docling") or not _is_installed("torch"):
        logger.error("Granite Docling requested but docling/torch is not installed")
        raise HTTPException(
            status_code=503,
            detail="docling and torch packages are required for granite_docling_v2_500m.",
        )

    try:
        raw_bytes = base64.b64decode(req.image_base64)
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw_bytes)) as img:
            width, height = img.size
            pil_format = (img.format or "").lower()
        logger.info(
            "Decoded image -> bytes=%d size=%dx%d format=%s",
            len(raw_bytes),
            width,
            height,
            pil_format or req.mime_type,
        )
    except Exception as exc:
        logger.exception("Failed to decode image payload")
        raise HTTPException(status_code=400, detail=f"Invalid image payload: {exc}")

    ext = _MIME_TO_EXT.get(
        (req.mime_type or "").lower().split(";")[0].strip(),
        f".{pil_format}" if pil_format else ".jpg",
    )
    if ext == ".jpeg":
        ext = ".jpg"

    tmp_path: str | None = None
    try:
        from docling.datamodel.base_models import ConversionStatus

        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp.write(raw_bytes)
            tmp_path = tmp.name

        converter = _get_converter(req.use_gpu)
        with _INFER_LOCK:
            result = converter.convert(str(Path(tmp_path)), raises_on_error=False)

        if result.status not in (
            ConversionStatus.SUCCESS,
            ConversionStatus.PARTIAL_SUCCESS,
        ):
            logger.error(
                "Granite Docling conversion failed -> status=%s errors=%s",
                result.status,
                result.errors,
            )
            raise HTTPException(
                status_code=500,
                detail=f"Granite Docling conversion failed: {result.errors}",
            )

        if req.output_format == "text":
            extracted_text = (result.document.export_to_text() or "").strip()
        else:
            extracted_text = (result.document.export_to_markdown() or "").strip()
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Unhandled OCR execution error (engine=%s)", MODEL_PRESET)
        raise HTTPException(
            status_code=500,
            detail=f"OCR execution failed ({MODEL_PRESET}): {exc}",
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    lines = [
        {"text": ln.strip(), "confidence": 0.92}
        for ln in extracted_text.splitlines()
        if ln.strip()
    ]
    char_count = len(extracted_text)
    quality_score = 92 if char_count >= 40 else (70 if char_count >= 15 else 15)
    elapsed_ms = int((time.perf_counter() - started) * 1000)

    logger.info(
        "POST /ocr completed -> engine=%s format=%s lines=%d chars=%d quality=%d elapsed=%dms",
        MODEL_PRESET,
        req.output_format,
        len(lines),
        char_count,
        quality_score,
        elapsed_ms,
    )

    return {
        "engine": MODEL_PRESET,
        "output_format": req.output_format,
        "extracted_text": extracted_text,
        "markdown": extracted_text if req.output_format == "markdown" else "",
        "quality_score": max(0, min(100, quality_score)),
        "lines": lines,
    }