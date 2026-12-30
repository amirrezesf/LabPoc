from __future__ import annotations

import base64
import json
import logging
import math
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from django.conf import settings
from django.db import DatabaseError, OperationalError, ProgrammingError

logger = logging.getLogger("labpoc.licensing")

# ---------------------------------------------------------------------------
# Public Key & Optional Remote Override Configuration
# ---------------------------------------------------------------------------
# Paste the Ed25519 public key PEM printed by:
#   python tools/generate_license.py --keygen
# Keep ONLY the PUBLIC key here. NEVER commit or ship the private key.
PUBLIC_KEY_PEM = """-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEArL1y8uIaSpXwWk/331liRySwGCAZFg6HcGP55VjBeOY=
-----END PUBLIC KEY-----"""

# Optional raw JSON URL (e.g. https://raw.githubusercontent.com/<user>/<repo>/main/licenses.json).
# Left blank by default. Overridden by env var LABPOC_LICENSE_REMOTE_URL if set.
DEFAULT_REMOTE_URL = "https://gist.github.com/amirrezesf/135c88971849fc779ab509839c505efe"

REMOTE_CACHE_TTL_SECONDS = 6 * 3600  # 6 hours
LOCAL_CHECK_CACHE_TTL_SECONDS = 5 * 60  # 5 minutes
REMOTE_TIMEOUT_SECONDS = 4

REQUIRED_LICENSE_FIELDS = (
    "licensee",
    "install_id",
    "issued",
    "hard_cap_expires",
    "trial_days",
    "scope",
)

_CACHE_LOCK = threading.Lock()
_STATUS_CACHE: dict[str, Any] = {"expires_at": 0.0, "status": None}
_REMOTE_CACHE: dict[str, Any] = {"url": "", "expires_at": 0.0, "data": None}


@dataclass(frozen=True)
class LicenseStatus:
    valid: bool
    reason: str
    licensee: str = ""
    expires: str | None = None
    days_left: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "valid": self.valid,
            "reason": self.reason,
            "licensee": self.licensee,
            "expires": self.expires,
            "days_left": self.days_left,
        }


def _resolve_license_dir() -> Path:
    explicit = os.getenv("LABPOC_LICENSE_DIR", "").strip()
    if explicit:
        return Path(explicit)
    base_dir = Path(getattr(settings, "BASE_DIR", Path(__file__).resolve().parent.parent))
    return base_dir / "license"


def _resolve_remote_url() -> str:
    env_url = os.getenv("LABPOC_LICENSE_REMOTE_URL", "").strip()
    return env_url or DEFAULT_REMOTE_URL.strip()


def _parse_iso_datetime(value: Any, end_of_day_if_date_only: bool = True) -> datetime | None:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    # Date-only string YYYY-MM-DD
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        try:
            dt = datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            if end_of_day_if_date_only:
                dt = dt.replace(hour=23, minute=59, second=59, microsecond=999999)
            return dt
        except ValueError:
            return None
    # ISO datetime (support trailing Z)
    normalized = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _load_public_key() -> Ed25519PublicKey | None:
    pem = PUBLIC_KEY_PEM.strip()
    if not pem or "PASTE_YOUR_ED25519_PUBLIC_KEY_HERE" in pem:
        return None
    try:
        key = serialization.load_pem_public_key(pem.encode("utf-8"))
    except Exception as exc:
        logger.warning("Failed to parse configured Ed25519 public key: %s", exc)
        return None
    if not isinstance(key, Ed25519PublicKey):
        logger.warning("Configured license public key is not an Ed25519 key.")
        return None
    return key


def _decode_signature(raw_sig: bytes) -> bytes | None:
    # Support base64-encoded signature text (preferred) or raw 64-byte Ed25519 signature.
    stripped = raw_sig.strip()
    try:
        decoded = base64.b64decode(stripped, validate=True)
        if len(decoded) == 64:
            return decoded
    except Exception:
        pass
    if len(raw_sig) == 64:
        return raw_sig
    return None


def _get_or_create_first_run(now_utc: datetime) -> datetime | None:
    """Persist and return the single first_run_at row in PostgreSQL.

    Called only AFTER signature verification succeeds. If the DB table is not
    yet migrated (e.g. during initial migrations), gracefully return None so
    only hard_cap_expires applies until the DB is ready.
    """
    try:
        from licensing.models import FirstRun

        obj, created = FirstRun.objects.get_or_create(
            pk=1,
            defaults={"first_run_at": now_utc},
        )
        first_run_at = obj.first_run_at
        if first_run_at.tzinfo is None:
            first_run_at = first_run_at.replace(tzinfo=timezone.utc)
        if created:
            logger.info("Recorded initial license first_run_at=%s", first_run_at.isoformat())
        return first_run_at.astimezone(timezone.utc)
    except (OperationalError, ProgrammingError, DatabaseError) as exc:
        logger.debug("licensing_firstrun table unavailable right now: %s", exc)
        return None
    except Exception as exc:
        logger.warning("Unexpected error reading/writing FirstRun row: %s", exc)
        return None


def _fetch_remote_licenses_map(url: str) -> dict[str, Any] | None:
    """Fetch optional GitHub-hosted licenses.json with a 6-hour in-process cache.

    Never raises and never blocks longer than REMOTE_TIMEOUT_SECONDS.
    """
    if not url:
        return None

    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.netloc:
        return None

    now_mono = time.monotonic()
    with _CACHE_LOCK:
        if (
            _REMOTE_CACHE["url"] == url
            and now_mono < _REMOTE_CACHE["expires_at"]
        ):
            return _REMOTE_CACHE["data"]

    fetched: dict[str, Any] | None = None
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "LabPoc-LicenseCheck/1.0", "Accept": "application/json"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=REMOTE_TIMEOUT_SECONDS) as resp:
            if getattr(resp, "status", 200) == 200:
                raw_body = resp.read(256 * 1024)  # Cap at 256 KB
                payload = json.loads(raw_body.decode("utf-8"))
                if isinstance(payload, dict):
                    fetched = payload
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as exc:
        logger.debug("Remote license override unavailable (%s); falling back to local check.", exc)
        fetched = None
    except Exception as exc:
        logger.debug("Unexpected remote license fetch error (%s); falling back to local check.", exc)
        fetched = None

    with _CACHE_LOCK:
        _REMOTE_CACHE["url"] = url
        _REMOTE_CACHE["expires_at"] = now_mono + REMOTE_CACHE_TTL_SECONDS
        _REMOTE_CACHE["data"] = fetched

    return fetched


def _format_expiry(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.astimezone(timezone.utc).date().isoformat()


def check_license(now_utc: datetime | None = None) -> LicenseStatus:
    """Verify the shipped license.json + license.sig and evaluate expiry rules."""
    current_time = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    lic_dir = _resolve_license_dir()
    lic_path = lic_dir / "license.json"
    sig_path = lic_dir / "license.sig"

    public_key = _load_public_key()
    if public_key is None:
        return LicenseStatus(
            valid=False,
            reason="License public key is not configured on this server build.",
        )

    if not lic_path.is_file() or not sig_path.is_file():
        return LicenseStatus(
            valid=False,
            reason="License files (license.json / license.sig) are missing.",
        )

    try:
        license_bytes = lic_path.read_bytes()
        sig_raw = sig_path.read_bytes()
    except OSError:
        return LicenseStatus(
            valid=False,
            reason="Unable to read license files.",
        )

    signature = _decode_signature(sig_raw)
    if signature is None:
        return LicenseStatus(
            valid=False,
            reason="License signature file is malformed.",
        )

    try:
        public_key.verify(signature, license_bytes)
    except InvalidSignature:
        return LicenseStatus(
            valid=False,
            reason="License signature verification failed.",
        )
    except Exception:
        return LicenseStatus(
            valid=False,
            reason="License signature could not be verified.",
        )

    try:
        data = json.loads(license_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return LicenseStatus(
            valid=False,
            reason="License payload is not valid JSON.",
        )

    if not isinstance(data, dict):
        return LicenseStatus(
            valid=False,
            reason="License payload must be a JSON object.",
        )

    missing = [field for field in REQUIRED_LICENSE_FIELDS if field not in data]
    if missing:
        return LicenseStatus(
            valid=False,
            reason=f"License payload is missing required fields: {', '.join(missing)}.",
        )

    licensee = str(data.get("licensee") or "").strip()
    install_id = str(data.get("install_id") or "").strip()
    hard_cap_dt = _parse_iso_datetime(data.get("hard_cap_expires"), end_of_day_if_date_only=True)
    issued_dt = _parse_iso_datetime(data.get("issued"), end_of_day_if_date_only=False)

    try:
        trial_days = float(data.get("trial_days"))
    except (TypeError, ValueError):
        trial_days = -1.0

    if not licensee or not install_id or issued_dt is None or hard_cap_dt is None or trial_days < 0:
        return LicenseStatus(
            valid=False,
            reason="License fields contain invalid values.",
            licensee=licensee,
        )

    # Signature is valid — record/fetch first_run_at from PostgreSQL.
    first_run_at = _get_or_create_first_run(current_time)

    # Combined cap: effective expiry = min(hard_cap_expires, first_run_at + trial_days)
    effective_expiry = hard_cap_dt
    if first_run_at is not None:
        trial_expiry = first_run_at + timedelta(days=trial_days)
        effective_expiry = min(hard_cap_dt, trial_expiry)

    # Optional remote override (GitHub raw JSON keyed by install_id)
    remote_url = _resolve_remote_url()
    if remote_url:
        remote_map = _fetch_remote_licenses_map(remote_url)
        if isinstance(remote_map, dict):
            override = remote_map.get(install_id)
            if isinstance(override, dict):
                if override.get("revoked") is True:
                    return LicenseStatus(
                        valid=False,
                        reason="This license has been revoked.",
                        licensee=licensee,
                        expires=_format_expiry(effective_expiry),
                        days_left=0,
                    )
                remote_expires_dt = _parse_iso_datetime(
                    override.get("expires"),
                    end_of_day_if_date_only=True,
                )
                if remote_expires_dt is not None:
                    effective_expiry = remote_expires_dt

    remaining_seconds = (effective_expiry - current_time).total_seconds()
    expires_str = _format_expiry(effective_expiry)

    if remaining_seconds <= 0:
        return LicenseStatus(
            valid=False,
            reason=f"License expired on {expires_str}.",
            licensee=licensee,
            expires=expires_str,
            days_left=0,
        )

    days_left = max(1, math.ceil(remaining_seconds / 86400.0))
    return LicenseStatus(
        valid=True,
        reason="ok",
        licensee=licensee,
        expires=expires_str,
        days_left=days_left,
    )


def check_license_cached(force: bool = False) -> LicenseStatus:
    """Return license status cached in-process for ~5 minutes."""
    now_mono = time.monotonic()
    with _CACHE_LOCK:
        cached = _STATUS_CACHE["status"]
        if not force and cached is not None and now_mono < _STATUS_CACHE["expires_at"]:
            return cached

    status = check_license()
    with _CACHE_LOCK:
        _STATUS_CACHE["status"] = status
        _STATUS_CACHE["expires_at"] = time.monotonic() + LOCAL_CHECK_CACHE_TTL_SECONDS
    return status


def clear_license_caches() -> None:
    """Reset in-process caches (useful for tests or manual refresh)."""
    with _CACHE_LOCK:
        _STATUS_CACHE["expires_at"] = 0.0
        _STATUS_CACHE["status"] = None
        _REMOTE_CACHE["url"] = ""
        _REMOTE_CACHE["expires_at"] = 0.0
        _REMOTE_CACHE["data"] = None
