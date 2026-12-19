#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# LabPoc — Offline Clinic Installer (Linux / macOS)
# ==============================================================================
# Installs the standalone LabPoc Docker stack on an air-gapped clinic machine
# with ZERO internet access required.
#
# Usage:
#   chmod +x install-offline.sh
#   ./install-offline.sh
#   ./install-offline.sh --overwrite-model
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_NAME="labpoc"
OVERWRITE_MODEL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --overwrite-model)
      OVERWRITE_MODEL=1
      shift
      ;;
    -h|--help)
      grep '^#' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

command -v docker >/dev/null 2>&1 || { echo "Error: Docker is not installed on this machine." >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "Error: Docker daemon is not running (or current user lacks permission)." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Error: 'docker compose' v2 plugin is not available." >&2; exit 1; }

IMAGES_ARCHIVE="$SCRIPT_DIR/images/labpoc-images.tar.gz"
MODEL_ARCHIVE="$SCRIPT_DIR/models/hf_cache.tar.gz"
LICENSE_JSON="$SCRIPT_DIR/license/license.json"
LICENSE_SIG="$SCRIPT_DIR/license/license.sig"

if [[ ! -f "$LICENSE_JSON" || ! -f "$LICENSE_SIG" ]]; then
  echo "No license found — contact Amir" >&2
  exit 1
fi

if [[ ! -f "$IMAGES_ARCHIVE" ]]; then
  echo "Error: Missing images archive at $IMAGES_ARCHIVE" >&2
  exit 1
fi

echo "==> Step 1/4: Loading Docker images from archive (this may take 1-3 minutes)..."
docker load -i "$IMAGES_ARCHIVE"

echo "==> Step 2/4: Restoring Granite Docling V2 OCR model volume (${PROJECT_NAME}_hf_cache)..."
docker volume create "${PROJECT_NAME}_hf_cache" >/dev/null

if [[ -f "$MODEL_ARCHIVE" ]]; then
  SHOULD_RESTORE=1
  if [[ "$OVERWRITE_MODEL" -eq 0 ]]; then
    HAS_FILES="$(docker run --rm -v "${PROJECT_NAME}_hf_cache:/hf:ro" labpoc-ocr-service:latest \
      sh -c 'ls -A /hf/hub 2>/dev/null | head -n1 || true')"
    if [[ -n "$HAS_FILES" ]]; then
      echo "    Existing weights found in ${PROJECT_NAME}_hf_cache — keeping them (use --overwrite-model to replace)."
      SHOULD_RESTORE=0
    fi
  fi

  if [[ "$SHOULD_RESTORE" -eq 1 ]]; then
    docker run --rm \
      -v "${PROJECT_NAME}_hf_cache:/hf_dst" \
      -v "$SCRIPT_DIR/models:/src:ro" \
      labpoc-ocr-service:latest \
      tar -C /hf_dst -xzf /src/hf_cache.tar.gz
    echo "    OCR model weights restored cleanly into ${PROJECT_NAME}_hf_cache."
  fi
else
  echo "    Notice: No models/hf_cache.tar.gz found in bundle. Skipping OCR weight restore."
fi

echo "==> Step 3/4: Preparing .env configuration..."
if [[ ! -f "$SCRIPT_DIR/.env" ]]; then
  cp "$SCRIPT_DIR/.env.clinic.example" "$SCRIPT_DIR/.env"
  RANDOM_SECRET=""
  if command -v openssl >/dev/null 2>&1; then
    RANDOM_SECRET="$(openssl rand -hex 32)"
  else
    RANDOM_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  fi
  if [[ "$(uname -s)" == "Darwin" ]]; then
    sed -i '' "s/DJANGO_SECRET_KEY=CHANGE_ME_AUTO_GENERATED/DJANGO_SECRET_KEY=${RANDOM_SECRET}/" "$SCRIPT_DIR/.env"
  else
    sed -i "s/DJANGO_SECRET_KEY=CHANGE_ME_AUTO_GENERATED/DJANGO_SECRET_KEY=${RANDOM_SECRET}/" "$SCRIPT_DIR/.env"
  fi
  echo "    Created $SCRIPT_DIR/.env with a fresh random DJANGO_SECRET_KEY."
else
  echo "    Existing $SCRIPT_DIR/.env detected — leaving your settings untouched."
fi

if grep -q "CHANGE_ME_" "$SCRIPT_DIR/.env"; then
  echo ""
  echo "    [REMINDER] $SCRIPT_DIR/.env still contains CHANGE_ME_ passwords."
  echo "               Edit .env (DB/MinIO passwords and LLM_BASE_URL/LLM_MODEL) before production use."
  echo ""
fi

echo "==> Step 4/4: Starting LabPoc stack (offline mode — no pulls, no builds)..."
docker compose -p "$PROJECT_NAME" \
  -f "$SCRIPT_DIR/docker-compose.yml" \
  -f "$SCRIPT_DIR/docker-compose.offline.yml" \
  up -d --no-build

HTTP_PORT="$(grep -E '^HTTP_PORT=' "$SCRIPT_DIR/.env" | tail -n1 | cut -d= -f2 || true)"
HTTP_PORT="${HTTP_PORT:-80}"

echo ""
echo "=================================================================="
echo "  LabPoc is running!"
if [[ "$HTTP_PORT" == "80" ]]; then
  echo "  Open in browser:  http://localhost"
else
  echo "  Open in browser:  http://localhost:${HTTP_PORT}"
fi
echo "  OCR service:      http://localhost:8866/health"
echo "  Logs command:     docker compose -p ${PROJECT_NAME} -f docker-compose.yml -f docker-compose.offline.yml logs -f"
echo "=================================================================="
