import json
import logging
import re
import threading
import traceback as tb_module
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    import fcntl
except ImportError:  # pragma: no cover
    fcntl = None  # type: ignore[assignment]

MAX_LOG_BYTES = 2 * 1024 * 1024  # 2 MB rotation threshold
KEEP_TAIL_LINES = 1000

SAFE_KEY_NAMES = {
    "apikeyenvvar",
    "api_key_env_var",
    "azuredockeyenvvar",
    "azure_doc_key_env_var",
    "googlevisionkeyenvvar",
    "google_vision_key_env_var",
    "localocrkeyenvvar",
    "local_ocr_key_env_var",
    "apikeyconfigured",
    "has_key",
    "has_api_key",
    "has_env_key",
    "hasapikey",
    "hasenvkey",
    "customenvconfigured",
    "azurekeyconfigured",
    "googlevisionkeyconfigured",
    "localocrkeyconfigured",
    "key_length",
    "keylength",
    "env_var",
    "envvar",
    "max_tokens",
    "maxtokens",
    "prompt_tokens",
    "prompttokens",
    "completion_tokens",
    "completiontokens",
    "total_tokens",
    "totaltokens",
    "reasoning_tokens",
    "reasoningtokens",
}

SENSITIVE_KEY_SUBSTRINGS = (
    "authorization",
    "apikey",
    "api_key",
    "secret",
    "password",
    "passcode",
    "token",
    "cookie",
    "ocp-apim-subscription-key",
    "x-goog-api-key",
)

BEARER_RE = re.compile(r"(Bearer\s+)[^\s\"']+", re.IGNORECASE)
SK_KEY_RE = re.compile(r"\b(sk-[A-Za-z0-9_-]{8,})\b")
JOB_TAG_RE = re.compile(r"\[job=([a-zA-Z0-9-]+)\]")

_WRITE_LOCK = threading.Lock()
_LOCAL = threading.local()


def _log_file_path() -> Path:
    try:
        from django.conf import settings

        base_dir = Path(getattr(settings, "BASE_DIR", Path(__file__).resolve().parent.parent))
    except Exception:
        base_dir = Path(__file__).resolve().parent.parent
    log_dir = base_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir / "system-logs.jsonl"


def _sanitize_string(val: str, max_len: int = 4000) -> str:
    redacted = BEARER_RE.sub(r"\1[REDACTED]", val)
    redacted = SK_KEY_RE.sub("sk-[REDACTED]", redacted)
    if len(redacted) > max_len:
        return redacted[:max_len] + "… [truncated]"
    return redacted


def _sanitize_value(val: Any, key_hint: str = "", depth: int = 0) -> Any:
    if depth > 5:
        return "[nested]"
    normalized_key = key_hint.strip().lower()
    if normalized_key and normalized_key not in SAFE_KEY_NAMES:
        if any(s in normalized_key for s in SENSITIVE_KEY_SUBSTRINGS):
            return "[REDACTED]"

    if val is None or isinstance(val, (bool, int, float)):
        return val
    if isinstance(val, str):
        return _sanitize_string(val)
    if isinstance(val, dict):
        out: dict[str, Any] = {}
        for k, v in list(val.items())[:50]:
            ks = str(k)
            out[ks] = _sanitize_value(v, key_hint=ks, depth=depth + 1)
        return out
    if isinstance(val, (list, tuple)):
        return [_sanitize_value(item, depth=depth + 1) for item in list(val)[:40]]
    return _sanitize_string(str(val))


def _trim_log_file_if_needed(path: Path) -> None:
    try:
        if not path.exists() or path.stat().st_size <= MAX_LOG_BYTES:
            return
        with path.open("r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()
        if len(lines) <= KEEP_TAIL_LINES:
            return
        tail = lines[-KEEP_TAIL_LINES:]
        tmp_path = path.with_suffix(".jsonl.tmp")
        with tmp_path.open("w", encoding="utf-8") as tf:
            tf.writelines(tail)
        tmp_path.replace(path)
    except Exception:
        pass


def record_system_log(
    *,
    level: str = "info",
    source: str = "system",
    message: str,
    job_id: str | None = None,
    user_id: str | None = None,
    username: str | None = None,
    method: str | None = None,
    path: str | None = None,
    status_code: int | None = None,
    duration_ms: int | None = None,
    details: dict[str, Any] | None = None,
    traceback_text: str | None = None,
) -> dict[str, Any]:
    clean_level = level if level in ("debug", "info", "warn", "error") else "info"
    clean_source = (
        source
        if source
        in ("api", "pipeline", "ocr", "llm", "auth", "storage", "settings", "proxy", "ws", "system")
        else "system"
    )
    entry: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": clean_level,
        "source": clean_source,
        "message": _sanitize_string(str(message or ""), max_len=2000),
    }
    if job_id:
        entry["jobId"] = str(job_id)
    if user_id:
        entry["userId"] = str(user_id)
    if username:
        entry["username"] = str(username)
    if method:
        entry["method"] = str(method).upper()
    if path:
        entry["path"] = _sanitize_string(str(path), max_len=500)
    if status_code is not None:
        entry["statusCode"] = int(status_code)
    if duration_ms is not None:
        entry["durationMs"] = int(duration_ms)
    if details:
        entry["details"] = _sanitize_value(details)
    if traceback_text:
        entry["traceback"] = _sanitize_string(traceback_text, max_len=6000)

    try:
        log_path = _log_file_path()
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        with _WRITE_LOCK:
            with log_path.open("a", encoding="utf-8") as f:
                if fcntl is not None:
                    try:
                        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
                    except OSError:
                        pass
                try:
                    f.write(line)
                    f.flush()
                finally:
                    if fcntl is not None:
                        try:
                            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
                        except OSError:
                            pass
            _trim_log_file_if_needed(log_path)
    except Exception:
        pass

    return entry


def query_system_logs(
    *,
    level: str | None = None,
    source: str | None = None,
    search: str | None = None,
    job_id: str | None = None,
    limit: int = 250,
) -> tuple[list[dict[str, Any]], int]:
    log_path = _log_file_path()
    if not log_path.exists():
        return [], 0

    try:
        with log_path.open("r", encoding="utf-8", errors="replace") as f:
            raw_lines = f.readlines()
    except Exception:
        return [], 0

    clean_level = (level or "").strip().lower()
    clean_source = (source or "").strip().lower()
    clean_search = (search or "").strip().lower()
    clean_job = (job_id or "").strip().lower()
    safe_limit = max(1, min(1000, int(limit or 250)))

    matches: list[dict[str, Any]] = []
    for raw in reversed(raw_lines):
        line = raw.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except Exception:
            continue
        if not isinstance(item, dict):
            continue
        if clean_level and clean_level != "all" and str(item.get("level", "")).lower() != clean_level:
            continue
        if clean_source and clean_source != "all" and str(item.get("source", "")).lower() != clean_source:
            continue
        if clean_job and clean_job not in str(item.get("jobId", "")).lower():
            continue
        if clean_search:
            haystack = json.dumps(item, ensure_ascii=False).lower()
            if clean_search not in haystack:
                continue
        matches.append(item)

    total = len(matches)
    return matches[:safe_limit], total


def clear_system_logs(actor_username: str | None = None) -> None:
    log_path = _log_file_path()
    with _WRITE_LOCK:
        try:
            with log_path.open("w", encoding="utf-8") as f:
                f.write("")
        except Exception:
            pass
    record_system_log(
        level="info",
        source="system",
        username=actor_username,
        message="تاریخچه لاگ‌های سیستم توسط اپراتور پاکسازی شد.",
    )


def _infer_source(logger_name: str, msg: str) -> str:
    lower_name = (logger_name or "").lower()
    lower_msg = (msg or "").lower()
    if "consumers" in lower_name or "websocket" in lower_msg:
        return "ws"
    if "ocr" in lower_msg or "azure" in lower_msg or "google vision" in lower_msg or "tesseract" in lower_msg:
        return "ocr"
    if "llm" in lower_msg or "openai" in lower_msg or "completion" in lower_msg:
        return "llm"
    if "tasks" in lower_name:
        return "pipeline"
    if "auth" in lower_name or "login" in lower_msg or "token" in lower_msg:
        return "auth"
    if "storage" in lower_name:
        return "storage"
    if "views" in lower_name or "django.request" in lower_name:
        return "api"
    return "system"


class LabPocSystemLogHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        if getattr(_LOCAL, "emitting", False):
            return
        _LOCAL.emitting = True
        try:
            msg = record.getMessage()
            if "/api/logs/" in msg and record.levelno < logging.ERROR:
                return
            level_map = {
                logging.DEBUG: "debug",
                logging.INFO: "info",
                logging.WARNING: "warn",
                logging.ERROR: "error",
                logging.CRITICAL: "error",
            }
            level = level_map.get(record.levelno, "info")
            job_match = JOB_TAG_RE.search(msg)
            job_id = job_match.group(1) if job_match else None
            tb_text = None
            if record.exc_info:
                tb_text = "".join(tb_module.format_exception(*record.exc_info))
            record_system_log(
                level=level,
                source=_infer_source(record.name, msg),
                message=msg,
                job_id=job_id,
                details={
                    "logger": record.name,
                    "func": record.funcName,
                    "line": record.lineno,
                },
                traceback_text=tb_text,
            )
        except Exception:
            pass
        finally:
            _LOCAL.emitting = False
