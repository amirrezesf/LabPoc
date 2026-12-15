import io
import ipaddress
import os
import urllib.error
import urllib.request
from urllib.parse import urlparse


def should_bypass_proxy(url: str) -> bool:
    if os.getenv("LLM_DISABLE_PROXY", "").strip().lower() in ("1", "true", "yes"):
        return True
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").strip().lower()
    except Exception:
        return False
    if not host:
        return False
    if (
        host in ("localhost", "host.docker.internal", "ocr-service", "minio")
        or host.endswith(".local")
    ):
        return True
    if "." not in host and ":" not in host:
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_unspecified
    except ValueError:
        return False


def open_url(req: urllib.request.Request, timeout: int):
    url = getattr(req, "full_url", "") or ""
    if should_bypass_proxy(url):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        return opener.open(req, timeout=timeout)
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as err:
        if err.code == 403:
            raw_bytes = b""
            try:
                raw_bytes = err.read()
            except Exception:
                pass
            if "proxy" in raw_bytes.decode("utf-8", errors="replace").lower():
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                return opener.open(req, timeout=timeout)
            raise urllib.error.HTTPError(
                err.url, err.code, err.reason, err.headers, io.BytesIO(raw_bytes)
            ) from err
        raise
