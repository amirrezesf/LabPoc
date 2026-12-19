from __future__ import annotations

from collections.abc import Callable

from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render

from licensing.license_check import check_license_cached

EXEMPT_PREFIXES = ("/health", "/static", "/license-status")


def _is_exempt(path: str) -> bool:
    for prefix in EXEMPT_PREFIXES:
        if path == prefix or path.startswith(prefix + "/"):
            return True
    return False


def _wants_json(request: HttpRequest) -> bool:
    if request.path.startswith("/api/"):
        return True
    accept = (request.headers.get("Accept") or "").lower()
    if "application/json" in accept and "text/html" not in accept:
        return True
    if (request.content_type or "").lower() == "application/json":
        return True
    return False


class LicenseGateMiddleware:
    """Enforce offline license validity across all non-exempt HTTP requests."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        if _is_exempt(request.path):
            return self.get_response(request)

        status = check_license_cached()
        if status.valid:
            return self.get_response(request)

        if _wants_json(request):
            return JsonResponse(
                {"error": "license_invalid", "detail": status.reason},
                status=402,
            )

        return render(
            request,
            "licensing/locked.html",
            {
                "reason": status.reason,
                "licensee": status.licensee,
                "expires": status.expires,
            },
            status=402,
        )
