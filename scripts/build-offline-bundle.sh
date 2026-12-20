#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# LabPoc — Offline Clinic Bundle Builder (Run on INTERNET-CONNECTED machine)
# ==============================================================================
# Builds all Docker images, exports them to a single compressed archive, packs
# the Granite Docling V2 (500M) Hugging Face model weights from HF cache, and
# assembles a standalone offline deployment bundle (.zip / .tar.gz) you can copy
# to an air-gapped clinic machine via USB drive.
#
# Usage:
#   ./scripts/build-offline-bundle.sh
#   ./scripts/build-offline-bundle.sh --include-model
#   ./scripts/build-offline-bundle.sh --hf-cache-dir ~/.cache/huggingface
#   ./scripts/build-offline-bundle.sh --platform linux/amd64
# ==============================================================================

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
OUT_ROOT="$ROOT_DIR/dist-offline"
BUNDLE_NAME="labpoc-offline"
BUNDLE_DIR="$OUT_ROOT/$BUNDLE_NAME"

REPO_ID="${GRANITE_DOCLING_REPO_ID:-ibm-granite/granite-docling-258M}"
INCLUDE_MODEL=0
SKIP_MODEL=0
HF_CACHE_DIR=""
TARGET_PLATFORM=""
LICENSE_DIR="$ROOT_DIR/license"
TORCH_VARIANT="${TORCH_VARIANT:-auto}"
TEMP_ENV_CREATED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --include-model)
      INCLUDE_MODEL=1
      shift
      ;;
    --skip-model)
      SKIP_MODEL=1
      shift
      ;;
    --hf-cache-dir)
      HF_CACHE_DIR="$2"
      shift 2
      ;;
    --repo-id)
      REPO_ID="$2"
      shift 2
      ;;
    --platform)
      TARGET_PLATFORM="$2"
      shift 2
      ;;
    --license-dir)
      LICENSE_DIR="$2"
      shift 2
      ;;
    --torch)
      TORCH_VARIANT="$2"
      shift 2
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

command -v docker >/dev/null 2>&1 || { echo "Error: docker is not installed." >&2; exit 1; }
command -v tar >/dev/null 2>&1 || { echo "Error: tar is not installed." >&2; exit 1; }
command -v gzip >/dev/null 2>&1 || { echo "Error: gzip is not installed." >&2; exit 1; }

if [[ ! -f "$LICENSE_DIR/license.json" || ! -f "$LICENSE_DIR/license.sig" ]]; then
  echo "Error: Missing license files in $LICENSE_DIR (expected license.json and license.sig)." >&2
  echo "Generate them on your machine with tools/generate_license.py --issue and copy them into license/." >&2
  exit 1
fi

if [[ -n "$TARGET_PLATFORM" ]]; then
  export DOCKER_DEFAULT_PLATFORM="$TARGET_PLATFORM"
  echo "==> Building for target platform: $TARGET_PLATFORM"
fi

# docker compose parses env_file: .env even during build
cleanup() {
  if [[ "$TEMP_ENV_CREATED" -eq 1 && -f "$BACKEND_DIR/.env" ]]; then
    rm -f "$BACKEND_DIR/.env"
  fi
}
trap cleanup EXIT

ENV_TEMPLATE="$BACKEND_DIR/.env.clinic.example"
if [[ ! -f "$ENV_TEMPLATE" ]]; then
  if [[ -f "$BACKEND_DIR/.env.example" ]]; then
    echo "Warning: backend/.env.clinic.example not found; falling back to backend/.env.example." >&2
    ENV_TEMPLATE="$BACKEND_DIR/.env.example"
  else
    echo "Error: Neither backend/.env.clinic.example nor backend/.env.example was found." >&2
    exit 1
  fi
fi

if [[ ! -f "$BACKEND_DIR/.env" ]]; then
  echo "==> backend/.env not found; creating temporary copy from $(basename "$ENV_TEMPLATE") for build parsing"
  cp "$ENV_TEMPLATE" "$BACKEND_DIR/.env"
  TEMP_ENV_CREATED=1
fi

detect_usable_gpu() {
  # Returns 0 (true) and prints GPU name if this machine has an NVIDIA GPU
  # AND Docker is configured with an NVIDIA runtime/container toolkit.
  GPU_DETECTED_NAME=""
  if ! command -v nvidia-smi >/dev/null 2>&1; then
    return 1
  fi
  local smi_out
  if ! smi_out="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -n1 | tr -d '\r')"; then
    return 1
  fi
  if [[ -z "$smi_out" ]]; then
    return 1
  fi
  local docker_runtimes
  docker_runtimes="$(docker info --format '{{json .Runtimes}} {{.DefaultRuntime}}' 2>/dev/null || true)"
  if [[ "$docker_runtimes" == *"nvidia"* ]] || command -v nvidia-container-runtime >/dev/null 2>&1 || command -v nvidia-ctk >/dev/null 2>&1; then
    GPU_DETECTED_NAME="$smi_out"
    return 0
  fi
  return 1
}

# Validate / select PyTorch wheel variant for OCR sub-step
case "$TORCH_VARIANT" in
  auto|cpu|cuda|cu118|cu121|cu124|cu126|cu128) ;;
  *)
    echo "Error: Invalid --torch value '$TORCH_VARIANT'. Use auto, cpu, cuda, cu118, cu121, cu124, cu126, or cu128." >&2
    exit 1
    ;;
esac

echo "==> Preparing bundle directory: $BUNDLE_DIR"
rm -rf "$BUNDLE_DIR"
mkdir -p "$BUNDLE_DIR/images" "$BUNDLE_DIR/models" "$BUNDLE_DIR/nginx"

echo "==> Step 1/5: Building custom Docker images (backend, ocr-service, web)..."
echo "    -> OCR sub-step: checking GPU support for PyTorch wheel selection..."
if [[ "$TORCH_VARIANT" == "auto" ]]; then
  if detect_usable_gpu; then
    echo "       Usable NVIDIA GPU detected: $GPU_DETECTED_NAME"
    if [[ -t 0 ]]; then
      echo "       Choose PyTorch build for Granite Docling V2 OCR:"
      echo "         1) CPU  (~200 MB, lightweight, works on any clinic PC) [default]"
      echo "         2) GPU  (CUDA 12.4, ~2.5 GB, faster on NVIDIA GPU)"
      read -r -p "       Selection [1/2]: " torch_choice || true
      case "${torch_choice:-1}" in
        2|gpu|GPU|cuda|CUDA) TORCH_VARIANT="cuda" ;;
        *)                   TORCH_VARIANT="cpu" ;;
      esac
    else
      echo "       Non-interactive shell detected; defaulting to lightweight CPU PyTorch."
      TORCH_VARIANT="cpu"
    fi
  else
    # No usable GPU on this machine — hide the GPU option entirely and use CPU.
    echo "       No CUDA-capable GPU/runtime detected -> using CPU-only PyTorch (~200 MB)."
    TORCH_VARIANT="cpu"
  fi
else
  echo "       Using explicitly requested PyTorch variant: $TORCH_VARIANT"
fi

export TORCH_VARIANT
echo "    -> Selected TORCH_VARIANT=$TORCH_VARIANT"
docker compose -f "$BACKEND_DIR/docker-compose.yml" build

echo "==> Step 2/5: Pulling base infrastructure images (postgres, redis, minio)..."
docker pull postgres:16-alpine
docker pull redis:7-alpine
docker pull minio/minio:latest
docker pull minio/mc:latest

IMAGES=(
  "postgres:16-alpine"
  "redis:7-alpine"
  "minio/minio:latest"
  "minio/mc:latest"
  "labpoc-backend:latest"
  "labpoc-ocr-service:latest"
  "labpoc-web:latest"
)

echo "==> Step 3/5: Exporting Docker images to images/labpoc-images.tar.gz..."
docker save "${IMAGES[@]}" | gzip -1 > "$BUNDLE_DIR/images/labpoc-images.tar.gz"
echo "    Saved: $(du -h "$BUNDLE_DIR/images/labpoc-images.tar.gz" | awk '{print $1}')"

BUNDLE_MODEL=0
if [[ ( "$INCLUDE_MODEL" -eq 1 || -n "$HF_CACHE_DIR" ) && "$SKIP_MODEL" -eq 0 ]]; then
  BUNDLE_MODEL=1
fi

if [[ "$BUNDLE_MODEL" -eq 0 ]]; then
  echo "==> Step 4/5: Skipping OCR model weights (will be downloaded in Setup Wizard Step 3)."
  echo "    Tip: pass --include-model or --hf-cache-dir to pre-bundle weights for air-gapped machines."
else
  echo "==> Step 4/5: Packaging Granite Docling V2 weights ($REPO_ID) into models/hf_cache.tar.gz..."
  if [[ -n "$HF_CACHE_DIR" ]]; then
    if [[ ! -d "$HF_CACHE_DIR" ]]; then
      echo "Error: --hf-cache-dir '$HF_CACHE_DIR' does not exist." >&2
      exit 1
    fi
    echo "    Packing from host directory: $HF_CACHE_DIR"
    tar -C "$HF_CACHE_DIR" -czf "$BUNDLE_DIR/models/hf_cache.tar.gz" .
  else
    EXISTING_VOL=""
    for vol_candidate in "labpoc_hf_cache" "backend_hf_cache"; do
      if docker volume inspect "$vol_candidate" >/dev/null 2>&1; then
        EXISTING_VOL="$vol_candidate"
        break
      fi
    done

    CACHE_VOL="${EXISTING_VOL:-labpoc_hf_cache}"
    if [[ -z "$EXISTING_VOL" ]]; then
      echo "    Creating temporary Docker volume '$CACHE_VOL' and downloading weights..."
      docker volume create "$CACHE_VOL" >/dev/null
    else
      echo "    Checking existing Docker volume '$CACHE_VOL' for cached weights..."
    fi

    docker run --rm \
      -v "$CACHE_VOL:/app/.cache/huggingface" \
      -e "HF_HOME=/app/.cache/huggingface" \
      -e "REPO_ID=$REPO_ID" \
      labpoc-ocr-service:latest \
      python -c '
import os
from pathlib import Path
from huggingface_hub import snapshot_download

repo_id = os.environ["REPO_ID"]
cache_dir = Path(os.environ["HF_HOME"]) / "hub"
cache_dir.mkdir(parents=True, exist_ok=True)
safe_repo = repo_id.replace("/", "--")
model_dir = cache_dir / f"models--{safe_repo}"

has_weights = False
if (model_dir / "blobs").exists():
    for p in (model_dir / "blobs").iterdir():
        if p.is_file() and not p.name.endswith(".incomplete") and p.stat().st_size >= 50 * 1024 * 1024:
            has_weights = True
            break

if has_weights:
    print(f"[bundle] Found cached weights for {repo_id} in {model_dir}")
else:
    print(f"[bundle] Downloading {repo_id} into {cache_dir}...")
    snapshot_download(
        repo_id=repo_id,
        cache_dir=str(cache_dir),
        ignore_patterns=["*.onnx", "*.onnx_data", "*.ot", "*.h5", "*.msgpack"],
    )
    print(f"[bundle] Download complete for {repo_id}.")
'

    echo "    Archiving volume '$CACHE_VOL' into models/hf_cache.tar.gz..."
    docker run --rm \
      -v "$CACHE_VOL:/hf_src:ro" \
      -v "$BUNDLE_DIR/models:/out" \
      labpoc-ocr-service:latest \
      tar -C /hf_src -czf /out/hf_cache.tar.gz .
  fi
  echo "    Saved: $(du -h "$BUNDLE_DIR/models/hf_cache.tar.gz" | awk '{print $1}')"
fi

echo "==> Step 5/5: Copying compose files, license, env template, installers, and README..."
cp "$BACKEND_DIR/docker-compose.yml" "$BUNDLE_DIR/docker-compose.yml"
cp "$BACKEND_DIR/docker-compose.offline.yml" "$BUNDLE_DIR/docker-compose.offline.yml"
cp "$BACKEND_DIR/nginx/nginx.conf" "$BUNDLE_DIR/nginx/nginx.conf"
cp "$ENV_TEMPLATE" "$BUNDLE_DIR/.env.clinic.example"
cp "$ROOT_DIR/scripts/install-offline.sh" "$BUNDLE_DIR/install-offline.sh"
cp "$ROOT_DIR/scripts/install-offline.ps1" "$BUNDLE_DIR/install-offline.ps1"
if [[ -f "$ROOT_DIR/DEPLOYMENT_OFFLINE.md" ]]; then
  cp "$ROOT_DIR/DEPLOYMENT_OFFLINE.md" "$BUNDLE_DIR/DEPLOYMENT_OFFLINE.md"
fi
chmod +x "$BUNDLE_DIR/install-offline.sh"

# SECURITY: Copy ONLY the signed public license artifacts (license.json + license.sig).
# NEVER include tools/generate_license.py or any Ed25519 private key file (*.pem) in
# the offline bundle — doing so would let anyone mint arbitrary valid licenses.
mkdir -p "$BUNDLE_DIR/license"
cp "$LICENSE_DIR/license.json" "$BUNDLE_DIR/license/license.json"
cp "$LICENSE_DIR/license.sig" "$BUNDLE_DIR/license/license.sig"

# Create single archive (use store mode -0 because .tar.gz payloads inside are already compressed)
if command -v zip >/dev/null 2>&1; then
  ZIP_PATH="$OUT_ROOT/${BUNDLE_NAME}-bundle.zip"
  echo "==> Creating $ZIP_PATH (fast store mode, ZIP64 compatible)..."
  rm -f "$ZIP_PATH"
  (cd "$OUT_ROOT" && zip -0 -r "$ZIP_PATH" "$BUNDLE_NAME")
  echo "DONE! Bundle ready: $ZIP_PATH ($(du -h "$ZIP_PATH" | awk '{print $1}'))"
else
  TAR_PATH="$OUT_ROOT/${BUNDLE_NAME}-bundle.tar"
  echo "==> 'zip' not found; creating $TAR_PATH instead..."
  rm -f "$TAR_PATH"
  tar -C "$OUT_ROOT" -cf "$TAR_PATH" "$BUNDLE_NAME"
  echo "DONE! Bundle ready: $TAR_PATH ($(du -h "$TAR_PATH" | awk '{print $1}'))"
fi
