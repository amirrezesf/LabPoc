import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from datetime import timedelta
from typing import Any

from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone
from rest_framework import authentication, exceptions, permissions

from .models import PaymentRecord, UserProfile

User = get_user_model()

ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60  # 24 hours
REFRESH_TOKEN_TTL_SECONDS = 5 * 24 * 60 * 60  # 5 days
ACCESS_COOKIE_NAME = "labpoc_access"
REFRESH_COOKIE_NAME = "labpoc_refresh"

BILLING_PLANS: list[dict[str, Any]] = [
    {
        "id": "pay_per_test",
        "titleFa": "تحلیل تک‌آزمایش",
        "subtitleFa": "پرداخت موردی برای هر برگه آزمایش",
        "priceToman": 89000,
        "creditsAdded": 1,
        "durationDays": None,
        "unlimited": False,
        "featuresFa": [
            "۱ اعتبار تحلیل کامل آزمایش (چند صفحه‌ای)",
            "استخراج هوشمند متن (OCR) و بازبینی قبل از تحلیل",
            "گزارش کامل فارسی و خروجی PDF قابل چاپ",
        ],
    },
    {
        "id": "pack_5",
        "titleFa": "بسته ۵ آزمایش",
        "subtitleFa": "مناسب پایش دوره‌ای و آزمایش‌های خانواده",
        "priceToman": 290000,
        "creditsAdded": 5,
        "durationDays": 90,
        "unlimited": False,
        "recommended": True,
        "featuresFa": [
            "۵ اعتبار تحلیل کامل آزمایش (۵۸,۰۰۰ تومان برای هر آزمایش)",
            "پشتیبانی از غربالگری بارداری، تریزومی و چکاپ کامل",
            "اعتبار استفاده به مدت ۹۰ روز بدون محدودیت صفحه",
        ],
    },
    {
        "id": "monthly_unlimited",
        "titleFa": "اشتراک ماهانه نامحدود",
        "subtitleFa": "تحلیل بدون محدودیت برای ۳۰ روز",
        "priceToman": 490000,
        "creditsAdded": 0,
        "durationDays": 30,
        "unlimited": True,
        "featuresFa": [
            "ثبت و تحلیل نامحدود آزمایش‌ها به مدت ۳۰ روز",
            "اولویت صف پردازش هوشمند OCR و هوش مصنوعی",
            "دسترسی کامل به بایگانی و مقایسه آزمایش‌ها",
        ],
    },
]


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(val: str) -> bytes:
    padding = "=" * (-len(val) % 4)
    return base64.urlsafe_b64decode(val + padding)


def _signing_secret() -> bytes:
    secret = getattr(settings, "SECRET_KEY", "") or "dev-secret-key"
    return secret.encode("utf-8")


def get_env_operator_username() -> str:
    return os.getenv("OPERATOR_USERNAME", "").strip().lower() or "root"


def get_env_operator_passcode() -> str:
    return os.getenv("OPERATOR_PASSCODE", "").strip()


def timing_safe_string_match(candidate: str, target: str) -> bool:
    a = hashlib.sha256(candidate.encode("utf-8")).digest()
    b = hashlib.sha256(target.encode("utf-8")).digest()
    return hmac.compare_digest(a, b)


def ensure_user_profile(user) -> UserProfile:
    try:
        return user.profile
    except UserProfile.DoesNotExist:
        role = (
            UserProfile.Role.OPERATOR
            if (user.is_staff or user.is_superuser)
            else UserProfile.Role.PATIENT
        )
        full_name = user.get_full_name().strip() or user.username
        profile, _ = UserProfile.objects.get_or_create(
            user=user,
            defaults={
                "role": role,
                "full_name": full_name,
                "is_primary_operator": bool(user.is_superuser),
            },
        )
        return profile


def get_user_role(user) -> str:
    if not user or not user.is_authenticated:
        return UserProfile.Role.PATIENT
    profile = ensure_user_profile(user)
    if user.is_superuser and profile.role != UserProfile.Role.OPERATOR:
        return UserProfile.Role.OPERATOR
    return profile.role


def has_active_unlimited(profile: UserProfile) -> bool:
    if not profile.unlimited_until:
        return False
    return profile.unlimited_until > timezone.now()


def to_public_user(user) -> dict[str, Any]:
    profile = ensure_user_profile(user)
    role = get_user_role(user)
    billing_exempt = role == UserProfile.Role.OPERATOR
    unlimited_active = has_active_unlimited(profile)
    can_analyze = billing_exempt or unlimited_active or profile.analysis_credits > 0

    payload: dict[str, Any] = {
        "id": str(user.id),
        "username": user.username,
        "fullName": profile.full_name or user.get_full_name() or user.username,
        "role": role,
        "billingExempt": billing_exempt,
        "activePlan": profile.active_plan,
        "analysisCredits": 0 if billing_exempt else profile.analysis_credits,
        "unlimitedUntil": (
            profile.unlimited_until.isoformat() if unlimited_active else None
        ),
        "hasActiveUnlimited": unlimited_active,
        "canAnalyze": can_analyze,
        "createdAt": profile.created_at.isoformat(),
    }
    if profile.phone:
        payload["phone"] = profile.phone
    return payload


def _sign_jwt_token(user, token_use: str, ttl_seconds: int) -> str:
    role = get_user_role(user)
    now_ms = int(time.time() * 1000)
    header = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode(
            "utf-8"
        )
    )
    payload_dict: dict[str, Any] = {
        "sub": str(user.id),
        "role": role,
        "tokenUse": token_use,
        "iat": now_ms,
        "exp": now_ms + ttl_seconds * 1000,
    }
    if token_use == "refresh":
        payload_dict["jti"] = secrets.token_hex(16)
    payload = _b64url_encode(
        json.dumps(payload_dict, separators=(",", ":")).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("utf-8")
    signature = _b64url_encode(
        hmac.new(_signing_secret(), signing_input, hashlib.sha256).digest()
    )
    return f"{header}.{payload}.{signature}"


def create_auth_token(user) -> str:
    return _sign_jwt_token(user, "access", ACCESS_TOKEN_TTL_SECONDS)


def create_refresh_token(user) -> str:
    return _sign_jwt_token(user, "refresh", REFRESH_TOKEN_TTL_SECONDS)


def verify_auth_token(token: str, expected_use: str = "access"):
    parts = token.strip().split(".")
    if len(parts) != 3:
        return None
    header, payload, signature = parts
    if not header or not payload or not signature:
        return None

    signing_input = f"{header}.{payload}".encode("utf-8")
    expected_sig = _b64url_encode(
        hmac.new(_signing_secret(), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(signature, expected_sig):
        return None

    try:
        decoded = json.loads(_b64url_decode(payload).decode("utf-8"))
        sub = decoded.get("sub")
        role = decoded.get("role")
        token_use = decoded.get("tokenUse")
        exp = decoded.get("exp")
        if (
            not sub
            or token_use != expected_use
            or not isinstance(exp, (int, float))
            or exp <= int(time.time() * 1000)
        ):
            return None
        user = User.objects.select_related("profile").filter(id=sub, is_active=True).first()
        if not user:
            return None
        if get_user_role(user) != role:
            return None
        return user
    except Exception:
        return None


def verify_refresh_token(token: str):
    return verify_auth_token(token, expected_use="refresh")


def is_https_request(request) -> bool:
    forwarded = str(request.META.get("HTTP_X_FORWARDED_PROTO", "")).split(",")[0].strip().lower()
    if forwarded == "https":
        return True
    return bool(request.is_secure())


def set_auth_cookies(request, response, access_token: str, refresh_token: str) -> None:
    https_req = is_https_request(request)
    samesite = "None" if https_req else "Lax"
    response.set_cookie(
        ACCESS_COOKIE_NAME,
        access_token,
        max_age=ACCESS_TOKEN_TTL_SECONDS,
        path="/",
        secure=https_req,
        httponly=True,
        samesite=samesite,
    )
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        refresh_token,
        max_age=REFRESH_TOKEN_TTL_SECONDS,
        path="/",
        secure=https_req,
        httponly=True,
        samesite=samesite,
    )


def clear_auth_cookies(request, response) -> None:
    https_req = is_https_request(request)
    samesite = "None" if https_req else "Lax"
    response.delete_cookie(ACCESS_COOKIE_NAME, path="/", samesite=samesite)
    response.delete_cookie(REFRESH_COOKIE_NAME, path="/", samesite=samesite)


def verify_cookie_csrf(request) -> bool:
    if str(request.META.get("HTTP_X_REQUESTED_WITH", "")).strip():
        return True

    expected_host = (
        str(request.META.get("HTTP_X_FORWARDED_HOST") or request.META.get("HTTP_HOST") or "")
        .split(",")[0]
        .strip()
        .lower()
    )
    origin_or_referer = str(
        request.META.get("HTTP_ORIGIN") or request.META.get("HTTP_REFERER") or ""
    ).strip()
    if not origin_or_referer or not expected_host:
        return False

    try:
        parsed = urlparse(origin_or_referer)
        return parsed.netloc.lower() == expected_host
    except Exception:
        return False


def get_auth_status_payload() -> dict[str, Any]:
    env_active = bool(get_env_operator_passcode())
    has_operator = (
        UserProfile.objects.filter(role=UserProfile.Role.OPERATOR).exists()
        or User.objects.filter(is_superuser=True).exists()
    )
    return {
        "operatorConfigured": env_active or has_operator,
        "operatorEnvActive": env_active,
        "needsOperatorBootstrap": (not env_active) and (not has_operator),
        "defaultOperatorUsername": get_env_operator_username(),
    }


def get_billing_plan_by_id(plan_id: str) -> dict[str, Any] | None:
    for plan in BILLING_PLANS:
        if plan["id"] == plan_id:
            return plan
    return None


def serialize_payment(payment: PaymentRecord) -> dict[str, Any]:
    profile = ensure_user_profile(payment.user)
    return {
        "id": str(payment.id),
        "userId": str(payment.user_id),
        "userName": profile.full_name or payment.user.username,
        "planId": payment.plan_id,
        "planTitleFa": payment.plan_title_fa,
        "amountToman": payment.amount_toman,
        "creditsGranted": payment.credits_granted,
        "paymentMethod": payment.payment_method,
        "referenceCode": payment.reference_code,
        "createdAt": payment.created_at.isoformat(),
    }


@transaction.atomic
def apply_plan_purchase(
    *,
    user,
    plan_id: str,
    payment_method: str,
    title_suffix: str = "",
) -> tuple[UserProfile, PaymentRecord]:
    plan = get_billing_plan_by_id(plan_id)
    if not plan:
        raise ValueError("طرح انتخاب‌شده معتبر نیست.")

    profile = ensure_user_profile(user)
    profile = UserProfile.objects.select_for_update().get(pk=profile.pk)

    now = timezone.now()
    if plan["unlimited"] and plan["durationDays"]:
        base_time = profile.unlimited_until if has_active_unlimited(profile) else now
        profile.unlimited_until = base_time + timedelta(days=int(plan["durationDays"]))
    else:
        profile.analysis_credits += int(plan["creditsAdded"])

    profile.active_plan = plan["id"]
    profile.save(update_fields=["active_plan", "analysis_credits", "unlimited_until", "updated_at"])

    prefix = "CL" if payment_method == PaymentRecord.PaymentMethod.CLINIC_COUNTER else "LP"
    payment = PaymentRecord.objects.create(
        user=user,
        plan_id=plan["id"],
        plan_title_fa=f"{plan['titleFa']}{title_suffix}",
        amount_toman=int(plan["priceToman"]),
        credits_granted=int(plan["creditsAdded"]),
        payment_method=payment_method,
        reference_code=f"{prefix}-{secrets.token_hex(4).upper()}",
    )
    return profile, payment


@transaction.atomic
def consume_analysis_entitlement(user) -> tuple[bool, str, int, str]:
    profile = ensure_user_profile(user)
    role = get_user_role(user)
    if role == UserProfile.Role.OPERATOR:
        return True, "operator_exempt", 0, ""

    locked = UserProfile.objects.select_for_update().get(pk=profile.pk)
    if has_active_unlimited(locked):
        return True, "monthly_unlimited", 0, ""

    if locked.analysis_credits >= 1:
        mode = "pack_5" if locked.active_plan == UserProfile.PlanId.PACK_5 else "pay_per_test"
        locked.analysis_credits -= 1
        locked.save(update_fields=["analysis_credits", "updated_at"])
        return True, mode, 0, ""

    return (
        False,
        "",
        0,
        "برای ثبت و تحلیل آزمایش جدید، ابتدا باید یکی از طرح‌های تحلیل یا هزینه تک‌آزمایش را پرداخت کنید.",
    )


class BearerTokenAuthentication(authentication.BaseAuthentication):
    keyword = "Bearer"

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).decode("utf-8", errors="ignore")
        token = None
        used_cookie = False

        if header:
            parts = header.split()
            if len(parts) == 2 and parts[0].lower() == self.keyword.lower():
                token = parts[1]

        if not token:
            cookie_token = request.COOKIES.get(ACCESS_COOKIE_NAME)
            if cookie_token:
                token = cookie_token
                used_cookie = True

        if not token:
            return None

        if (
            used_cookie
            and request.method in ("POST", "PUT", "PATCH", "DELETE")
            and not verify_cookie_csrf(request)
        ):
            raise exceptions.PermissionDenied("درخواست نامعتبر است.")

        user = verify_auth_token(token, expected_use="access")
        if not user:
            raise exceptions.AuthenticationFailed(
                "نشست کاربری شما منقضی یا نامعتبر است. لطفاً دوباره وارد شوید."
            )
        return (user, token)

    def authenticate_header(self, request):
        return self.keyword


class IsClinicOperator(permissions.BasePermission):
    message = "این بخش فقط برای اپراتور / منشی کلینیک در دسترس است."

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and get_user_role(request.user) == UserProfile.Role.OPERATOR
        )
