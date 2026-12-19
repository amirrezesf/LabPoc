from django.http import HttpRequest, JsonResponse

from licensing.license_check import check_license_cached


def license_status(request: HttpRequest) -> JsonResponse:
    """Return current license status as JSON (exempt from license gate)."""
    status = check_license_cached()
    return JsonResponse(status.to_dict())
