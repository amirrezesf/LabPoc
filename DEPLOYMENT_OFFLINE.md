# LabPoc (لب‌پاک) — Offline Standalone Docker Deployment Guide

This guide explains how to package **LabPoc** into a single standalone offline archive (`.zip` / `.tar`) on an internet-connected computer and install it onto an **air-gapped clinic machine with zero internet access**.

---

## 1. How Your Dev Commands Map to the Standalone Docker Stack

Previously, you ran 4 separate commands for easy debugging:

| Your Dev Command | Standalone Docker Service | Role |
| :--- | :--- | :--- |
| `uvicorn app:app --host 0.0.0.0 --port 8866` | `ocr-service` (`labpoc-ocr-service:latest`) | FastAPI Granite Docling V2 (500M) OCR service on port `8866` |
| `docker compose up -d --build postgres redis minio minio-init` | `postgres`, `redis`, `minio`, `minio-init` | Database, broker/WebSocket layer, S3 report image storage |
| `celery -A labpoc worker -l info --pool=solo` | `celery-worker` + `celery-beat` (`labpoc-backend:latest`) | Background OCR & LLM analysis workers + hourly stale-job cleanup |
| `daphne -b 0.0.0.0 -p 8000 labpoc.asgi:application` | `django-wsgi` (`8000`, Gunicorn) + `daphne-asgi` (`8001`, WebSockets) | Splits HTTP REST API (Gunicorn) and WebSockets (Daphne) cleanly |
| *(Vite dev server / Express)* | `nginx` (`labpoc-web:latest`) | Serves the compiled React SPA at `/` and proxies `/api/`, `/admin/`, `/static/`, and `/ws/` on a **single port** (`80`) |

> **Note on Celery:** In Docker production, `celery-worker` runs with `--concurrency=4` (instead of `--pool=solo`, which is a Windows/debugging single-process flag). If the clinic machine has limited RAM, you can lower it to `--concurrency=2`.

---

## 2. Volumes & `.env` — What Is Persisted?

### Named Docker Volumes (in `backend/docker-compose.yml`)

| Volume Name (with `-p labpoc`) | Container Mount Path | What It Stores |
| :--- | :--- | :--- |
| `labpoc_postgres_data` | `/var/lib/postgresql/data` | All users, analysis jobs, OCR text, LLM results, settings & prompts |
| `labpoc_redis_data` | `/data` | Redis queue/channel persistence |
| `labpoc_minio_data` | `/data` | Uploaded lab report images (`labpoc-reports` bucket) |
| `labpoc_static_volume` | `/app/staticfiles` (Django) & `/var/www/static` (Nginx) | Django Admin static files |
| `labpoc_hf_cache` | `/app/.cache/huggingface` | **Granite Docling V2 OCR model weights** (~500 MB–1 GB) |
| `labpoc_logs_data` | `/app/logs` | System diagnostics logs (`system-logs.jsonl`) |

### Did we make a volume for `.env`? Do you need to change `.env`?

- **No — `.env` is intentionally NOT a Docker volume.** In `docker-compose.yml`, Django/Daphne/Celery read `.env` directly from the host folder via `env_file: - .env`.
  - Do **not** bake secrets into Docker images.
  - Keep `.env` right next to `docker-compose.yml` on the clinic machine.
  - When updating containers later, your `.env` stays intact on disk as long as you don't overwrite it.
- **Yes — you should update `.env` on the clinic machine** (the installer creates `.env` from `.env.clinic.example` and auto-generates a random `DJANGO_SECRET_KEY`). Check these fields:
  1. `POSTGRES_PASSWORD` and `MINIO_SECRET_KEY`: replace the `CHANGE_ME_...` placeholders **before the first startup**.
  2. **Service hostnames must use Docker service names, NOT `localhost`:**
     - `POSTGRES_HOST=postgres`
     - `REDIS_URL=redis://redis:6379/0`
     - `MINIO_ENDPOINT=http://minio:9000`
     - `LOCAL_OCR_URL=http://ocr-service:8866/ocr`
  3. **Offline Hugging Face flags** (already set in `.env.clinic.example`):
     - `HF_HUB_OFFLINE=1`
     - `TRANSFORMERS_OFFLINE=1`
     This prevents `ocr-service` from stalling on DNS timeouts when there is no internet.
  4. **Local LLM server (`LLM_BASE_URL` / `LLM_MODEL`):**
     - If Ollama / vLLM / LM Studio runs on the **clinic host machine itself**, use `http://host.docker.internal:<PORT>/v1` (all three services — `django-wsgi`, `daphne-asgi`, and `celery-worker` — now include `host.docker.internal:host-gateway`).
     - If the LLM runs on another computer on the clinic LAN, use `http://<LAN_IP>:<PORT>/v1`.
  5. `OPERATOR_PASSCODE`: leave it **blank** so the first-run Setup Wizard lets you create the clinic's primary operator username & password in the browser.
  6. `HTTP_PORT`: defaults to `80`. Change to `8080` if port 80 is already used on the clinic machine.
  7. `CORS_ALLOWED_ORIGINS` & `CSRF_TRUSTED_ORIGINS`: add the clinic server's LAN IP (e.g., `http://192.168.1.50`) if staff access LabPoc from other PCs on the network.

---

## 3. Step A — Build the Offline Bundle (Internet-Connected Machine)

Run this from the **repository root** on your build machine (where you have internet access and Docker Desktop / Docker Engine installed):

```bash
chmod +x scripts/build-offline-bundle.sh scripts/install-offline.sh
./scripts/build-offline-bundle.sh
```

What this script does automatically:
1. Builds `labpoc-backend:latest`, `labpoc-ocr-service:latest`, and `labpoc-web:latest` (which compiles the React frontend with Vite and bundles it into Nginx).
2. Pulls `postgres:16-alpine`, `redis:7-alpine`, `minio/minio:latest`, and `minio/mc:latest`.
3. Exports all 7 images into `dist-offline/labpoc-offline/images/labpoc-images.tar.gz`.
4. Packages the **Granite Docling V2** Hugging Face weights (`ibm-granite/granite-docling-258M`) into `dist-offline/labpoc-offline/models/hf_cache.tar.gz`:
   - Reuses an existing `labpoc_hf_cache` or `backend_hf_cache` volume if present.
   - Otherwise downloads the weights cleanly inside the built `labpoc-ocr-service:latest` container.
   - You can also pass your own local cache folder with `--hf-cache-dir ~/.cache/huggingface`.
5. Copies `docker-compose.yml`, `docker-compose.offline.yml`, `nginx/nginx.conf`, `.env.clinic.example`, both installers (`install-offline.sh` & `install-offline.ps1`), and this README.
6. Packs everything into **`dist-offline/labpoc-offline-bundle.zip`** (or `.tar` if `zip` is unavailable).

### Useful Options
```bash
# Build for x86_64 clinic PCs when building from an Apple Silicon Mac (M1/M2/M3/M4):
./scripts/build-offline-bundle.sh --platform linux/amd64

# Reuse weights already downloaded on your host machine:
./scripts/build-offline-bundle.sh --hf-cache-dir ~/.cache/huggingface

# Skip bundling model weights (if you plan to copy them separately):
./scripts/build-offline-bundle.sh --skip-model
```

> **Architecture warning:** Make sure the Docker images match the clinic CPU architecture (`linux/amd64` for standard Intel/AMD clinic PCs).

---

## 4. Step B — Install on the Offline Clinic Machine (Zero Internet)

### Prerequisites on the Clinic Machine
- **Docker Engine + Docker Compose v2** (Linux) or **Docker Desktop** (Windows/macOS) installed beforehand.
- Recommended minimum: **8 GB RAM** (16 GB+ if running a local LLM on the same PC) and **20 GB free disk space**.

### Copy & Extract
Copy `labpoc-offline-bundle.zip` onto a USB drive, transfer it to the clinic PC, and unzip it (for example to `C:\labpoc-offline` or `/opt/labpoc-offline`).

### Option 1: Linux / macOS
```bash
cd labpoc-offline
chmod +x install-offline.sh
./install-offline.sh
```

### Option 2: Windows (PowerShell)
```powershell
cd C:\labpoc-offline
powershell -ExecutionPolicy Bypass -File .\install-offline.ps1
```

What the installer does:
1. Loads all Docker images from `images/labpoc-images.tar.gz` (`docker load`).
2. Creates the `labpoc_hf_cache` volume and restores `models/hf_cache.tar.gz` into it (using `labpoc-ocr-service:latest` itself — no internet or extra helper image needed).
3. Creates `.env` from `.env.clinic.example` with a fresh random `DJANGO_SECRET_KEY`.
4. Starts the full stack using `docker-compose.offline.yml` (`pull_policy: never`, so Docker never tries to reach Docker Hub).

> **First-time password change:** If you want custom Postgres/MinIO passwords before Postgres creates its initial database, edit `.env` right after creating it (or copy `.env.clinic.example` → `.env`, edit passwords, and then run `install-offline.sh` — the script keeps any existing `.env`).

---

## 5. First-Run Setup Wizard in the Browser

Open **`http://localhost`** (or `http://localhost:<HTTP_PORT>` if you changed `HTTP_PORT`).

Because the database starts unconfigured, the **5-step Setup Wizard** opens **before** the login screen:

1. **بررسی سرور (Server Check):** Verifies backend connectivity.
2. **حساب اپراتور (Operator Account):** Create the clinic's primary operator username and password.
3. **مدل OCR (OCR Model):** Because `labpoc_hf_cache` was pre-loaded from the bundle, **Granite Docling V2 (500M)** is detected as **ready / cached on disk (100%)** immediately with no download required.
4. **مدل تحلیل (LLM Server):** Confirm `LLM_BASE_URL` and model name pointing to the clinic's local/LAN LLM server, then click test connection.
5. **پایان راه‌اندازی (Finish):** Review clinical defaults and save. You will be taken straight to the dashboard. Subsequent visitors see the normal login screen.

---

## 6. Optional: Enabling NVIDIA GPU on the Clinic Machine

On a clinic PC with an NVIDIA GPU + `nvidia-container-toolkit` installed:
1. Uncomment the `deploy.resources.reservations.devices` block under `ocr-service` in `docker-compose.yml`.
2. In `.env`, optionally set `GRANITE_USE_FLASH_ATTN=1` (if Flash Attention is installed in your CUDA build).
3. Recreate `ocr-service`:
   ```bash
   docker compose -p labpoc -f docker-compose.yml -f docker-compose.offline.yml up -d --no-build ocr-service
   ```

---

## 7. Managing, Backing Up & Updating

### Common Commands
```bash
# View live logs for all services
docker compose -p labpoc -f docker-compose.yml -f docker-compose.offline.yml logs -f

# View logs for one service (e.g. ocr-service or celery-worker)
docker compose -p labpoc -f docker-compose.yml -f docker-compose.offline.yml logs -f ocr-service

# Stop without deleting any data
docker compose -p labpoc -f docker-compose.yml -f docker-compose.offline.yml down

# Restart after editing .env
docker compose -p labpoc -f docker-compose.yml -f docker-compose.offline.yml up -d --no-build
```

> **Never run `docker compose down -v`** on a clinic machine unless you intentionally want to wipe all patient records, uploaded images, and cached OCR weights.

### Quick PostgreSQL Backup
```bash
docker compose -p labpoc exec -T postgres pg_dump -U labpoc labpoc > labpoc-backup-$(date +%F).sql
```

### Updating to a New Version Offline
1. Build a new `labpoc-offline-bundle.zip` on your internet machine (pass `--skip-model` if the OCR model didn't change — much smaller!).
2. On the clinic machine, extract the new bundle **over a new folder**, copy your existing `.env` over, and run `./install-offline.sh` (or `.\install-offline.ps1`).
3. Because the project name is pinned to `-p labpoc`, Docker automatically reuses `labpoc_postgres_data`, `labpoc_minio_data`, `labpoc_hf_cache`, and `labpoc_logs_data`, and runs `python manage.py migrate --noinput` automatically on startup.

---

## 8. Troubleshooting

| Symptom | Cause & Fix |
| :--- | :--- |
| Port `80` already in use | Set `HTTP_PORT=8080` in `.env` and re-run `up -d --no-build`. Access at `http://localhost:8080`. |
| `ocr-service` hangs or times out trying to check Hugging Face | Confirm `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1` are set in `.env` and `labpoc_hf_cache` contains `hub/models--ibm-granite--granite-docling-258M`. |
| Cannot connect to local LLM (Ollama / LM Studio / vLLM) | Verify the LLM server listens on `0.0.0.0` (not only `127.0.0.1`), and use `http://host.docker.internal:<PORT>/v1` in `.env`. On Linux, allow the port through `ufw`/firewall for Docker bridge traffic (`172.16.0.0/12`). |
| `Connection refused` to Postgres/Redis/MinIO | Make sure `.env` uses `postgres`, `redis`, and `minio` — **not** `localhost` or `127.0.0.1`. |
| Fonts look slightly different offline | `index.html` links Google Fonts (`Vazirmatn` & `JetBrains Mono`); with no internet, browsers fall back to system fonts immediately without breaking functionality. To ship exact offline fonts later, place `.woff2` files under `public/fonts/` and reference them with `@font-face` in `src/index.css`. |
| Checking OCR service health | Run `curl http://localhost:8866/health` or `curl http://localhost:8866/model/status`. |

---

## Licensing

The offline bundle includes an **offline-friendly Ed25519 license gate** inside the Django backend (`backend/licensing/`). Its goal is to prevent indefinite free use of a bundle handed to a third party for a demo or clinic evaluation — **without** requiring a live licensing server and **without** knowing in advance which machine it will run on.

### How It Works (Combined-Cap Expiry Model)
Each shipped bundle contains a read-only `license/` folder with two files: `license.json` (metadata) and `license.sig` (Ed25519 signature over `license.json`). On every non-exempt request (exempt paths: `/health`, `/static`, `/license-status`), the middleware checks the cached license status (5-minute in-process cache). If invalid, API/JSON requests receive **HTTP 402** (`{"error": "license_invalid", "detail": "..."}`) and browser requests receive a locked HTML page instructing the user to contact Amir.

Two expiry caps are enforced simultaneously — **whichever is reached first wins**:
1. **`hard_cap_expires`**: An absolute UTC expiry date fixed when the license is issued (e.g., `"2027-06-01"`). Even if the bundle sits in a drawer for months, it cannot run past this date.
2. **`trial_days`**: Number of days counted from the **first time the app successfully verifies the signature and runs** — stored as a single row in PostgreSQL (`licensing_firstrun.first_run_at`), **not** as a loose text file on disk. A delayed install does not waste trial days, and deleting files inside the container won't casually reset the clock.

Effective expiry = `min(hard_cap_expires, first_run_at + trial_days)` once `first_run_at` exists; before the first run, only `hard_cap_expires` applies.

### One-Time Setup (Developer Machine Only)
1. **Install `cryptography` locally** (already included in `backend/requirements.txt` for Docker):
   ```bash
   pip install cryptography
   ```
2. **Generate an Ed25519 keypair** (keep the private key secret — NEVER commit it or put it in a bundle):
   ```bash
   python3 tools/generate_license.py --keygen
   ```
   - Saves the private key to `./license-keys/ed25519_private.pem` (`chmod 600`).
   - Prints the public key PEM.
3. **Paste the public key PEM** into `PUBLIC_KEY_PEM` inside `backend/licensing/license_check.py`.
4. *(Optional — for remote extend/revoke)* **Host a public `licenses.json` file** in a public GitHub repository or Gist (raw URL such as `https://raw.githubusercontent.com/<user>/<repo>/main/licenses.json`), initialized as `{}`.
5. *(Optional)* Set `DEFAULT_REMOTE_URL` in `backend/licensing/license_check.py`, or pass `LABPOC_LICENSE_REMOTE_URL` via `.env` / environment variable when deploying.

### Issuing a License for a Demo or Clinic
Run `tools/generate_license.py` on **your own machine** (never ship this script inside the bundle):

```bash
python3 tools/generate_license.py --issue \
  --licensee "Mehr Clinic" \
  --hard-cap-days 60 \
  --trial-days 14 \
  --scope demo
```

This does two things:
1. Writes signed `license.json` and `license.sig` to `./license-out/`. Copy both files into `./license/` before running `./scripts/build-offline-bundle.sh` (which verifies they exist, copies **only** those two files into the bundle, and never copies `tools/generate_license.py` or any `.pem` private key).
2. Prints a ready-to-paste JSON snippet keyed by the generated random `install_id`:
   ```json
   {
     "lp-a1b2c3d4e5f6a1b2c3d4e5f6": {
       "expires": "2027-02-17",
       "revoked": false
     }
   }
   ```
   Add that entry into your GitHub-hosted `licenses.json` if you use remote overrides.

Check license status on a running install at any time via `GET http://localhost/license-status`.

### Extending or Revoking a License Remotely (No Reinstall)
If `LABPOC_LICENSE_REMOTE_URL` (or `DEFAULT_REMOTE_URL`) is configured, the backend fetches `licenses.json` with a 4-second timeout and caches the result for **6 hours**. On any failure (no internet, timeout, 404, malformed JSON), it silently falls back to the local signed expiry check.

To **extend** or **revoke** a specific install later:
- Open your GitHub-hosted `licenses.json` and find that customer's `install_id`.
- To extend: update `"expires"` to a later date (e.g. `"2027-09-01"`).
- To revoke immediately: set `"revoked": true`.
- Commit the change. Within ~6 hours (once the target machine has any internet access), the override takes effect automatically with no bundle rebuild or reinstall.

### Limitations
This license gate is designed to **deter casual reuse, forgetting to end a demo, and accidental redistribution** — it is **not** DRM against a determined engineer. Anyone with root/Docker access who is willing to inspect the container image can modify or remove the middleware or drop the `licensing_firstrun` table row. Always pair demo/evaluation bundles with a short written agreement covering evaluation term, permitted use, and non-redistribution for the legal cases that code alone cannot enforce.

