import base64
import io
import logging
import os

os.environ.setdefault("USE_HUB_KERNELS", "0")

import shutil
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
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
DEFAULT_HF_REPO_ID = os.getenv(
    "GRANITE_DOCLING_REPO_ID", "ibm-granite/granite-docling-258M"
).strip() or "ibm-granite/granite-docling-258M"

app = FastAPI(
    title="LabPoc Local OCR Service (Granite Docling V2 500M)",
    version="2.1.0",
)

_CONVERTER_CACHE: dict[tuple[str, bool], Any] = {}
_CONVERTER_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_DOWNLOAD_LOCK = threading.Lock()
_DOWNLOAD_THREAD: threading.Thread | None = None
_RESOLVED_REPO_ID: str | None = None

_DOWNLOAD_STATE: dict[str, Any] = {
    "status": "idle",  # idle | checking | downloading | loading | ready | error
    "model_id": MODEL_PRESET,
    "repo_id": DEFAULT_HF_REPO_ID,
    "progress": 0,
    "downloaded_bytes": 0,
    "total_bytes": 0,
    "speed_bps": 0,
    "eta_seconds": None,
    "current_file": "",
    "files_completed": 0,
    "files_total": 0,
    "phase_fa": "آماده بررسی و دانلود مدل",
    "error": None,
    "started_at": None,
    "finished_at": None,
}

_MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/tiff": ".tif",
    "image/tif": ".tif",
    "image/bmp": ".bmp",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _verify_auth_token(authorization: str | None) -> None:
    expected_token = os.getenv("LOCAL_OCR_API_KEY", "").strip()
    if expected_token:
        provided = (authorization or "").replace("Bearer ", "").strip()
        if provided != expected_token:
            logger.warning(
                "Request rejected: invalid or missing Bearer token (provided=%s)",
                bool(provided),
            )
            raise HTTPException(status_code=401, detail="Invalid OCR service token.")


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


def _resolve_torch_variant() -> str:
    env_variant = os.getenv("TORCH_VARIANT", "").strip().lower()
    if env_variant:
        return env_variant
    try:
        import torch

        cuda_ver = getattr(getattr(torch, "version", None), "cuda", None)
        if cuda_ver:
            return f"cu{str(cuda_ver).replace('.', '')}"
        return "cpu"
    except Exception:
        return "unknown"


def _detect_host_gpu() -> tuple[bool, str | None]:
    """Detect whether an NVIDIA GPU is actually visible via nvidia-smi."""
    nvidia_smi = shutil.which("nvidia-smi")
    if not nvidia_smi:
        return False, None
    try:
        proc = subprocess.run(
            [nvidia_smi, "--query-gpu=name", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if proc.returncode == 0:
            first_line = (proc.stdout or "").strip().splitlines()
            if first_line and first_line[0].strip():
                return True, first_line[0].strip()
    except Exception:
        pass
    return False, None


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


def _resolve_hf_cache_dir() -> Path:
    explicit = os.getenv("HUGGINGFACE_HUB_CACHE", "").strip()
    if explicit:
        return Path(explicit)
    hf_home = os.getenv("HF_HOME", "").strip()
    if hf_home:
        return Path(hf_home) / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def _resolve_model_repo_id() -> str:
    global _RESOLVED_REPO_ID
    if _RESOLVED_REPO_ID:
        return _RESOLVED_REPO_ID

    env_override = os.getenv("GRANITE_DOCLING_REPO_ID", "").strip()
    if env_override:
        _RESOLVED_REPO_ID = env_override
        return _RESOLVED_REPO_ID

    try:
        from docling.datamodel.pipeline_options import VlmConvertOptions

        opts = VlmConvertOptions.from_preset(MODEL_PRESET)
        candidates = [
            getattr(opts, "repo_id", None),
            getattr(getattr(opts, "model_spec", None), "repo_id", None),
            getattr(getattr(opts, "model_spec", None), "default_repo_id", None),
            getattr(getattr(opts, "engine_options", None), "repo_id", None),
        ]
        for attr in ("model_spec", "engine_options"):
            nested = getattr(opts, attr, None)
            if nested is not None:
                model_repo = getattr(nested, "default_repo_id", None) or getattr(
                    nested, "repo_id", None
                )
                candidates.append(model_repo)
                hf_spec = getattr(nested, "repo_id_hf", None)
                candidates.append(hf_spec)
        for cand in candidates:
            if isinstance(cand, str) and "/" in cand.strip():
                _RESOLVED_REPO_ID = cand.strip()
                return _RESOLVED_REPO_ID
    except Exception as exc:
        logger.debug("Could not inspect docling preset repo_id: %s", exc)

    _RESOLVED_REPO_ID = DEFAULT_HF_REPO_ID
    return _RESOLVED_REPO_ID


def _inspect_model_cache(repo_id: str) -> tuple[bool, int]:
    """Check whether weights for repo_id appear cached on disk under HF_HOME."""
    cache_dir = _resolve_hf_cache_dir()
    folder_name = f"models--{repo_id.replace('/', '--')}"
    model_dir = cache_dir / folder_name
    if not model_dir.exists():
        return False, 0

    total_bytes = 0
    has_weights = False
    snapshots_dir = model_dir / "snapshots"
    blobs_dir = model_dir / "blobs"

    try:
        if blobs_dir.exists():
            for p in blobs_dir.iterdir():
                if p.is_file() and not p.name.endswith(".incomplete"):
                    size = p.stat().st_size
                    total_bytes += size
                    if size >= 50 * 1024 * 1024:
                        has_weights = True
        if snapshots_dir.exists():
            for p in snapshots_dir.rglob("*"):
                if p.is_file() or p.is_symlink():
                    name_low = p.name.lower()
                    if name_low.endswith((".safetensors", ".bin", ".gguf", ".pt")):
                        try:
                            sz = p.stat().st_size
                            if sz > 1024 * 1024:
                                has_weights = True
                        except OSError:
                            pass
                    if total_bytes == 0:
                        try:
                            total_bytes += p.stat().st_size
                        except OSError:
                            pass
    except OSError as exc:
        logger.warning("Failed inspecting HF cache %s: %s", model_dir, exc)

    return has_weights, total_bytes


def _update_download_state(**kwargs: Any) -> None:
    with _DOWNLOAD_LOCK:
        _DOWNLOAD_STATE.update(kwargs)


def _get_model_status_snapshot() -> dict[str, Any]:
    repo_id = _resolve_model_repo_id()
    cached_on_disk, disk_size_bytes = _inspect_model_cache(repo_id)
    loaded_in_memory = len(_CONVERTER_CACHE) > 0
    docling_ok = _is_installed("docling")
    torch_ok = _is_installed("torch")
    hf_hub_ok = _is_installed("huggingface_hub")
    cuda_available = _torch_cuda_available()
    cuda_device_name = _torch_cuda_device_name()
    hw_gpu_available, hw_gpu_name = _detect_host_gpu()
    torch_variant = _resolve_torch_variant()

    with _DOWNLOAD_LOCK:
        snap = dict(_DOWNLOAD_STATE)

    snap["repo_id"] = repo_id
    snap["cached_on_disk"] = cached_on_disk
    snap["loaded_in_memory"] = loaded_in_memory
    snap["disk_size_bytes"] = disk_size_bytes
    snap["packages"] = {
        "docling": docling_ok,
        "torch": torch_ok,
        "huggingface_hub": hf_hub_ok,
    }
    snap["cuda"] = {
        "torch": cuda_available,
        "hardware_available": hw_gpu_available or cuda_available,
        "device_name": cuda_device_name or hw_gpu_name,
        "torch_variant": torch_variant,
    }

    if snap["status"] == "idle" and (cached_on_disk or loaded_in_memory):
        snap["status"] = "ready"
        snap["progress"] = 100
        snap["downloaded_bytes"] = disk_size_bytes
        snap["total_bytes"] = disk_size_bytes
        snap["phase_fa"] = (
            "مدل در حافظه بارگذاری و آماده استفاده است"
            if loaded_in_memory
            else "وزن‌های مدل روی سرور ذخیره و آماده استفاده هستند"
        )

    return snap


def _build_progress_tqdm_class(
    started_monotonic: float,
    total_bytes_estimate: int,
    file_sizes: dict[str, int],
):
    from tqdm.auto import tqdm as BaseTqdm

    shared = {
        "downloaded": 0,
        "total": total_bytes_estimate,
        "files_done": 0,
    }
    shared_lock = threading.Lock()

    class HubProgressTqdm(BaseTqdm):  # type: ignore[misc,valid-type]
        def __init__(self, *args: Any, **kwargs: Any):
            self._is_bytes = kwargs.get("unit") in ("B", "iB")
            self._desc = str(kwargs.get("desc") or "").strip()
            self._local_pos = 0
            if kwargs.get("total") and not self._is_bytes:
                _update_download_state(files_total=int(kwargs["total"]))
            kwargs["disable"] = False
            super().__init__(*args, **kwargs)

        def update(self, n: Any = 1) -> bool | None:
            res = super().update(n)
            try:
                inc = int(n or 0)
            except (TypeError, ValueError):
                inc = 0
            if inc <= 0:
                return res

            with shared_lock:
                if self._is_bytes:
                    self._local_pos += inc
                    shared["downloaded"] += inc
                    effective_total = max(shared["total"], shared["downloaded"], 1)
                    raw_pct = (shared["downloaded"] / effective_total) * 90.0
                    pct = max(1, min(90, int(round(raw_pct))))
                    elapsed = max(0.25, time.perf_counter() - started_monotonic)
                    speed = int(shared["downloaded"] / elapsed)
                    remaining = max(0, effective_total - shared["downloaded"])
                    eta = int(remaining / speed) if speed > 1024 else None
                    current_file = self._desc or ""
                    if current_file in file_sizes and not current_file.endswith(
                        "%"
                    ):
                        pass
                    _update_download_state(
                        status="downloading",
                        progress=pct,
                        downloaded_bytes=shared["downloaded"],
                        total_bytes=effective_total,
                        speed_bps=speed,
                        eta_seconds=eta,
                        current_file=current_file[:120],
                        phase_fa="در حال دانلود وزن‌های مدل Granite Docling V2...",
                    )
                else:
                    if "fetching" in self._desc.lower():
                        shared["files_done"] += inc
                        _update_download_state(files_completed=shared["files_done"])
            return res

    return HubProgressTqdm


def _download_worker(warmup: bool = True, use_gpu: bool = True) -> None:
    repo_id = _resolve_model_repo_id()
    started_monotonic = time.perf_counter()

    _update_download_state(
        status="checking",
        repo_id=repo_id,
        progress=2,
        downloaded_bytes=0,
        total_bytes=0,
        speed_bps=0,
        eta_seconds=None,
        current_file="",
        files_completed=0,
        files_total=0,
        phase_fa="در حال بررسی فایل‌ها و حافظه نهان مدل...",
        error=None,
        started_at=_utc_now_iso(),
        finished_at=None,
    )

    try:
        if not _is_installed("huggingface_hub"):
            raise RuntimeError("پکیج huggingface_hub در سرویس OCR نصب نشده است.")

        from huggingface_hub import HfApi, snapshot_download

        api = HfApi()
        total_bytes_estimate = 0
        file_sizes: dict[str, int] = {}
        try:
            info = api.model_info(repo_id=repo_id, files_metadata=True)
            for sib in info.siblings or []:
                fname = str(getattr(sib, "rfilename", "") or "")
                sz = int(getattr(sib, "size", 0) or 0)
                if fname and sz > 0:
                    # Skip huge alternate formats we don't need if duplicated? Keep standard safetensors/config
                    if fname.endswith((".onnx", ".onnx_data", ".ot", ".h5")):
                        continue
                    file_sizes[fname] = sz
                    total_bytes_estimate += sz
        except Exception as exc:
            logger.warning("Could not fetch HF model_info metadata for %s: %s", repo_id, exc)

        _update_download_state(
            status="downloading",
            progress=4,
            total_bytes=total_bytes_estimate,
            files_total=len(file_sizes),
            phase_fa="در حال دریافت وزن‌های مدل از Hugging Face...",
        )

        tqdm_cls: Any = None
        if _is_installed("tqdm"):
            tqdm_cls = _build_progress_tqdm_class(
                started_monotonic=started_monotonic,
                total_bytes_estimate=total_bytes_estimate,
                file_sizes=file_sizes,
            )

        cache_dir = _resolve_hf_cache_dir()
        cache_dir.mkdir(parents=True, exist_ok=True)

        ignore_patterns = ["*.onnx", "*.onnx_data", "*.ot", "*.h5", "*.msgpack"]
        dl_kwargs: dict[str, Any] = {
            "repo_id": repo_id,
            "cache_dir": str(cache_dir),
            "ignore_patterns": ignore_patterns,
        }
        if tqdm_cls is not None:
            dl_kwargs["tqdm_class"] = tqdm_cls

        snapshot_download(**dl_kwargs)

        cached_ok, disk_size = _inspect_model_cache(repo_id)
        final_bytes = max(disk_size, total_bytes_estimate)

        if warmup and _is_installed("docling") and _is_installed("torch"):
            _update_download_state(
                status="loading",
                progress=92,
                downloaded_bytes=final_bytes,
                total_bytes=final_bytes,
                speed_bps=0,
                eta_seconds=None,
                current_file="",
                phase_fa="در حال بارگذاری مدل در حافظه و آماده‌سازی خط لوله OCR...",
            )
            _get_converter(use_gpu)

        _update_download_state(
            status="ready",
            progress=100,
            downloaded_bytes=disk_size if cached_ok else final_bytes,
            total_bytes=disk_size if cached_ok else final_bytes,
            speed_bps=0,
            eta_seconds=0,
            current_file="",
            phase_fa="مدل Granite Docling V2 (500M) با موفقیت آماده استفاده شد.",
            error=None,
            finished_at=_utc_now_iso(),
        )
        logger.info(
            "Model download completed -> repo=%s disk_size=%d warmup=%s",
            repo_id,
            disk_size,
            warmup,
        )
    except Exception as exc:
        logger.exception("Model download failed for %s", repo_id)
        _update_download_state(
            status="error",
            speed_bps=0,
            eta_seconds=None,
            phase_fa="خطا در دانلود یا آماده‌سازی مدل OCR",
            error=str(exc)[:400],
            finished_at=_utc_now_iso(),
        )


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


class ModelDownloadRequest(BaseModel):
    warmup: bool = True
    use_gpu: bool = True


@app.get("/health")
def health():
    docling_ok = _is_installed("docling")
    torch_ok = _is_installed("torch")
    ready = docling_ok and torch_ok
    engines = {
        MODEL_PRESET: ready,
        "docling": docling_ok,
    }
    model_snap = _get_model_status_snapshot()
    cuda = model_snap["cuda"]
    logger.info(
        "GET /health -> engines=%s cuda=%s model_status=%s",
        engines,
        cuda,
        model_snap["status"],
    )
    return {
        "ok": True,
        "engine": MODEL_PRESET,
        "engines": engines,
        "cuda": cuda,
        "output_format": "markdown",
        "model": {
            "status": model_snap["status"],
            "progress": model_snap["progress"],
            "repo_id": model_snap["repo_id"],
            "cached_on_disk": model_snap["cached_on_disk"],
            "loaded_in_memory": model_snap["loaded_in_memory"],
            "disk_size_bytes": model_snap["disk_size_bytes"],
        },
    }


@app.get("/model/status")
def model_status(authorization: str | None = Header(default=None)):
    _verify_auth_token(authorization)
    return _get_model_status_snapshot()


@app.post("/model/download", status_code=202)
def model_download(
    req: ModelDownloadRequest | None = None,
    authorization: str | None = Header(default=None),
):
    global _DOWNLOAD_THREAD
    _verify_auth_token(authorization)

    payload = req or ModelDownloadRequest()

    with _DOWNLOAD_LOCK:
        active_thread = _DOWNLOAD_THREAD is not None and _DOWNLOAD_THREAD.is_alive()
        current_status = _DOWNLOAD_STATE["status"]

    if active_thread or current_status in ("checking", "downloading", "loading"):
        return _get_model_status_snapshot()

    _DOWNLOAD_THREAD = threading.Thread(
        target=_download_worker,
        kwargs={"warmup": payload.warmup, "use_gpu": payload.use_gpu},
        daemon=True,
        name="granite-docling-downloader",
    )
    _DOWNLOAD_THREAD.start()
    return _get_model_status_snapshot()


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