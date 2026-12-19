import base64
import io
import json
import logging
import mimetypes
import os
import re
import secrets
import time
import urllib.error
import urllib.request
import uuid

from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.http import HttpResponse
from django.utils import timezone
from PIL import Image, ImageDraw
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import (
    action,
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from .auth_utils import (
    ACCESS_TOKEN_TTL_SECONDS,
    BILLING_PLANS,
    REFRESH_COOKIE_NAME,
    REFRESH_TOKEN_TTL_SECONDS,
    BearerTokenAuthentication,
    IsClinicOperator,
    apply_plan_purchase,
    clear_auth_cookies,
    consume_analysis_entitlement,
    create_auth_token,
    create_refresh_token,
    ensure_user_profile,
    get_auth_status_payload,
    get_env_operator_passcode,
    get_env_operator_username,
    get_user_role,
    serialize_payment,
    set_auth_cookies,
    timing_safe_string_match,
    to_public_user,
    verify_cookie_csrf,
    verify_refresh_token,
)
from .log_store import clear_system_logs, query_system_logs, record_system_log
from .net_utils import open_url
from .models import (
    DEFAULT_GENERAL_LAB_PROMPT,
    DEFAULT_TRISOMY_PROMPT,
    AnalysisJob,
    AuditEvent,
    LlmPromptConfig,
    PaymentRecord,
    UserProfile,
)
from .serializers import AnalysisJobDetailSerializer, AnalysisJobListSerializer
from .storage import delete_report_objects, download_report_image, upload_report_image
from .tasks import broadcast_job_event, broadcast_queue_snapshot, process_lab_report_job

logger = logging.getLogger("analysis.views")
User = get_user_model()

USERNAME_RE = re.compile(r"^[a-z0-9._-]+$")
ENV_VAR_RE = re.compile(r"^[A-Z][A-Z0-9_]*$")


def _normalize_username(raw: object) -> str:
    return str(raw or "").strip().lower()


def _is_valid_http_url(value: str) -> bool:
    return bool(re.match(r"^https?://[a-zA-Z0-9._-]+(:\d+)?(/.*)?$", value or ""))


_BLOCKED_METADATA_HOSTS = {
    "169.254.169.254",
    "metadata.google.internal",
    "metadata.goog",
    "100.100.100.200",
}


def _is_safe_service_http_url(value: str) -> bool:
    if not value or not _is_valid_http_url(value):
        return False
    try:
        parsed = urlparse(value)
        if parsed.scheme not in ("http", "https"):
            return False
        if parsed.username or parsed.password:
            return False
        host = (parsed.hostname or "").strip().lower()
        if not host or host in _BLOCKED_METADATA_HOSTS or host.startswith("169.254."):
            return False
        return True
    except Exception:
        return False


def _derive_ocr_service_base_url(raw_url: str) -> str:
    clean = (raw_url or "").strip().rstrip("/")
    return re.sub(r"/(ocr|health|model/status|model/download)$", "", clean, flags=re.IGNORECASE)


def _build_openai_endpoint(base_url: str, endpoint_path: str) -> str:
    clean = (base_url or "").strip().rstrip("/")
    normalized_path = endpoint_path if endpoint_path.startswith("/") else f"/{endpoint_path}"
    if clean.endswith("/v1"):
        return f"{clean}{normalized_path}"
    return f"{clean}/v1{normalized_path}"


def _validate_env_var_name(val: object, fallback: str, label: str) -> str:
    trimmed = str(val).strip().upper() if isinstance(val, str) and val.strip() else fallback
    if trimmed and not ENV_VAR_RE.match(trimmed):
        raise ValueError(
            f"نام متغیر محیطی {label} فقط می‌تواند شامل حروف بزرگ انگلیسی، عدد و زیرخط (_) باشد."
        )
    return trimmed or fallback


# =============================================================================
# AUTHENTICATION VIEWS
# =============================================================================


@api_view(["GET"])
@permission_classes([permissions.AllowAny])
def auth_status(request):
    return Response(get_auth_status_payload())


@api_view(["POST"])
@permission_classes([permissions.AllowAny])
def auth_bootstrap_operator(request):
    status_payload = get_auth_status_payload()
    if not status_payload["needsOperatorBootstrap"]:
        return Response(
            {"error": "حساب اپراتور قبلاً راه‌اندازی شده است."},
            status=status.HTTP_403_FORBIDDEN,
        )

    username = _normalize_username(
        request.data.get("username") or get_env_operator_username()
    )
    full_name = str(request.data.get("fullName") or "").strip()
    password = str(request.data.get("password") or "")

    if len(username) < 3 or not USERNAME_RE.match(username):
        return Response(
            {"error": "نام کاربری اپراتور باید حداقل ۳ کاراکتر انگلیسی، عدد یا . _ - باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(full_name) < 2:
        return Response(
            {"error": "نام و نام خانوادگی اپراتور را وارد کنید."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(password) < 8:
        return Response(
            {"error": "رمز عبور اپراتور باید حداقل ۸ کاراکتر باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if User.objects.filter(username=username).exists():
        return Response(
            {"error": "این نام کاربری قبلاً ثبت شده است."},
            status=status.HTTP_409_CONFLICT,
        )

    with transaction.atomic():
        user = User.objects.create_user(
            username=username,
            password=password,
            first_name=full_name[:150],
            is_staff=True,
        )
        UserProfile.objects.create(
            user=user,
            role=UserProfile.Role.OPERATOR,
            full_name=full_name,
            is_primary_operator=True,
        )

    token = create_auth_token(user)
    refresh_token = create_refresh_token(user)
    resp = Response(
        {
            "token": token,
            "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
            "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
            "user": to_public_user(user),
        },
        status=status.HTTP_201_CREATED,
    )
    set_auth_cookies(request, resp, token, refresh_token)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def auth_register(request):
    username = _normalize_username(request.data.get("username"))
    full_name = str(request.data.get("fullName") or "").strip()
    phone = str(request.data.get("phone") or "").strip()
    password = str(request.data.get("password") or "")

    if len(username) < 3 or not USERNAME_RE.match(username):
        return Response(
            {"error": "نام کاربری باید حداقل ۳ کاراکتر انگلیسی (حروف، اعداد، . _ -) باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(full_name) < 2:
        return Response(
            {"error": "نام و نام خانوادگی خود را وارد کنید."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(password) < 6:
        return Response(
            {"error": "رمز عبور باید حداقل ۶ کاراکتر باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if User.objects.filter(username=username).exists():
        return Response(
            {"error": "این نام کاربری قبلاً ثبت شده است."},
            status=status.HTTP_409_CONFLICT,
        )

    with transaction.atomic():
        user = User.objects.create_user(
            username=username,
            password=password,
            first_name=full_name[:150],
        )
        UserProfile.objects.create(
            user=user,
            role=UserProfile.Role.PATIENT,
            full_name=full_name,
            phone=phone,
        )

    token = create_auth_token(user)
    refresh_token = create_refresh_token(user)
    resp = Response(
        {
            "token": token,
            "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
            "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
            "user": to_public_user(user),
        },
        status=status.HTTP_201_CREATED,
    )
    set_auth_cookies(request, resp, token, refresh_token)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def auth_login(request):
    username = _normalize_username(request.data.get("username"))
    password = str(request.data.get("password") or "")
    raw_expected = request.data.get("expectedRole")
    expected_role = (
        raw_expected
        if raw_expected in (UserProfile.Role.OPERATOR, UserProfile.Role.PATIENT)
        else None
    )

    if not username or not password:
        return Response(
            {"error": "نام کاربری و رمز عبور الزامی است."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    env_passcode = get_env_operator_passcode()
    env_operator_username = get_env_operator_username()
    existing = User.objects.select_related("profile").filter(username=username, is_active=True).first()
    existing_role = get_user_role(existing) if existing else None

    is_operator_login = (
        expected_role == UserProfile.Role.OPERATOR
        or existing_role == UserProfile.Role.OPERATOR
    )

    if env_passcode and is_operator_login:
        if existing and existing_role != UserProfile.Role.OPERATOR:
            return Response(
                {"error": "نام کاربری یا رمز عبور نادرست است."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        matches_env = timing_safe_string_match(password, env_passcode)
        if existing:
            ensure_user_profile(existing)
            if existing.username not in (env_operator_username, "operator"):
                if not existing.check_password(password) and not matches_env:
                    return Response(
                        {"error": "نام کاربری یا رمز عبور اپراتور نادرست است."},
                        status=status.HTTP_401_UNAUTHORIZED,
                    )
                token = create_auth_token(existing)
                refresh_token = create_refresh_token(existing)
                resp = Response(
                    {
                        "token": token,
                        "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
                        "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
                        "user": to_public_user(existing),
                    }
                )
                set_auth_cookies(request, resp, token, refresh_token)
                return resp

            if not matches_env:
                return Response(
                    {"error": "رمز عبور اپراتور کلینیک نادرست است."},
                    status=status.HTTP_401_UNAUTHORIZED,
                )
            token = create_auth_token(existing)
            refresh_token = create_refresh_token(existing)
            resp = Response(
                {
                    "token": token,
                    "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
                    "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
                    "user": to_public_user(existing),
                }
            )
            set_auth_cookies(request, resp, token, refresh_token)
            return resp

        if not matches_env:
            return Response(
                {"error": "رمز عبور اپراتور کلینیک نادرست است."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        with transaction.atomic():
            created = User.objects.create_user(
                username=username,
                password=secrets.token_urlsafe(24),
                is_staff=True,
            )
            full_name = (
                "اپراتور کلینیک"
                if username in (env_operator_username, "operator")
                else username
            )
            UserProfile.objects.create(
                user=created,
                role=UserProfile.Role.OPERATOR,
                full_name=full_name,
                is_primary_operator=True,
            )
        token = create_auth_token(created)
        refresh_token = create_refresh_token(created)
        resp = Response(
            {
                "token": token,
                "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
                "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
                "user": to_public_user(created),
            }
        )
        set_auth_cookies(request, resp, token, refresh_token)
        return resp

    if not existing:
        return Response(
            {"error": "نام کاربری یا رمز عبور نادرست است."},
            status=status.HTTP_401_UNAUTHORIZED,
        )

    if expected_role and existing_role != expected_role:
        msg = (
            "این حساب کاربری متعلق به بیمار است. لطفاً از تب ورود بیمار استفاده کنید."
            if expected_role == UserProfile.Role.OPERATOR
            else "این حساب متعلق به اپراتور کلینیک است. لطفاً از تب ورود اپراتور استفاده کنید."
        )
        return Response({"error": msg}, status=status.HTTP_401_UNAUTHORIZED)

    if not existing.check_password(password):
        return Response(
            {"error": "نام کاربری یا رمز عبور نادرست است."},
            status=status.HTTP_401_UNAUTHORIZED,
        )

    token = create_auth_token(existing)
    refresh_token = create_refresh_token(existing)
    resp = Response(
        {
            "token": token,
            "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
            "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
            "user": to_public_user(existing),
        }
    )
    set_auth_cookies(request, resp, token, refresh_token)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def auth_refresh(request):
    auth_header = request.META.get("HTTP_AUTHORIZATION", "")
    if not auth_header.lower().startswith("bearer ") and not verify_cookie_csrf(request):
        return Response(
            {"error": "درخواست نامعتبر است.", "code": "CSRF_FAILED"},
            status=status.HTTP_403_FORBIDDEN,
        )

    raw_refresh = request.COOKIES.get(REFRESH_COOKIE_NAME) or str(
        request.data.get("refreshToken") or ""
    )
    if not raw_refresh:
        resp = Response(
            {
                "error": "نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.",
                "code": "REFRESH_REQUIRED",
            },
            status=status.HTTP_401_UNAUTHORIZED,
        )
        clear_auth_cookies(request, resp)
        return resp

    user = verify_refresh_token(raw_refresh)
    if not user:
        resp = Response(
            {
                "error": "نشست کاربری شما منقضی شده است. لطفاً دوباره وارد شوید.",
                "code": "INVALID_REFRESH_TOKEN",
            },
            status=status.HTTP_401_UNAUTHORIZED,
        )
        clear_auth_cookies(request, resp)
        return resp

    access_token = create_auth_token(user)
    rotated_refresh = create_refresh_token(user)
    resp = Response(
        {
            "token": access_token,
            "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
            "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
            "user": to_public_user(user),
        }
    )
    set_auth_cookies(request, resp, access_token, rotated_refresh)
    return resp


@api_view(["GET"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated])
def auth_me(request):
    return Response(
        {
            "token": create_auth_token(request.user),
            "accessExpiresIn": ACCESS_TOKEN_TTL_SECONDS,
            "refreshExpiresIn": REFRESH_TOKEN_TTL_SECONDS,
            "user": to_public_user(request.user),
        }
    )


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def auth_logout(request):
    auth_header = request.META.get("HTTP_AUTHORIZATION", "")
    if not auth_header.lower().startswith("bearer ") and request.COOKIES and not verify_cookie_csrf(request):
        return Response(
            {"error": "درخواست نامعتبر است.", "code": "CSRF_FAILED"},
            status=status.HTTP_403_FORBIDDEN,
        )
    resp = Response(status=status.HTTP_204_NO_CONTENT)
    clear_auth_cookies(request, resp)
    return resp


# =============================================================================
# BILLING & PLANS VIEWS
# =============================================================================


@api_view(["GET"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated])
def billing_plans(request):
    return Response(
        {
            "plans": BILLING_PLANS,
            "user": to_public_user(request.user),
        }
    )


@api_view(["GET"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated])
def billing_history(request):
    if get_user_role(request.user) == UserProfile.Role.OPERATOR:
        qs = PaymentRecord.objects.select_related("user", "user__profile").order_by("-created_at")[:100]
    else:
        qs = PaymentRecord.objects.filter(user=request.user).select_related("user", "user__profile").order_by("-created_at")[:100]
    return Response({"payments": [serialize_payment(p) for p in qs]})


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated])
def billing_checkout(request):
    if get_user_role(request.user) == UserProfile.Role.OPERATOR:
        return Response(
            {"error": "حساب اپراتور کلینیک رایگان است و نیازی به خرید اشتراک ندارد."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    plan_id = str(request.data.get("planId") or "").strip()
    try:
        _, payment = apply_plan_purchase(
            user=request.user,
            plan_id=plan_id,
            payment_method=PaymentRecord.PaymentMethod.ONLINE_GATEWAY,
        )
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    return Response(
        {
            "user": to_public_user(request.user),
            "payment": serialize_payment(payment),
        },
        status=status.HTTP_201_CREATED,
    )


# =============================================================================
# OPERATOR USER MANAGEMENT VIEWS
# =============================================================================


@api_view(["GET", "POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def users_directory(request):
    if request.method == "GET":
        users_qs = User.objects.select_related("profile").order_by("-date_joined")
        payments_qs = PaymentRecord.objects.select_related("user", "user__profile").order_by("-created_at")[:100]
        return Response(
            {
                "users": [to_public_user(u) for u in users_qs],
                "payments": [serialize_payment(p) for p in payments_qs],
            }
        )

    username = _normalize_username(request.data.get("username"))
    full_name = str(request.data.get("fullName") or "").strip()
    phone = str(request.data.get("phone") or "").strip()
    password = str(request.data.get("password") or "")
    role = (
        UserProfile.Role.OPERATOR
        if request.data.get("role") == UserProfile.Role.OPERATOR
        else UserProfile.Role.PATIENT
    )

    if len(username) < 3 or not USERNAME_RE.match(username):
        return Response(
            {"error": "نام کاربری باید حداقل ۳ کاراکتر انگلیسی، عدد یا . _ - باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(full_name) < 2:
        return Response(
            {"error": "نام و نام خانوادگی الزامی است."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(password) < 6:
        return Response(
            {"error": "رمز عبور باید حداقل ۶ کاراکتر باشد."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if User.objects.filter(username=username).exists():
        return Response(
            {"error": "این نام کاربری قبلاً ثبت شده است."},
            status=status.HTTP_409_CONFLICT,
        )

    raw_credits = request.data.get("initialCredits")
    credits = 0
    if role == UserProfile.Role.PATIENT and isinstance(raw_credits, (int, float)) and raw_credits > 0:
        credits = min(100, int(raw_credits))

    with transaction.atomic():
        created = User.objects.create_user(
            username=username,
            password=password,
            first_name=full_name[:150],
            is_staff=(role == UserProfile.Role.OPERATOR),
        )
        UserProfile.objects.create(
            user=created,
            role=role,
            full_name=full_name,
            phone=phone,
            active_plan=(
                UserProfile.PlanId.PAY_PER_TEST if credits > 0 else UserProfile.PlanId.NONE
            ),
            analysis_credits=credits,
        )

    return Response(
        {"user": to_public_user(created)},
        status=status.HTTP_201_CREATED,
    )


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def user_grant_credits(request, user_id: str):
    target = User.objects.select_related("profile").filter(id=user_id, is_active=True).first()
    if not target:
        return Response(
            {"error": "بیمار مورد نظر یافت نشد."},
            status=status.HTTP_404_NOT_FOUND,
        )
    if get_user_role(target) != UserProfile.Role.PATIENT:
        return Response(
            {"error": "حساب‌های اپراتور بدون نیاز به اعتبار هستند."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    plan_id = str(request.data.get("planId") or "pay_per_test").strip()
    try:
        _, payment = apply_plan_purchase(
            user=target,
            plan_id=plan_id,
            payment_method=PaymentRecord.PaymentMethod.CLINIC_COUNTER,
            title_suffix=" (تایید پذیرش کلینیک)",
        )
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    return Response(
        {
            "user": to_public_user(target),
            "payment": serialize_payment(payment),
        },
        status=status.HTTP_201_CREATED,
    )


# =============================================================================
# OPERATOR SETTINGS & CONNECTION TEST VIEWS
# =============================================================================


def _get_or_create_settings_config() -> LlmPromptConfig:
    cfg = LlmPromptConfig.objects.filter(is_active=True).order_by("-updated_at").first()
    if cfg:
        if "is_cfdna_report" in (cfg.trisomy_prompt or ""):
            cfg.trisomy_prompt = DEFAULT_TRISOMY_PROMPT
            cfg.save(update_fields=["trisomy_prompt", "updated_at"])
        return cfg

    env_base_url = os.getenv("LLM_BASE_URL", "").strip()
    env_model = os.getenv("LLM_MODEL", "").strip()
    has_openai_key = bool(os.getenv("OPENAI_API_KEY", "").strip())
    provider = (
        LlmPromptConfig.Provider.OPENAI_COMPATIBLE
        if (env_base_url or not has_openai_key)
        else LlmPromptConfig.Provider.OPENAI
    )
    default_base_url = env_base_url or (
        "https://api.openai.com/v1"
        if provider == LlmPromptConfig.Provider.OPENAI
        else "http://host.docker.internal:20128/v1"
    )
    default_model = env_model or (
        "gpt-4o-mini" if provider == LlmPromptConfig.Provider.OPENAI else "nmotron-opencode"
    )
    default_api_env = (
        "OPENAI_API_KEY" if provider == LlmPromptConfig.Provider.OPENAI else "LLM_API_KEY"
    )

    cfg, _ = LlmPromptConfig.objects.get_or_create(
        name="default",
        defaults={
            "is_active": True,
            "ocr_engine": LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR,
            "local_ocr_engine": "granite_docling_v2_500m",
            "azure_doc_endpoint": os.getenv("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", "").strip(),
            "local_ocr_url": os.getenv("LOCAL_OCR_URL", "http://ocr-service:8866/ocr").strip(),
            "provider": provider,
            "base_url": default_base_url,
            "ocr_model": default_model,
            "model_name": default_model,
            "api_key_env_var": default_api_env,
        },
    )
    return cfg


def _serialize_settings(cfg: LlmPromptConfig) -> dict:
    return {
        "ocrEngine": cfg.ocr_engine,
        "azureDocEndpoint": cfg.azure_doc_endpoint,
        "azureDocModelId": cfg.azure_doc_model_id,
        "azureDocApiVersion": cfg.azure_doc_api_version,
        "azureDocOutputFormat": cfg.azure_doc_output_format,
        "azureDocLocale": cfg.azure_doc_locale,
        "azureDocKeyEnvVar": cfg.azure_doc_key_env_var,
        "googleVisionEndpoint": cfg.google_vision_endpoint,
        "googleVisionFeature": cfg.google_vision_feature,
        "googleVisionLanguageHints": cfg.google_vision_language_hints,
        "googleVisionReconstructLines": cfg.google_vision_reconstruct_lines,
        "googleVisionKeyEnvVar": cfg.google_vision_key_env_var,
        "localOcrEngine": "granite_docling_v2_500m",
        "localOcrUrl": cfg.local_ocr_url,
        "localOcrLanguages": cfg.local_ocr_languages,
        "localOcrUseTableStructure": cfg.local_ocr_use_table_structure,
        "localOcrReconstructLines": cfg.local_ocr_reconstruct_lines,
        "localOcrUseGpu": cfg.local_ocr_use_gpu,
        "localOcrKeyEnvVar": cfg.local_ocr_key_env_var,
        "provider": cfg.provider,
        "llmBaseUrl": cfg.base_url or getattr(settings, "LLM_BASE_URL", "http://host.docker.internal:20128/v1"),
        "ocrModel": cfg.ocr_model or cfg.model_name,
        "llmModel": cfg.model_name,
        "apiKeyEnvVar": cfg.api_key_env_var or "LLM_API_KEY",
        "temperature": cfg.temperature,
        "timeoutSeconds": cfg.timeout_seconds,
        "skipBlurryPages": cfg.skip_blurry_pages,
        "minOcrQuality": cfg.min_ocr_quality,
        "generalPrompt": cfg.general_prompt,
        "trisomyPrompt": cfg.trisomy_prompt,
        "trisomyHighRiskCutoff": cfg.trisomy_high_risk_cutoff or 100,
        "setupCompleted": bool(cfg.setup_completed),
        "setupCompletedAt": cfg.setup_completed_at.isoformat() if cfg.setup_completed_at else None,
        "updatedAt": cfg.updated_at.isoformat(),
    }


def _get_env_status(cfg: LlmPromptConfig) -> dict:
    active_env = cfg.api_key_env_var or "LLM_API_KEY"
    azure_env = cfg.azure_doc_key_env_var or "AZURE_DOCUMENT_INTELLIGENCE_KEY"
    google_env = cfg.google_vision_key_env_var or "GOOGLE_CLOUD_VISION_API_KEY"
    local_env = cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY"
    return {
        "customEnvConfigured": bool(os.getenv(active_env, "").strip()),
        "activeEnvVarName": active_env,
        "azureKeyConfigured": bool(os.getenv(azure_env, "").strip()),
        "azureEnvVarName": azure_env,
        "googleVisionKeyConfigured": bool(os.getenv(google_env, "").strip()),
        "googleVisionEnvVarName": google_env,
        "localOcrKeyConfigured": bool(os.getenv(local_env, "").strip()),
        "localOcrEnvVarName": local_env,
    }


def _settings_response_payload(cfg: LlmPromptConfig) -> dict:
    return {
        "settings": _serialize_settings(cfg),
        "envStatus": _get_env_status(cfg),
        "defaultGeneralPrompt": DEFAULT_GENERAL_LAB_PROMPT,
        "defaultTrisomyPrompt": DEFAULT_TRISOMY_PROMPT,
    }


def _build_unreachable_model_status(service_url: str, error_message: str) -> dict:
    return {
        "reachable": False,
        "status": "unreachable",
        "modelId": "granite_docling_v2_500m",
        "repoId": "ibm-granite/granite-docling-258M",
        "serviceUrl": service_url,
        "progress": 0,
        "downloadedBytes": 0,
        "totalBytes": 0,
        "speedBps": 0,
        "etaSeconds": None,
        "currentFile": "",
        "filesCompleted": 0,
        "filesTotal": 0,
        "phaseFa": "سرویس OCR محلی در دسترس نیست",
        "cachedOnDisk": False,
        "loadedInMemory": False,
        "diskSizeBytes": 0,
        "cudaAvailable": False,
        "cudaDeviceName": None,
        "error": error_message,
        "startedAt": None,
        "finishedAt": None,
    }


def _normalize_model_status_payload(raw: dict, service_url: str) -> dict:
    allowed = {"idle", "checking", "downloading", "loading", "ready", "error", "unreachable"}
    st = str(raw.get("status") or "idle")
    if st not in allowed:
        st = "idle"
    cuda = raw.get("cuda") if isinstance(raw.get("cuda"), dict) else {}
    pkgs = raw.get("packages") if isinstance(raw.get("packages"), dict) else None
    progress = raw.get("progress")
    try:
        progress_val = max(0, min(100, int(round(float(progress or 0)))))
    except (TypeError, ValueError):
        progress_val = 0

    def _safe_int(key: str) -> int:
        try:
            return max(0, int(round(float(raw.get(key) or 0))))
        except (TypeError, ValueError):
            return 0

    eta_raw = raw.get("eta_seconds")
    eta_val = None
    if isinstance(eta_raw, (int, float)):
        eta_val = max(0, int(round(float(eta_raw))))

    return {
        "reachable": True,
        "status": st,
        "modelId": str(raw.get("model_id") or "granite_docling_v2_500m"),
        "repoId": str(raw.get("repo_id") or "ibm-granite/granite-docling-258M"),
        "serviceUrl": service_url,
        "progress": progress_val,
        "downloadedBytes": _safe_int("downloaded_bytes"),
        "totalBytes": _safe_int("total_bytes"),
        "speedBps": _safe_int("speed_bps"),
        "etaSeconds": eta_val,
        "currentFile": str(raw.get("current_file") or ""),
        "filesCompleted": _safe_int("files_completed"),
        "filesTotal": _safe_int("files_total"),
        "phaseFa": str(raw.get("phase_fa") or "آماده بررسی و دانلود مدل"),
        "cachedOnDisk": bool(raw.get("cached_on_disk")),
        "loadedInMemory": bool(raw.get("loaded_in_memory")),
        "diskSizeBytes": _safe_int("disk_size_bytes"),
        "cudaAvailable": bool(cuda.get("torch")),
        "gpuHardwareAvailable": bool(cuda.get("hardware_available") or cuda.get("torch")),
        "cudaDeviceName": str(cuda["device_name"]) if cuda.get("device_name") else None,
        "torchVariant": str(cuda["torch_variant"]) if cuda.get("torch_variant") else None,
        "torchInstall": (
            _normalize_torch_install_payload(raw.get("torch_install"))
            if isinstance(raw.get("torch_install"), dict)
            else None
        ),
        "packages": (
            {
                "docling": bool(pkgs.get("docling")),
                "torch": bool(pkgs.get("torch")),
                "huggingface_hub": bool(pkgs.get("huggingface_hub")),
            }
            if pkgs is not None
            else None
        ),
        "error": str(raw["error"]) if raw.get("error") else None,
        "startedAt": str(raw["started_at"]) if raw.get("started_at") else None,
        "finishedAt": str(raw["finished_at"]) if raw.get("finished_at") else None,
    }


def _apply_settings_patch(cfg: LlmPromptConfig, patch: dict) -> LlmPromptConfig:
    ocr_engine = patch.get("ocrEngine", cfg.ocr_engine)
    if ocr_engine in LlmPromptConfig.OcrEngine.values:
        cfg.ocr_engine = ocr_engine

    azure_endpoint = (
        str(patch.get("azureDocEndpoint")).strip().rstrip("/")
        if isinstance(patch.get("azureDocEndpoint"), str)
        else cfg.azure_doc_endpoint
    )
    if (cfg.ocr_engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL or azure_endpoint) and (
        not azure_endpoint or not _is_valid_http_url(azure_endpoint)
    ):
        raise ValueError(
            "آدرس Endpoint سرویس Azure Document Intelligence باید معتبر باشد و با http:// یا https:// شروع شود."
        )
    cfg.azure_doc_endpoint = azure_endpoint

    if patch.get("azureDocModelId") in ("prebuilt-layout", "prebuilt-read"):
        cfg.azure_doc_model_id = patch["azureDocModelId"]
    if isinstance(patch.get("azureDocApiVersion"), str) and patch["azureDocApiVersion"].strip():
        cfg.azure_doc_api_version = patch["azureDocApiVersion"].strip()[:32]
    if patch.get("azureDocOutputFormat") in ("markdown", "text"):
        cfg.azure_doc_output_format = patch["azureDocOutputFormat"]
    if isinstance(patch.get("azureDocLocale"), str):
        cfg.azure_doc_locale = patch["azureDocLocale"].strip()[:32]
    cfg.azure_doc_key_env_var = _validate_env_var_name(
        patch.get("azureDocKeyEnvVar"),
        cfg.azure_doc_key_env_var or "AZURE_DOCUMENT_INTELLIGENCE_KEY",
        "Azure",
    )

    gv_endpoint = (
        str(patch.get("googleVisionEndpoint")).strip()
        if isinstance(patch.get("googleVisionEndpoint"), str)
        else cfg.google_vision_endpoint
    )
    if not gv_endpoint or not _is_valid_http_url(gv_endpoint):
        raise ValueError(
            "آدرس Endpoint سرویس Google Cloud Vision باید معتبر باشد و با https:// شروع شود."
        )
    cfg.google_vision_endpoint = gv_endpoint
    if patch.get("googleVisionFeature") in ("DOCUMENT_TEXT_DETECTION", "TEXT_DETECTION"):
        cfg.google_vision_feature = patch["googleVisionFeature"]
    if isinstance(patch.get("googleVisionLanguageHints"), str):
        cfg.google_vision_language_hints = patch["googleVisionLanguageHints"].strip()[:64]
    if isinstance(patch.get("googleVisionReconstructLines"), bool):
        cfg.google_vision_reconstruct_lines = patch["googleVisionReconstructLines"]
    cfg.google_vision_key_env_var = _validate_env_var_name(
        patch.get("googleVisionKeyEnvVar"),
        cfg.google_vision_key_env_var or "GOOGLE_CLOUD_VISION_API_KEY",
        "Google Vision",
    )

    if patch.get("localOcrEngine") in ("granite_docling_v2_500m", "paddleocr", "easyocr"):
        cfg.local_ocr_engine = "granite_docling_v2_500m"
    local_url = (
        str(patch.get("localOcrUrl")).strip()
        if isinstance(patch.get("localOcrUrl"), str)
        else cfg.local_ocr_url
    )
    if not local_url or not _is_safe_service_http_url(local_url):
        raise ValueError(
            "آدرس سرویس Granite Docling V2 (OCR محلی) باید معتبر باشد و با http:// یا https:// شروع شود."
        )
    cfg.local_ocr_url = local_url
    if isinstance(patch.get("localOcrLanguages"), str) and patch["localOcrLanguages"].strip():
        cfg.local_ocr_languages = patch["localOcrLanguages"].strip()[:64]
    if isinstance(patch.get("localOcrUseTableStructure"), bool):
        cfg.local_ocr_use_table_structure = patch["localOcrUseTableStructure"]
    if isinstance(patch.get("localOcrReconstructLines"), bool):
        cfg.local_ocr_reconstruct_lines = patch["localOcrReconstructLines"]
    if isinstance(patch.get("localOcrUseGpu"), bool):
        cfg.local_ocr_use_gpu = patch["localOcrUseGpu"]
    cfg.local_ocr_key_env_var = _validate_env_var_name(
        patch.get("localOcrKeyEnvVar"),
        cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY",
        "OCR محلی",
    )

    if patch.get("provider") in LlmPromptConfig.Provider.values:
        cfg.provider = patch["provider"]

    base_url = (
        str(patch.get("llmBaseUrl")).strip().rstrip("/")
        if isinstance(patch.get("llmBaseUrl"), str)
        else (cfg.base_url or getattr(settings, "LLM_BASE_URL", ""))
    )
    if not base_url or not _is_valid_http_url(base_url):
        raise ValueError(
            "آدرس سرور مدل (Base URL) باید معتبر باشد و با http:// یا https:// شروع شود."
        )
    cfg.base_url = base_url

    if isinstance(patch.get("ocrModel"), str) and patch["ocrModel"].strip():
        cfg.ocr_model = patch["ocrModel"].strip()[:128]
    if isinstance(patch.get("llmModel"), str) and patch["llmModel"].strip():
        cfg.model_name = patch["llmModel"].strip()[:128]

    cfg.api_key_env_var = _validate_env_var_name(
        patch.get("apiKeyEnvVar"),
        cfg.api_key_env_var or "LLM_API_KEY",
        "LLM",
    )

    if isinstance(patch.get("temperature"), (int, float)):
        cfg.temperature = max(0.0, min(1.5, round(float(patch["temperature"]), 2)))
    if isinstance(patch.get("timeoutSeconds"), (int, float)):
        cfg.timeout_seconds = max(10, min(300, int(round(float(patch["timeoutSeconds"])))))
    if isinstance(patch.get("skipBlurryPages"), bool):
        cfg.skip_blurry_pages = patch["skipBlurryPages"]
    if isinstance(patch.get("minOcrQuality"), (int, float)):
        cfg.min_ocr_quality = max(0, min(90, int(round(float(patch["minOcrQuality"])))))

    if isinstance(patch.get("generalPrompt"), str) and patch["generalPrompt"].strip():
        cfg.general_prompt = patch["generalPrompt"]
    if isinstance(patch.get("trisomyPrompt"), str) and patch["trisomyPrompt"].strip():
        cfg.trisomy_prompt = patch["trisomyPrompt"]
    if isinstance(patch.get("trisomyHighRiskCutoff"), (int, float)):
        cfg.trisomy_high_risk_cutoff = max(
            10, min(5000, int(round(float(patch["trisomyHighRiskCutoff"]))))
        )
    if isinstance(patch.get("setupCompleted"), bool):
        cfg.setup_completed = patch["setupCompleted"]
        if not cfg.setup_completed:
            cfg.setup_completed_at = None
        elif not cfg.setup_completed_at:
            cfg.setup_completed_at = timezone.now()

    return cfg


@api_view(["GET"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.AllowAny])
def setup_status(request):
    cfg = _get_or_create_settings_config()
    auth_info = get_auth_status_payload()
    env_info = _get_env_status(cfg)
    is_operator = (
        request.user
        and request.user.is_authenticated
        and get_user_role(request.user) == UserProfile.Role.OPERATOR
    )
    payload = {
        "setupCompleted": bool(cfg.setup_completed),
        "setupCompletedAt": cfg.setup_completed_at.isoformat() if cfg.setup_completed_at else None,
        "defaultOcrEngine": LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR,
        "defaultLocalOcrEngine": "granite_docling_v2_500m",
        "ocrEngine": cfg.ocr_engine,
        "localOcrEngine": "granite_docling_v2_500m",
        "needsOperatorBootstrap": auth_info["needsOperatorBootstrap"],
        "operatorConfigured": auth_info["operatorConfigured"],
        "envStatus": (
            env_info
            if is_operator
            else {
                "customEnvConfigured": env_info["customEnvConfigured"],
                "activeEnvVarName": "",
                "azureKeyConfigured": env_info["azureKeyConfigured"],
                "azureEnvVarName": "",
                "googleVisionKeyConfigured": env_info["googleVisionKeyConfigured"],
                "googleVisionEnvVarName": "",
                "localOcrKeyConfigured": env_info["localOcrKeyConfigured"],
                "localOcrEnvVarName": "",
            }
        ),
    }
    if is_operator:
        payload["settingsSummary"] = {
            "localOcrUrl": cfg.local_ocr_url,
            "localOcrUseGpu": cfg.local_ocr_use_gpu,
            "localOcrKeyEnvVar": cfg.local_ocr_key_env_var,
            "provider": cfg.provider,
            "llmBaseUrl": cfg.base_url or getattr(settings, "LLM_BASE_URL", ""),
            "llmModel": cfg.model_name,
            "ocrModel": cfg.ocr_model or cfg.model_name,
            "apiKeyEnvVar": cfg.api_key_env_var or "LLM_API_KEY",
            "azureDocEndpoint": cfg.azure_doc_endpoint,
            "azureDocKeyEnvVar": cfg.azure_doc_key_env_var,
            "googleVisionEndpoint": cfg.google_vision_endpoint,
            "googleVisionKeyEnvVar": cfg.google_vision_key_env_var,
            "skipBlurryPages": cfg.skip_blurry_pages,
            "minOcrQuality": cfg.min_ocr_quality,
            "trisomyHighRiskCutoff": cfg.trisomy_high_risk_cutoff or 100,
        }
    return Response(payload)


def _fetch_local_ocr_model_endpoint(
    cfg: LlmPromptConfig,
    path_suffix: str,
    method: str = "GET",
    override_url: str = "",
    key_env_override: str = "",
    body_dict: dict | None = None,
) -> tuple[bool, dict]:
    raw_url = (override_url or cfg.local_ocr_url or "").strip()
    if not _is_safe_service_http_url(raw_url):
        return False, _build_unreachable_model_status(
            raw_url, "آدرس سرویس OCR محلی معتبر نیست."
        )
    base_url = _derive_ocr_service_base_url(raw_url)
    target_url = f"{base_url}{path_suffix}"
    key_env = (
        key_env_override.strip().upper()
        if key_env_override and ENV_VAR_RE.match(key_env_override.strip().upper())
        else (cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY")
    )
    headers = {}
    token = os.getenv(key_env, "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data_bytes = None
    if body_dict is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body_dict).encode("utf-8")

    req = urllib.request.Request(target_url, data=data_bytes, headers=headers, method=method)
    try:
        with open_url(req, timeout=12) as resp:
            raw_text = resp.read().decode("utf-8", errors="replace")
        parsed = json.loads(raw_text) if raw_text.strip() else {}
        if not isinstance(parsed, dict):
            parsed = {}
        return True, _normalize_model_status_payload(parsed, raw_url)
    except urllib.error.HTTPError as err:
        err_body = ""
        try:
            err_body = err.read().decode("utf-8", errors="replace")[:140]
        except Exception:
            pass
        return False, _build_unreachable_model_status(
            raw_url,
            f"سرویس OCR کد خطای {err.code} برگرداند{f': {err_body}' if err_body else '.'}",
        )
    except Exception as exc:
        return False, _build_unreachable_model_status(
            raw_url,
            f"امکان برقراری ارتباط با سرویس OCR در {target_url} وجود نداشت ({exc}).",
        )


@api_view(["GET", "POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def setup_ocr_model_status(request):
    cfg = _get_or_create_settings_config()
    override_url = ""
    key_env = ""
    if request.method == "POST" and isinstance(request.data, dict):
        override_url = str(request.data.get("localOcrUrl") or "").strip()
        key_env = str(request.data.get("localOcrKeyEnvVar") or "").strip()
    else:
        override_url = str(request.query_params.get("localOcrUrl") or "").strip()
        key_env = str(request.query_params.get("localOcrKeyEnvVar") or "").strip()
    if override_url and not _is_safe_service_http_url(override_url):
        return Response({"error": "آدرس سرویس OCR محلی معتبر نیست."}, status=status.HTTP_400_BAD_REQUEST)
    _, payload = _fetch_local_ocr_model_endpoint(
        cfg, "/model/status", method="GET", override_url=override_url, key_env_override=key_env
    )
    return Response(payload)


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def setup_ocr_model_download(request):
    cfg = _get_or_create_settings_config()
    body = request.data if isinstance(request.data, dict) else {}
    override_url = str(body.get("localOcrUrl") or "").strip()
    key_env = str(body.get("localOcrKeyEnvVar") or "").strip()
    if override_url and not _is_safe_service_http_url(override_url):
        return Response({"error": "آدرس سرویس OCR محلی معتبر نیست."}, status=status.HTTP_400_BAD_REQUEST)
    warmup = body.get("warmup", True) is not False
    use_gpu = body.get("useGpu") if isinstance(body.get("useGpu"), bool) else cfg.local_ocr_use_gpu
    ok, payload = _fetch_local_ocr_model_endpoint(
        cfg,
        "/model/download",
        method="POST",
        override_url=override_url,
        key_env_override=key_env,
        body_dict={"warmup": warmup, "use_gpu": use_gpu},
    )
    record_system_log(
        level="info" if ok else "warn",
        source="ocr",
        username=getattr(request.user, "username", None),
        message=(
            "درخواست دانلود مدل Granite Docling V2 (500M) ارسال شد."
            if ok
            else "درخواست دانلود مدل ناموفق بود: سرویس OCR در دسترس نیست."
        ),
        details={"serviceUrl": payload.get("serviceUrl"), "status": payload.get("status")},
    )
    return Response(
        payload,
        status=status.HTTP_202_ACCEPTED if ok else status.HTTP_502_BAD_GATEWAY,
    )


def _normalize_torch_install_payload(raw: dict) -> dict:
    allowed = {"idle", "checking", "downloading", "installing", "ready", "error", "unreachable"}
    st = str(raw.get("status") or "idle")
    if st not in allowed:
        st = "idle"
    try:
        progress_val = max(0, min(100, int(round(float(raw.get("progress") or 0)))))
    except Exception:
        progress_val = 0
    def _safe_int(key: str) -> int:
        try:
            return max(0, int(round(float(raw.get(key) or 0))))
        except Exception:
            return 0
    eta_raw = raw.get("eta_seconds")
    eta_val = None
    if isinstance(eta_raw, (int, float)):
        eta_val = max(0, int(round(eta_raw)))
    return {
        "reachable": True,
        "status": st,
        "targetVariant": str(raw.get("target_variant") or "cu124"),
        "progress": progress_val,
        "downloadedBytes": _safe_int("downloaded_bytes"),
        "totalBytes": _safe_int("total_bytes"),
        "speedBps": _safe_int("speed_bps"),
        "etaSeconds": eta_val,
        "currentFile": str(raw.get("current_file") or ""),
        "filesCompleted": _safe_int("files_completed"),
        "filesTotal": _safe_int("files_total"),
        "phaseFa": str(raw.get("phase_fa") or "آماده نصب نسخه GPU PyTorch"),
        "currentLine": str(raw.get("current_line") or ""),
        "restartRequired": bool(raw.get("restart_required")),
        "gpuHardwareAvailable": bool(raw.get("gpu_hardware_available")),
        "deviceName": str(raw["device_name"]) if raw.get("device_name") else None,
        "torchInstalled": bool(raw.get("torch_installed")),
        "torchVersion": str(raw["torch_version"]) if raw.get("torch_version") else None,
        "torchVariant": str(raw["torch_variant"]) if raw.get("torch_variant") else None,
        "cudaReady": bool(raw.get("cuda_ready")),
        "error": str(raw["error"]).strip() if raw.get("error") else None,
        "startedAt": raw.get("started_at"),
        "finishedAt": raw.get("finished_at"),
    }


def _fetch_local_ocr_torch_endpoint(
    cfg: LlmPromptConfig,
    path_suffix: str,
    method: str = "GET",
    override_url: str = "",
    key_env_override: str = "",
    body_dict: dict | None = None,
) -> tuple[bool, dict]:
    raw_url = (override_url or cfg.local_ocr_url or "").strip()
    if not _is_safe_service_http_url(raw_url):
        return False, {
            "reachable": False,
            "status": "unreachable",
            "targetVariant": "cu124",
            "progress": 0,
            "downloadedBytes": 0,
            "totalBytes": 0,
            "speedBps": 0,
            "etaSeconds": None,
            "currentFile": "",
            "filesCompleted": 0,
            "filesTotal": 0,
            "phaseFa": "سرویس OCR محلی در دسترس نیست",
            "currentLine": "",
            "restartRequired": False,
            "gpuHardwareAvailable": False,
            "deviceName": None,
            "torchInstalled": False,
            "torchVersion": None,
            "torchVariant": None,
            "cudaReady": False,
            "error": "آدرس سرویس OCR محلی معتبر نیست.",
            "startedAt": None,
            "finishedAt": None,
        }
    base_url = _derive_ocr_service_base_url(raw_url)
    target_url = f"{base_url}{path_suffix}"
    key_env = (
        key_env_override.strip().upper()
        if key_env_override and ENV_VAR_RE.match(key_env_override.strip().upper())
        else (cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY")
    )
    headers = {}
    token = os.getenv(key_env, "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data_bytes = None
    if body_dict is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body_dict).encode("utf-8")

    req = urllib.request.Request(target_url, data=data_bytes, headers=headers, method=method)
    try:
        with open_url(req, timeout=12) as resp:
            raw_text = resp.read().decode("utf-8", errors="replace")
        parsed = json.loads(raw_text) if raw_text.strip() else {}
        if not isinstance(parsed, dict):
            parsed = {}
        return True, _normalize_torch_install_payload(parsed)
    except urllib.error.HTTPError as err:
        err_body = ""
        try:
            err_body = err.read().decode("utf-8", errors="replace")[:160]
        except Exception:
            pass
        return False, {
            "reachable": False,
            "status": "unreachable",
            "targetVariant": "cu124",
            "progress": 0,
            "downloadedBytes": 0,
            "totalBytes": 0,
            "speedBps": 0,
            "etaSeconds": None,
            "currentFile": "",
            "filesCompleted": 0,
            "filesTotal": 0,
            "phaseFa": "سرویس OCR محلی در دسترس نیست",
            "currentLine": "",
            "restartRequired": False,
            "gpuHardwareAvailable": False,
            "deviceName": None,
            "torchInstalled": False,
            "torchVersion": None,
            "torchVariant": None,
            "cudaReady": False,
            "error": f"سرویس OCR کد خطای {err.code} برگرداند{f': {err_body}' if err_body else '.'}",
            "startedAt": None,
            "finishedAt": None,
        }
    except Exception as exc:
        return False, {
            "reachable": False,
            "status": "unreachable",
            "targetVariant": "cu124",
            "progress": 0,
            "downloadedBytes": 0,
            "totalBytes": 0,
            "speedBps": 0,
            "etaSeconds": None,
            "currentFile": "",
            "filesCompleted": 0,
            "filesTotal": 0,
            "phaseFa": "سرویس OCR محلی در دسترس نیست",
            "currentLine": "",
            "restartRequired": False,
            "gpuHardwareAvailable": False,
            "deviceName": None,
            "torchInstalled": False,
            "torchVersion": None,
            "torchVariant": None,
            "cudaReady": False,
            "error": f"امکان برقراری ارتباط با سرویس OCR در {target_url} وجود نداشت ({exc}).",
            "startedAt": None,
            "finishedAt": None,
        }


@api_view(["GET", "POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def setup_ocr_torch_status(request):
    cfg = _get_or_create_settings_config()
    override_url = ""
    key_env = ""
    if request.method == "POST" and isinstance(request.data, dict):
        override_url = str(request.data.get("localOcrUrl") or "").strip()
        key_env = str(request.data.get("localOcrKeyEnvVar") or "").strip()
    else:
        override_url = str(request.query_params.get("localOcrUrl") or "").strip()
        key_env = str(request.query_params.get("localOcrKeyEnvVar") or "").strip()
    if override_url and not _is_safe_service_http_url(override_url):
        return Response({"error": "آدرس سرویس OCR محلی معتبر نیست."}, status=status.HTTP_400_BAD_REQUEST)
    _, payload = _fetch_local_ocr_torch_endpoint(
        cfg, "/model/torch/status", method="GET", override_url=override_url, key_env_override=key_env
    )
    return Response(payload)


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def setup_ocr_torch_install(request):
    cfg = _get_or_create_settings_config()
    body = request.data if isinstance(request.data, dict) else {}
    override_url = str(body.get("localOcrUrl") or "").strip()
    key_env = str(body.get("localOcrKeyEnvVar") or "").strip()
    if override_url and not _is_safe_service_http_url(override_url):
        return Response({"error": "آدرس سرویس OCR محلی معتبر نیست."}, status=status.HTTP_400_BAD_REQUEST)
    allowed_variants = {"cuda", "cu118", "cu121", "cu124", "cu126", "cu128", "cpu"}
    requested = str(body.get("variant") or "cu124").strip().lower()
    variant = requested if requested in allowed_variants else "cu124"
    ok, payload = _fetch_local_ocr_torch_endpoint(
        cfg,
        "/model/torch/install",
        method="POST",
        override_url=override_url,
        key_env_override=key_env,
        body_dict={"variant": variant},
    )
    record_system_log(
        level="info" if ok else "warn",
        source="ocr",
        username=getattr(request.user, "username", None),
        message=(
            f"درخواست نصب PyTorch ({variant}) روی سرویس OCR ارسال شد."
            if ok
            else "شروع نصب PyTorch GPU ناموفق بود: سرویس OCR در دسترس نیست."
        ),
        details={"status": payload.get("status"), "targetVariant": variant},
    )
    return Response(
        payload,
        status=status.HTTP_202_ACCEPTED if ok else status.HTTP_502_BAD_GATEWAY,
    )


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def setup_complete(request):
    cfg = _get_or_create_settings_config()
    patch = request.data if isinstance(request.data, dict) else {}
    try:
        merged = dict(patch)
        merged["ocrEngine"] = merged.get("ocrEngine") or LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR
        merged["localOcrEngine"] = "granite_docling_v2_500m"
        merged["setupCompleted"] = True
        cfg = _apply_settings_patch(cfg, merged)
        cfg.setup_completed = True
        cfg.setup_completed_at = timezone.now()
        cfg.save()
        record_system_log(
            level="info",
            source="settings",
            username=getattr(request.user, "username", None),
            message="راه‌اندازی اولیه سرور لب‌پاک با موفقیت تکمیل شد.",
            details={
                "ocrEngine": cfg.ocr_engine,
                "provider": cfg.provider,
                "llmModel": cfg.model_name,
            },
        )
        return Response(
            {
                "ok": True,
                "settings": _serialize_settings(cfg),
                "envStatus": _get_env_status(cfg),
                "setupCompleted": True,
                "setupCompletedAt": cfg.setup_completed_at.isoformat() if cfg.setup_completed_at else None,
            }
        )
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["GET", "PUT"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def settings_config(request):
    cfg = _get_or_create_settings_config()
    if request.method == "GET":
        return Response(_settings_response_payload(cfg))

    patch = request.data or {}
    try:
        ocr_engine = patch.get("ocrEngine", cfg.ocr_engine)
        if ocr_engine in LlmPromptConfig.OcrEngine.values:
            cfg.ocr_engine = ocr_engine

        azure_endpoint = (
            str(patch.get("azureDocEndpoint")).strip().rstrip("/")
            if isinstance(patch.get("azureDocEndpoint"), str)
            else cfg.azure_doc_endpoint
        )
        if (cfg.ocr_engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL or azure_endpoint) and (
            not azure_endpoint or not _is_valid_http_url(azure_endpoint)
        ):
            raise ValueError(
                "آدرس Endpoint سرویس Azure Document Intelligence باید معتبر باشد و با http:// یا https:// شروع شود."
            )
        cfg.azure_doc_endpoint = azure_endpoint

        if patch.get("azureDocModelId") in ("prebuilt-layout", "prebuilt-read"):
            cfg.azure_doc_model_id = patch["azureDocModelId"]
        if isinstance(patch.get("azureDocApiVersion"), str) and patch["azureDocApiVersion"].strip():
            cfg.azure_doc_api_version = patch["azureDocApiVersion"].strip()[:32]
        if patch.get("azureDocOutputFormat") in ("markdown", "text"):
            cfg.azure_doc_output_format = patch["azureDocOutputFormat"]
        if isinstance(patch.get("azureDocLocale"), str):
            cfg.azure_doc_locale = patch["azureDocLocale"].strip()[:32]
        cfg.azure_doc_key_env_var = _validate_env_var_name(
            patch.get("azureDocKeyEnvVar"),
            cfg.azure_doc_key_env_var or "AZURE_DOCUMENT_INTELLIGENCE_KEY",
            "Azure",
        )

        gv_endpoint = (
            str(patch.get("googleVisionEndpoint")).strip()
            if isinstance(patch.get("googleVisionEndpoint"), str)
            else cfg.google_vision_endpoint
        )
        if not gv_endpoint or not _is_valid_http_url(gv_endpoint):
            raise ValueError(
                "آدرس Endpoint سرویس Google Cloud Vision باید معتبر باشد و با https:// شروع شود."
            )
        cfg.google_vision_endpoint = gv_endpoint
        if patch.get("googleVisionFeature") in ("DOCUMENT_TEXT_DETECTION", "TEXT_DETECTION"):
            cfg.google_vision_feature = patch["googleVisionFeature"]
        if isinstance(patch.get("googleVisionLanguageHints"), str):
            cfg.google_vision_language_hints = patch["googleVisionLanguageHints"].strip()[:64]
        if isinstance(patch.get("googleVisionReconstructLines"), bool):
            cfg.google_vision_reconstruct_lines = patch["googleVisionReconstructLines"]
        cfg.google_vision_key_env_var = _validate_env_var_name(
            patch.get("googleVisionKeyEnvVar"),
            cfg.google_vision_key_env_var or "GOOGLE_CLOUD_VISION_API_KEY",
            "Google Vision",
        )

        if patch.get("localOcrEngine") in ("granite_docling_v2_500m", "paddleocr", "easyocr"):
            cfg.local_ocr_engine = "granite_docling_v2_500m"
        local_url = (
            str(patch.get("localOcrUrl")).strip()
            if isinstance(patch.get("localOcrUrl"), str)
            else cfg.local_ocr_url
        )
        if not local_url or not _is_valid_http_url(local_url):
            raise ValueError(
                "آدرس سرویس Granite Docling V2 (OCR محلی) باید معتبر باشد و با http:// یا https:// شروع شود."
            )
        cfg.local_ocr_url = local_url
        if isinstance(patch.get("localOcrLanguages"), str) and patch["localOcrLanguages"].strip():
            cfg.local_ocr_languages = patch["localOcrLanguages"].strip()[:64]
        if isinstance(patch.get("localOcrUseTableStructure"), bool):
            cfg.local_ocr_use_table_structure = patch["localOcrUseTableStructure"]
        if isinstance(patch.get("localOcrReconstructLines"), bool):
            cfg.local_ocr_reconstruct_lines = patch["localOcrReconstructLines"]
        if isinstance(patch.get("localOcrUseGpu"), bool):
            cfg.local_ocr_use_gpu = patch["localOcrUseGpu"]
        cfg.local_ocr_key_env_var = _validate_env_var_name(
            patch.get("localOcrKeyEnvVar"),
            cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY",
            "OCR محلی",
        )

        if patch.get("provider") in LlmPromptConfig.Provider.values:
            cfg.provider = patch["provider"]

        base_url = (
            str(patch.get("llmBaseUrl")).strip().rstrip("/")
            if isinstance(patch.get("llmBaseUrl"), str)
            else (cfg.base_url or getattr(settings, "LLM_BASE_URL", ""))
        )
        if not base_url or not _is_valid_http_url(base_url):
            raise ValueError(
                "آدرس سرور مدل (Base URL) باید معتبر باشد و با http:// یا https:// شروع شود."
            )
        cfg.base_url = base_url

        if isinstance(patch.get("ocrModel"), str) and patch["ocrModel"].strip():
            cfg.ocr_model = patch["ocrModel"].strip()[:128]
        if isinstance(patch.get("llmModel"), str) and patch["llmModel"].strip():
            cfg.model_name = patch["llmModel"].strip()[:128]

        cfg.api_key_env_var = _validate_env_var_name(
            patch.get("apiKeyEnvVar"),
            cfg.api_key_env_var or "LLM_API_KEY",
            "LLM",
        )

        if isinstance(patch.get("temperature"), (int, float)):
            cfg.temperature = max(0.0, min(1.5, round(float(patch["temperature"]), 2)))
        if isinstance(patch.get("timeoutSeconds"), (int, float)):
            cfg.timeout_seconds = max(10, min(300, int(round(float(patch["timeoutSeconds"])))))
        if isinstance(patch.get("skipBlurryPages"), bool):
            cfg.skip_blurry_pages = patch["skipBlurryPages"]
        if isinstance(patch.get("minOcrQuality"), (int, float)):
            cfg.min_ocr_quality = max(0, min(90, int(round(float(patch["minOcrQuality"])))))

        if isinstance(patch.get("generalPrompt"), str) and patch["generalPrompt"].strip():
            cfg.general_prompt = patch["generalPrompt"]
        if isinstance(patch.get("trisomyPrompt"), str) and patch["trisomyPrompt"].strip():
            cfg.trisomy_prompt = patch["trisomyPrompt"]
        if isinstance(patch.get("trisomyHighRiskCutoff"), (int, float)):
            cfg.trisomy_high_risk_cutoff = max(
                10, min(5000, int(round(float(patch["trisomyHighRiskCutoff"]))))
            )

        cfg.save()
        return Response(_settings_response_payload(cfg))
    except ValueError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def settings_reset_prompt(request):
    cfg = _get_or_create_settings_config()
    cfg.general_prompt = DEFAULT_GENERAL_LAB_PROMPT
    cfg.save(update_fields=["general_prompt", "updated_at"])
    return Response(_settings_response_payload(cfg))


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def settings_reset_trisomy_prompt(request):
    cfg = _get_or_create_settings_config()
    cfg.trisomy_prompt = DEFAULT_TRISOMY_PROMPT
    cfg.save(update_fields=["trisomy_prompt", "updated_at"])
    return Response(_settings_response_payload(cfg))


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def settings_test_llm(request):
    cfg = _get_or_create_settings_config()
    override = request.data or {}
    provider = override.get("provider")
    if provider not in LlmPromptConfig.Provider.values:
        provider = cfg.provider

    base_url = (
        str(override.get("llmBaseUrl"))
        if isinstance(override.get("llmBaseUrl"), str)
        else (cfg.base_url or getattr(settings, "LLM_BASE_URL", ""))
    ).strip().rstrip("/")
    model = (
        str(override.get("llmModel"))
        if isinstance(override.get("llmModel"), str)
        else cfg.model_name
    ).strip() or "nmotron-opencode"
    env_var = (
        str(override.get("apiKeyEnvVar"))
        if isinstance(override.get("apiKeyEnvVar"), str)
        else cfg.api_key_env_var
    ).strip() or "LLM_API_KEY"

    if not base_url or not _is_valid_http_url(base_url):
        return Response(
            {
                "ok": False,
                "provider": provider,
                "model": model,
                "message": "آدرس سرور مدل (Base URL) معتبر نیست.",
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    api_key = os.getenv(env_var, "").strip() or getattr(settings, "LLM_API_KEY", "not-needed")
    endpoint = _build_openai_endpoint(base_url, "/models")
    started = time.monotonic()
    req = urllib.request.Request(
        endpoint,
        headers={"Authorization": f"Bearer {api_key}"},
        method="GET",
    )
    try:
        with open_url(req, timeout=12):
            latency_ms = int((time.monotonic() - started) * 1000)
            return Response(
                {
                    "ok": True,
                    "provider": provider,
                    "model": model,
                    "latencyMs": latency_ms,
                    "message": f"اتصال به سرور مدل با موفقیت برقرار شد ({latency_ms}ms).",
                }
            )
    except urllib.error.HTTPError as err:
        latency_ms = int((time.monotonic() - started) * 1000)
        err_body = ""
        try:
            err_body = err.read().decode("utf-8", errors="replace")[:800]
        except Exception:
            pass
        record_system_log(
            level="error",
            source="settings",
            status_code=err.code,
            duration_ms=latency_ms,
            username=getattr(request.user, "username", None),
            message=f"آزمون اتصال LLM ناموفق بود (HTTP {err.code})",
            details={
                "endpoint": endpoint,
                "provider": provider,
                "model": model,
                "apiKeyEnvVar": env_var,
                "hasEnvKey": bool(os.getenv(env_var, "").strip()),
                "responseBody": err_body,
            },
        )
        return Response(
            {
                "ok": False,
                "provider": provider,
                "model": model,
                "latencyMs": latency_ms,
                "message": f"سرور مدل کد خطای {err.code} برگرداند.",
            },
            status=status.HTTP_502_BAD_GATEWAY,
        )
    except Exception as exc:
        record_system_log(
            level="error",
            source="settings",
            username=getattr(request.user, "username", None),
            message=f"خطا در برقراری ارتباط با سرور LLM: {exc}",
            details={"endpoint": endpoint, "provider": provider, "model": model},
        )
        return Response(
            {
                "ok": False,
                "provider": provider,
                "model": model,
                "message": "امکان برقراری ارتباط با آدرس سرور مدل وجود نداشت.",
            },
            status=status.HTTP_502_BAD_GATEWAY,
        )


def _generate_probe_png_base64() -> str:
    img = Image.new("RGB", (180, 48), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((12, 14), "WBC 7.2 HGB 14.1", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


@api_view(["POST"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def settings_test_ocr(request):
    cfg = _get_or_create_settings_config()
    merged = _serialize_settings(cfg)
    if isinstance(request.data, dict):
        merged.update({k: v for k, v in request.data.items() if v is not None})

    engine = merged.get("ocrEngine", "vision_llm")
    started = time.monotonic()

    try:
        if engine == LlmPromptConfig.OcrEngine.VISION_LLM:
            base_url = str(merged.get("llmBaseUrl") or "").strip().rstrip("/")
            env_var = str(merged.get("apiKeyEnvVar") or "LLM_API_KEY").strip()
            api_key = os.getenv(env_var, "").strip() or getattr(settings, "LLM_API_KEY", "not-needed")
            if not base_url or not _is_valid_http_url(base_url):
                return Response(
                    {
                        "ok": False,
                        "ocrEngine": engine,
                        "message": "آدرس Base URL مدل Vision LLM معتبر نیست.",
                    },
                    status=status.HTTP_502_BAD_GATEWAY,
                )
            req = urllib.request.Request(
                _build_openai_endpoint(base_url, "/models"),
                headers={"Authorization": f"Bearer {api_key}"},
                method="GET",
            )
            with open_url(req, timeout=12):
                pass
            latency_ms = int((time.monotonic() - started) * 1000)
            return Response(
                {
                    "ok": True,
                    "ocrEngine": engine,
                    "latencyMs": latency_ms,
                    "detail": str(merged.get("ocrModel") or merged.get("llmModel") or ""),
                    "message": f"موتور Vision LLM آماده است ({latency_ms}ms).",
                }
            )

        if engine == LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR:
            local_url = str(merged.get("localOcrUrl") or "").strip()
            if not local_url or not _is_valid_http_url(local_url):
                raise RuntimeError("آدرس سرویس OCR محلی معتبر نیست.")
            health_url = re.sub(r"/ocr/?$", "/health", local_url, flags=re.IGNORECASE)
            key_env = str(merged.get("localOcrKeyEnvVar") or "LOCAL_OCR_API_KEY").strip()
            api_key = os.getenv(key_env, "").strip()
            headers = {}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            req = urllib.request.Request(
                health_url,
                headers=headers,
                method="GET",
            )
            with open_url(req, timeout=12) as resp:
                raw_health = resp.read().decode("utf-8", errors="replace")
            try:
                health_info = json.loads(raw_health)
            except Exception:
                health_info = {}
            engines = health_info.get("engines") if isinstance(health_info, dict) else None
            if isinstance(engines, dict) and engines.get("granite_docling_v2_500m") is False:
                raise RuntimeError(
                    "سرویس محلی در دسترس است اما موتور granite_docling_v2_500m در آن نصب نشده است."
                )
            latency_ms = int((time.monotonic() - started) * 1000)
            return Response(
                {
                    "ok": True,
                    "ocrEngine": engine,
                    "latencyMs": latency_ms,
                    "detail": "granite_docling_v2_500m (markdown)",
                    "message": f"اتصال به سرویس Granite Docling V2 (500M) برقرار شد ({latency_ms}ms).",
                }
            )

        if engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL:
            endpoint = str(merged.get("azureDocEndpoint") or "").strip().rstrip("/")
            key_env = str(merged.get("azureDocKeyEnvVar") or "AZURE_DOCUMENT_INTELLIGENCE_KEY").strip()
            api_key = os.getenv(key_env, "").strip()
            if not endpoint or not api_key:
                raise RuntimeError(f"نشانی Endpoint یا کلید {key_env} تنظیم نشده است.")
            api_ver = str(merged.get("azureDocApiVersion") or "2024-11-30").strip()
            probe_url = f"{endpoint}/documentintelligence/info?api-version={api_ver}"
            req = urllib.request.Request(
                probe_url,
                headers={"Ocp-Apim-Subscription-Key": api_key},
                method="GET",
            )
            with open_url(req, timeout=12):
                pass
            latency_ms = int((time.monotonic() - started) * 1000)
            return Response(
                {
                    "ok": True,
                    "ocrEngine": engine,
                    "latencyMs": latency_ms,
                    "message": f"اتصال به Azure Document Intelligence برقرار شد ({latency_ms}ms).",
                }
            )

        if engine == LlmPromptConfig.OcrEngine.GOOGLE_VISION:
            endpoint = str(
                merged.get("googleVisionEndpoint")
                or "https://vision.googleapis.com/v1/images:annotate"
            ).strip()
            key_env = str(merged.get("googleVisionKeyEnvVar") or "GOOGLE_CLOUD_VISION_API_KEY").strip()
            api_key = os.getenv(key_env, "").strip()
            if not api_key:
                raise RuntimeError(f"متغیر محیطی {key_env} تنظیم نشده است.")
            probe_b64 = _generate_probe_png_base64()
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(
                    {
                        "requests": [
                            {
                                "image": {"content": probe_b64},
                                "features": [{"type": merged.get("googleVisionFeature") or "DOCUMENT_TEXT_DETECTION"}],
                            }
                        ]
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Goog-Api-Key": api_key},
                method="POST",
            )
            with open_url(req, timeout=15):
                pass
            latency_ms = int((time.monotonic() - started) * 1000)
            return Response(
                {
                    "ok": True,
                    "ocrEngine": engine,
                    "latencyMs": latency_ms,
                    "message": f"اتصال به Google Cloud Vision برقرار شد ({latency_ms}ms).",
                }
            )

        raise RuntimeError("موتور OCR انتخاب‌شده پشتیبانی نمی‌شود.")
    except urllib.error.HTTPError as err:
        err_body = ""
        try:
            err_body = err.read().decode("utf-8", errors="replace")[:800]
        except Exception:
            pass
        record_system_log(
            level="error",
            source="ocr",
            status_code=err.code,
            username=getattr(request.user, "username", None),
            message=f"آزمون اتصال OCR ({engine}) ناموفق بود (HTTP {err.code})",
            details={"ocrEngine": engine, "responseBody": err_body},
        )
        return Response(
            {
                "ok": False,
                "ocrEngine": engine,
                "message": f"سرویس OCR کد خطای {err.code} برگرداند.",
            },
            status=status.HTTP_502_BAD_GATEWAY,
        )
    except Exception as exc:
        record_system_log(
            level="error",
            source="ocr",
            username=getattr(request.user, "username", None),
            message=f"آزمون اتصال OCR ({engine}) ناموفق بود: {exc}",
            details={"ocrEngine": engine},
        )
        return Response(
            {
                "ok": False,
                "ocrEngine": engine,
                "message": str(exc) or "خطا در برقراری ارتباط با سرویس OCR.",
            },
            status=status.HTTP_502_BAD_GATEWAY,
        )


# =============================================================================
# OPERATOR SYSTEM LOGS & DIAGNOSTICS
# =============================================================================


@api_view(["GET", "DELETE"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated, IsClinicOperator])
def logs_view(request):
    if request.method == "DELETE":
        clear_system_logs(actor_username=getattr(request.user, "username", None))
        return Response({"ok": True})

    cfg = _get_or_create_settings_config()
    env_var = cfg.api_key_env_var or "LLM_API_KEY"
    azure_env = cfg.azure_doc_key_env_var or "AZURE_DOCUMENT_INTELLIGENCE_KEY"
    google_env = cfg.google_vision_key_env_var or "GOOGLE_CLOUD_VISION_API_KEY"
    local_env = cfg.local_ocr_key_env_var or "LOCAL_OCR_API_KEY"

    level = request.query_params.get("level")
    source = request.query_params.get("source")
    search = request.query_params.get("q")
    job_id = request.query_params.get("jobId")
    try:
        limit = int(request.query_params.get("limit") or 250)
    except ValueError:
        limit = 250

    items, total = query_system_logs(
        level=level,
        source=source,
        search=search,
        job_id=job_id,
        limit=limit,
    )

    return Response(
        {
            "logs": items,
            "total": total,
            "backendMode": "django",
            "diagnostics": {
                "ocrEngine": cfg.ocr_engine,
                "provider": cfg.provider,
                "llmBaseUrl": cfg.base_url or getattr(settings, "LLM_BASE_URL", ""),
                "llmModel": cfg.model_name,
                "ocrModel": cfg.ocr_model or cfg.model_name,
                "apiKeyEnvVar": env_var,
                "apiKeyConfigured": bool(os.getenv(env_var, "").strip()),
                "azureKeyConfigured": bool(os.getenv(azure_env, "").strip()),
                "googleVisionKeyConfigured": bool(os.getenv(google_env, "").strip()),
                "localOcrKeyConfigured": bool(os.getenv(local_env, "").strip()),
            },
        }
    )


# =============================================================================
# PROTECTED UPLOADED REPORT IMAGES
# =============================================================================


@api_view(["GET"])
@authentication_classes([BearerTokenAuthentication])
@permission_classes([permissions.IsAuthenticated])
def serve_protected_upload(request, object_key: str):
    clean_key = (object_key or "").lstrip("/")
    if not clean_key or ".." in clean_key.split("/"):
        return Response(
            {"error": "نام فایل نامعتبر است."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    role = get_user_role(request.user)
    if role != UserProfile.Role.OPERATOR:
        allowed = False
        for keys in AnalysisJob.objects.filter(user=request.user).values_list("image_keys", flat=True):
            if isinstance(keys, list) and clean_key in keys:
                allowed = True
                break
        if not allowed:
            return Response(
                {"error": "شما مجوز مشاهده این تصویر را ندارید."},
                status=status.HTTP_403_FORBIDDEN,
            )

    try:
        raw_bytes = download_report_image(clean_key)
    except ValueError:
        return Response(
            {"error": "نام فایل نامعتبر است."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except Exception:
        return Response(
            {"error": "تصویر یافت نشد."},
            status=status.HTTP_404_NOT_FOUND,
        )

    content_type, _ = mimetypes.guess_type(clean_key)
    return HttpResponse(raw_bytes, content_type=content_type or "image/jpeg")


# =============================================================================
# ANALYSIS JOBS VIEWSET
# =============================================================================


class LabJobsPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100

    def get_paginated_response(self, data):
        return Response(
            {
                "count": self.page.paginator.count,
                "page": self.page.number,
                "page_size": self.get_page_size(self.request),
                "results": data,
            }
        )


def _apply_ocr_edits_to_job(job: AnalysisJob, data: dict) -> AnalysisJob:
    pages_meta = list(job.pages_meta or [])
    raw_pages = data.get("pages")
    if isinstance(raw_pages, list) and raw_pages:
        edits_by_page: dict[int, str] = {}
        for entry in raw_pages:
            if isinstance(entry, dict) and isinstance(entry.get("pageNumber"), int):
                edits_by_page[entry["pageNumber"]] = str(entry.get("ocrText") or "")
        for p in pages_meta:
            pnum = int(p.get("pageNumber") or 0)
            if pnum in edits_by_page:
                edited = edits_by_page[pnum].strip()
                p["ocrText"] = edited
                if edited:
                    p["status"] = "extracted"
                    p.pop("skipReasonFa", None)

    combined = str(data.get("ocr_text") or "").strip() if isinstance(data.get("ocr_text"), str) else ""
    if not combined and pages_meta:
        parts = []
        for p in pages_meta:
            txt = str(p.get("ocrText") or "").strip()
            if txt:
                parts.append(f"--- صفحه {p.get('pageNumber')} ---\n{txt}")
        combined = "\n\n".join(parts)

    job.pages_meta = pages_meta
    job.ocr_text = combined
    job.save(update_fields=["pages_meta", "ocr_text", "updated_at"])
    return job


class AnalysisJobViewSet(viewsets.ModelViewSet):
    queryset = AnalysisJob.objects.select_related("user", "user__profile").all()
    authentication_classes = [BearerTokenAuthentication]
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    pagination_class = LabJobsPagination

    def get_serializer_class(self):
        if self.action == "list":
            return AnalysisJobListSerializer
        return AnalysisJobDetailSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        if get_user_role(self.request.user) != UserProfile.Role.OPERATOR:
            qs = qs.filter(user=self.request.user)
        category = self.request.query_params.get("category")
        if category and category in AnalysisJob.Category.values:
            qs = qs.filter(category=category)
        return qs

    def create(self, request, *args, **kwargs):
        title = str(request.data.get("title", "")).strip()
        raw_category = str(request.data.get("category", "auto")).strip()
        is_auto_category = raw_category == "auto" or not raw_category
        category = (
            raw_category
            if raw_category in AnalysisJob.Category.values
            else AnalysisJob.Category.FULL_CHECKUP
        )
        trisomy_type = (
            str(request.data.get("trisomy_type", "")).strip()
            if category == AnalysisJob.Category.TRISOMY_PREGNANCY
            else ""
        )
        patient_context = str(request.data.get("patient_context", "")).strip()
        images = request.FILES.getlist("images")

        if not title:
            return Response(
                {"error": "عنوان آزمایش الزامی است."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not images:
            return Response(
                {"error": "حداقل یک تصویر از برگه آزمایش بارگذاری کنید."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        ok, billing_mode, payment_amount, error_msg = consume_analysis_entitlement(request.user)
        if not ok:
            return Response(
                {"error": error_msg, "code": "PAYMENT_REQUIRED"},
                status=status.HTTP_402_PAYMENT_REQUIRED,
            )

        job_owner = request.user
        if get_user_role(request.user) == UserProfile.Role.OPERATOR:
            requested_owner_id = str(request.data.get("owner_id") or "").strip()
            if requested_owner_id:
                candidate = User.objects.filter(id=requested_owner_id, is_active=True).first()
                if candidate:
                    job_owner = candidate
                    billing_mode = "operator_exempt"
                    payment_amount = 0

        job = AnalysisJob.objects.create(
            user=job_owner,
            title=title,
            category=category,
            category_auto=is_auto_category,
            trisomy_type=trisomy_type,
            patient_context=patient_context,
            billing_mode=billing_mode,
            payment_amount_toman=payment_amount,
            status=AnalysisJob.Status.PENDING,
            stage="queued",
            progress=5,
            current_page=1,
            page_count=len(images),
        )

        try:
            image_keys = []
            pages_meta = []
            for idx, img in enumerate(images, start=1):
                ext = img.name.split(".")[-1] if "." in img.name else "jpg"
                key = f"jobs/{job.id}/page_{idx}_{uuid.uuid4().hex[:8]}.{ext}"
                upload_report_image(img.file, key, img.content_type)
                image_keys.append(key)
                pages_meta.append(
                    {
                        "pageNumber": idx,
                        "key": key,
                        "mimeType": img.content_type or "image/jpeg",
                        "status": "pending",
                    }
                )

            job.image_keys = image_keys
            job.pages_meta = pages_meta
            job.save(update_fields=["image_keys", "pages_meta", "updated_at"])

            AuditEvent.objects.create(
                job=job,
                event_type="job_created",
                detail={"page_count": len(images), "billing_mode": billing_mode},
            )

            broadcast_queue_snapshot(job_owner.id)
            process_lab_report_job.delay(str(job.id))
            return Response(
                {
                    "job_id": str(job.id),
                    "job": AnalysisJobDetailSerializer(job).data,
                    "user": to_public_user(request.user),
                },
                status=status.HTTP_201_CREATED,
            )
        except Exception:
            logger.exception("[job=%s] Failed during job creation / storage upload / Celery dispatch", job.id)
            raise

    @action(detail=True, methods=["patch"], url_path="ocr")
    def update_ocr(self, request, pk=None):
        job = self.get_object()
        job = _apply_ocr_edits_to_job(job, request.data if isinstance(request.data, dict) else {})
        broadcast_job_event(job, "job:snapshot")
        return Response({"job": AnalysisJobDetailSerializer(job).data})

    @action(detail=True, methods=["post"], url_path="confirm-ocr")
    def confirm_ocr(self, request, pk=None):
        job = self.get_object()
        job = _apply_ocr_edits_to_job(job, request.data if isinstance(request.data, dict) else {})
        if not (job.ocr_text or "").strip():
            return Response(
                {
                    "error": "متن استخراج‌شده خالی است. لطفاً پیش از شروع تحلیل، متن برگه آزمایش را وارد کنید."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        job.status = AnalysisJob.Status.PROCESSING
        job.stage = "ai_validating"
        job.progress = 60
        job.error_message = ""
        job.ai_result = None
        job.dart_health_score = None
        job.save(
            update_fields=[
                "status",
                "stage",
                "progress",
                "error_message",
                "ai_result",
                "dart_health_score",
                "updated_at",
            ]
        )

        AuditEvent.objects.create(job=job, event_type="ocr_confirmed")
        broadcast_job_event(job, "job:snapshot")
        broadcast_queue_snapshot(job.user_id)
        process_lab_report_job.delay(str(job.id), ai_only=True)
        return Response(
            {
                "status": "started",
                "job_id": str(job.id),
                "job": AnalysisJobDetailSerializer(job).data,
            }
        )

    @action(detail=True, methods=["post"])
    def retry(self, request, pk=None):
        job = self.get_object()
        ai_only = bool(
            isinstance(request.data, dict)
            and request.data.get("mode") == "ai_only"
            and (job.ocr_text or "").strip()
        )
        job.status = AnalysisJob.Status.PROCESSING if ai_only else AnalysisJob.Status.PENDING
        job.stage = "ai_validating" if ai_only else "queued"
        job.progress = 60 if ai_only else 5
        job.error_message = ""
        job.save(update_fields=["status", "stage", "progress", "error_message", "updated_at"])

        AuditEvent.objects.create(job=job, event_type="job_retried", detail={"ai_only": ai_only})
        broadcast_job_event(job, "job:snapshot")
        process_lab_report_job.delay(str(job.id), ai_only=ai_only)
        return Response({"status": "restarted", "job_id": str(job.id)})

    def destroy(self, request, *args, **kwargs):
        job = self.get_object()
        owner_id = job.user_id
        try:
            delete_report_objects(job.image_keys or [])
        except Exception:
            logger.exception("[job=%s] Failed to delete report objects from storage", job.id)
            raise
        resp = super().destroy(request, *args, **kwargs)
        broadcast_queue_snapshot(owner_id)
        return resp
