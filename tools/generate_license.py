#!/usr/bin/env python3
"""Developer-only CLI to generate Ed25519 keys and issue signed LabPoc licenses.

NEVER copy this script or any private key file into an offline bundle, Docker
image, or client machine.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
)

DEFAULT_PRIVATE_KEY_PATH = Path("./license-keys/ed25519_private.pem")
DEFAULT_PUBLIC_KEY_PATH = Path("./license-keys/ed25519_public.pem")
DEFAULT_OUT_DIR = Path("./license-out")


def _cmd_keygen(args: argparse.Namespace) -> int:
    priv_path = Path(args.private_key)
    pub_path = Path(args.public_key)

    if priv_path.exists() and not args.force:
        print(
            f"Error: Private key already exists at {priv_path}. "
            "Pass --force to overwrite (existing licenses will stop verifying!).",
            file=sys.stderr,
        )
        return 1

    priv_path.parent.mkdir(parents=True, exist_ok=True)
    pub_path.parent.mkdir(parents=True, exist_ok=True)

    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()

    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pub_pem = public_key.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    priv_path.write_bytes(priv_pem)
    try:
        os.chmod(priv_path, 0o600)
    except OSError:
        pass
    pub_path.write_bytes(pub_pem)

    print(f"Saved PRIVATE key (KEEP SECRET, NEVER SHARE): {priv_path.resolve()}")
    print(f"Saved PUBLIC key:                             {pub_path.resolve()}")
    print("\nPaste this PUBLIC key into backend/licensing/license_check.py (PUBLIC_KEY_PEM):\n")
    print(pub_pem.decode("utf-8").strip())
    return 0


def _cmd_issue(args: argparse.Namespace) -> int:
    priv_path = Path(args.private_key)
    out_dir = Path(args.out_dir)

    if not priv_path.is_file():
        print(
            f"Error: Private key not found at {priv_path}. Run --keygen first.",
            file=sys.stderr,
        )
        return 1

    licensee = str(args.licensee or "").strip()
    if not licensee:
        print("Error: --licensee must be non-empty.", file=sys.stderr)
        return 1
    if args.hard_cap_days < 1:
        print("Error: --hard-cap-days must be >= 1.", file=sys.stderr)
        return 1
    if args.trial_days < 0:
        print("Error: --trial-days must be >= 0.", file=sys.stderr)
        return 1

    key = serialization.load_pem_private_key(priv_path.read_bytes(), password=None)
    if not isinstance(key, Ed25519PrivateKey):
        print("Error: Specified private key is not an Ed25519 key.", file=sys.stderr)
        return 1

    now_utc = datetime.now(timezone.utc)
    install_id = f"lp-{secrets.token_hex(12)}"
    issued = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    hard_cap_expires = (now_utc + timedelta(days=args.hard_cap_days)).strftime("%Y-%m-%d")

    payload = {
        "licensee": licensee,
        "install_id": install_id,
        "issued": issued,
        "hard_cap_expires": hard_cap_expires,
        "trial_days": int(args.trial_days),
        "scope": args.scope,
    }

    license_bytes = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    signature_b64 = base64.b64encode(key.sign(license_bytes)).decode("ascii") + "\n"

    out_dir.mkdir(parents=True, exist_ok=True)
    lic_file = out_dir / "license.json"
    sig_file = out_dir / "license.sig"
    lic_file.write_bytes(license_bytes)
    sig_file.write_text(signature_b64, encoding="utf-8")

    print(f"Wrote signed license files to: {out_dir.resolve()}")
    print(f"  - {lic_file}")
    print(f"  - {sig_file}")
    print(f"\nInstall ID:       {install_id}")
    print(f"Licensee:         {licensee}")
    print(f"Scope:            {args.scope}")
    print(f"Hard-cap expiry:  {hard_cap_expires}")
    print(f"First-run trial:  {args.trial_days} day(s)")
    print(
        "\nCopy license.json and license.sig into ./license/ before running "
        "scripts/build-offline-bundle.sh.\n"
    )
    print("Paste this snippet into your GitHub-hosted licenses.json override file:\n")
    snippet = {
        install_id: {
            "expires": hard_cap_expires,
            "revoked": False,
        }
    }
    print(json.dumps(snippet, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="LabPoc Ed25519 offline license generator (developer-only).",
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--keygen",
        action="store_true",
        help="Generate an Ed25519 keypair and print the public key PEM.",
    )
    mode.add_argument(
        "--issue",
        action="store_true",
        help="Issue a signed license.json + license.sig pair.",
    )

    # Keygen options
    parser.add_argument(
        "--private-key",
        default=str(DEFAULT_PRIVATE_KEY_PATH),
        help=f"Path to Ed25519 private key PEM (default: {DEFAULT_PRIVATE_KEY_PATH}).",
    )
    parser.add_argument(
        "--public-key",
        default=str(DEFAULT_PUBLIC_KEY_PATH),
        help=f"Path to write Ed25519 public key PEM on --keygen (default: {DEFAULT_PUBLIC_KEY_PATH}).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Overwrite existing keypair when running --keygen.",
    )

    # Issue options
    parser.add_argument("--licensee", help="Customer or clinic name.")
    parser.add_argument(
        "--hard-cap-days",
        type=int,
        help="Days from today until the absolute hard-cap expiry date.",
    )
    parser.add_argument(
        "--trial-days",
        type=int,
        help="Days counted from the first valid run on the target machine.",
    )
    parser.add_argument(
        "--scope",
        choices=("demo", "clinic"),
        default="demo",
        help="License scope label (default: demo).",
    )
    parser.add_argument(
        "--out-dir",
        default=str(DEFAULT_OUT_DIR),
        help=f"Directory to write license.json and license.sig (default: {DEFAULT_OUT_DIR}).",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.keygen:
        return _cmd_keygen(args)
    if args.issue:
        missing = [
            flag
            for flag, val in (
                ("--licensee", args.licensee),
                ("--hard-cap-days", args.hard_cap_days),
                ("--trial-days", args.trial_days),
            )
            if val is None
        ]
        if missing:
            parser.error(f"--issue requires {', '.join(missing)}")
        return _cmd_issue(args)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
