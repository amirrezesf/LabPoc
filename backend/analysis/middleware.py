import json
import time
import traceback as tb_module

from .log_store import record_system_log


class ApiDiagnosticsLoggingMiddleware:
    """Records API 4xx/5xx responses and unhandled exceptions into the operator log store."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        started = time.monotonic()
        response = self.get_response(request)
        path = getattr(request, "path", "") or ""
        if not path.startswith("/api/") or path.startswith("/api/logs/"):
            return response

        status_code = getattr(response, "status_code", 200)
        if status_code < 400:
            return response

        # Avoid cluttering logs with expected anonymous session probes on initial visit
        if path == "/api/auth/me/" and request.method == "GET" and status_code == 401:
            return response

        duration_ms = int((time.monotonic() - started) * 1000)
        user = getattr(request, "user", None)
        username = (
            getattr(user, "username", None)
            if user is not None and getattr(user, "is_authenticated", False)
            else None
        )

        error_detail = ""
        try:
            content_type = str(response.get("Content-Type", "") or "").lower()
            if "json" in content_type and hasattr(response, "content"):
                raw = response.content.decode("utf-8", errors="replace")
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    error_detail = str(
                        parsed.get("error")
                        or parsed.get("detail")
                        or parsed.get("message")
                        or raw[:400]
                    )
                else:
                    error_detail = raw[:400]
            elif hasattr(response, "content"):
                error_detail = response.content.decode("utf-8", errors="replace")[:400]
        except Exception:
            error_detail = ""

        level = "error" if status_code >= 500 else "warn"
        source = "auth" if path.startswith("/api/auth/") else "api"
        record_system_log(
            level=level,
            source=source,
            message=error_detail or f"HTTP {status_code} در {request.method} {path}",
            username=username,
            method=request.method,
            path=path,
            status_code=status_code,
            duration_ms=duration_ms,
            details={"responseError": error_detail} if error_detail else None,
        )
        return response

    def process_exception(self, request, exception):
        path = getattr(request, "path", "") or ""
        if not path.startswith("/api/"):
            return None
        user = getattr(request, "user", None)
        username = (
            getattr(user, "username", None)
            if user is not None and getattr(user, "is_authenticated", False)
            else None
        )
        record_system_log(
            level="error",
            source="api",
            message=f"خطای کنترل‌نشده در {request.method} {path}: {exception}",
            username=username,
            method=request.method,
            path=path,
            status_code=500,
            traceback_text=tb_module.format_exc(),
        )
        return None
