FROM python:3.11-slim

WORKDIR /app

ENV USE_HUB_KERNELS=0 \
    HF_HOME=/app/.cache/huggingface \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# PyTorch wheel variant sub-step:
#   cpu   -> lightweight CPU-only wheels (~200 MB, DEFAULT)
#   cuda  -> NVIDIA CUDA 12.4 wheels (~2.5 GB)
#   cu121 / cu124 / cu126 / cu128 -> explicit CUDA wheel index
ARG TORCH_VARIANT=cpu
ENV TORCH_VARIANT=${TORCH_VARIANT}

COPY requirements.txt .

# Install the chosen torch/torchvision variant FIRST, then lock their exact
# versions via a constraints file so installing docling[vlm] never replaces
# the lightweight CPU wheel with PyPI's 2.5 GB CUDA wheel.
RUN set -eu; \
    case "${TORCH_VARIANT}" in \
      cpu)   TORCH_INDEX="https://download.pytorch.org/whl/cpu" ;; \
      cuda)  TORCH_INDEX="https://download.pytorch.org/whl/cu124" ;; \
      cu118|cu121|cu124|cu126|cu128) TORCH_INDEX="https://download.pytorch.org/whl/${TORCH_VARIANT}" ;; \
      *)     echo "Unsupported TORCH_VARIANT: ${TORCH_VARIANT} (use cpu, cuda, cu121, cu124, cu126, or cu128)" >&2; exit 1 ;; \
    esac; \
    echo "==> Installing PyTorch variant: ${TORCH_VARIANT} from ${TORCH_INDEX}"; \
    pip install --no-cache-dir --index-url "${TORCH_INDEX}" "torch>=2.5.0" "torchvision>=0.20.0"; \
    python -c "import torch, torchvision; open('/tmp/torch-constraints.txt','w').write(f'torch=={torch.__version__}\ntorchvision=={torchvision.__version__}\n')" && \
    pip install --no-cache-dir --extra-index-url "${TORCH_INDEX}" -c /tmp/torch-constraints.txt -r requirements.txt && \
    rm -f /tmp/torch-constraints.txt

COPY app.py .

EXPOSE 8866

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8866"]
