<img src="./banner.png" alt="Banner"/>
<div align="center">

# 🧪 LabPoc — لب‌پاک

### Smart Medical Lab Report Digitization and Clinical Analysis Platform

**From a photo of a lab report to a Persian analytical report — with multi-engine OCR, human review and AI**

<br />

[![English README](https://img.shields.io/badge/README-English-1F6FEB?style=flat-square)](README.md)
[![نسخه فارسی](https://img.shields.io/badge/README-%D9%81%D8%A7%D8%B1%D8%B3%DB%8C-0F766E?style=flat-square)](README.fa.md)

<br />

<!-- Stack -->
![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?style=for-the-badge&logo=express&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)

<!-- Backend & Infra -->
![Django](https://img.shields.io/badge/Django-5-092E20?style=for-the-badge&logo=django&logoColor=white)
![Celery](https://img.shields.io/badge/Celery-37814A?style=for-the-badge&logo=celery&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![MinIO](https://img.shields.io/badge/MinIO-C72E49?style=for-the-badge&logo=minio&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-009639?style=for-the-badge&logo=nginx&logoColor=white)

<!-- Product -->
![Persian RTL](https://img.shields.io/badge/Persian-RTL-0F766E?style=for-the-badge&logo=googletranslate&logoColor=white)
![OCR Engines](https://img.shields.io/badge/OCR-4_Engines-7C3AED?style=for-the-badge&logo=googlelens&logoColor=white)
![OpenAI Compatible](https://img.shields.io/badge/LLM-OpenAI_Compatible-412991?style=for-the-badge&logo=openai&logoColor=white)
![License](https://img.shields.io/badge/License-Proprietary-9CA3AF?style=for-the-badge&logo=keycdn&logoColor=white)

<br />

[Introduction](#-introduction) · [Features](#-key-features) · [Architecture](#-architecture-and-processing-flow) · [Quick Start](#-quick-start) · [API](#-api-and-websocket-reference) · [Offline Deployment](#-offline-clinic-deployment)

</div>

---

## 📋 Table of Contents

- [Introduction](#-introduction)
- [Key Features](#-key-features)
- [Architecture and Processing Flow](#-architecture-and-processing-flow)
- [Tech Stack](#-tech-stack)
- [Project Structure](#-project-structure)
- [Quick Start](#-quick-start)
- [Environment Variables](#-environment-variables)
- [OCR Engine Setup](#-ocr-engine-setup)
- [Connecting to an LLM](#-connecting-to-an-llm)
- [Authentication, Roles and Setup Wizard](#-authentication-roles-and-setup-wizard)
- [Credits, Subscription and User Management](#-credits-subscription-and-user-management)
- [Prompt Templates and Variables](#-prompt-templates-and-variables)
- [API and WebSocket Reference](#-api-and-websocket-reference)
- [Project Scripts](#-project-scripts)
- [Offline Clinic Deployment](#-offline-clinic-deployment)
- [Troubleshooting](#-troubleshooting)
- [Medical Disclaimer](#️-medical-disclaimer)

---

## 🎯 Introduction

**LabPoc (لب‌پاک)** is a Persian, right-to-left (`lang="fa" dir="rtl"`), fully self-hosted web application for **digitizing medical lab reports**. The user uploads one or more pages of a lab report as images; the system extracts the text with one of several OCR engines, shows the result **before analysis** next to the original image for human review and editing, and then uses an OpenAI-compatible language model to produce a structured Persian clinical report.

The project is built for two clinical tracks:

1. **General check-up** — physiological interpretation of the whole panel (liver, kidney, CBC/anemia, lipids, glucose, thyroid, electrolytes and inflammation) with a Persian explanation for every factor, an organ/system tag and a 1–10 health score.
2. **Pregnancy and trisomy screening** — dedicated upload flows for first-trimester ultrasound (`NT + Double Marker`), `NIPT / cfDNA`, `Quad Marker` and `Integrated / Sequential`; a combination of an extraction-only prompt and **deterministic server-side scoring** (fetal fraction checks, aggregation of low/high/inconclusive risk and a medical disclaimer).

> The project can run both as a **Node/Express + React server** (the primary, interactive server) and as a **reference Django 5 + Celery + PostgreSQL + MinIO + Nginx stack**; an **offline Docker** bundle is also provided for installation on machines without internet access in the clinic.

---

## ✨ Key Features

### 🩺 Two Clinical Workflows
- **General lab panels**: full-panel interpretation, support for optional patient clinical data (age, sex, fasting status, medications, symptoms), a Persian explanation for each factor and a 1–10 health score with a score ring.
- **Trisomy / cfDNA screening**: separate upload steps for `NT + Double Marker`, `NIPT / cfDNA`, `Quad Marker` and `Integrated / Sequential`, with a risk table, deterministic server-side calculations and an appended disclaimer.

### 🔍 Multiple OCR Engines (selectable and configurable)
| Engine | Description |
| :--- | :--- |
| **Granite Docling V2 (500M)** | Default — a local model on the server producing structured Markdown and preserving tables |
| **Azure Document Intelligence** | `prebuilt-layout` / `prebuilt-read` with Markdown output for lab tables |
| **Google Cloud Vision** | `DOCUMENT_TEXT_DETECTION` / `TEXT_DETECTION` with row/column reconstruction based on RTL/LTR coordinates |
| **Vision LLM** | Multimodal extraction through an OpenAI-compatible model, no separate OCR service required |
| **PaddleOCR / EasyOCR** | Self-hosted FastAPI microservice in `backend/ocr_service/` |

### 👁️ Human OCR Review and Editing (`ocr_review`)
- Automatic pause after extraction so the user can see a zoomable image of each page next to the extracted text — in **page-by-page** or **combined** mode.
- Save draft, re-run OCR, fix decimals/units/risk labels and confirm to start the analysis.
- Ability to return to the OCR review step even from completed reports.

### 🤖 OpenAI-Compatible LLM Integration
- Support for the **OpenAI API**, **OpenRouter** and **local/custom servers** (vLLM, Ollama, LiteLLM, etc.).
- Configurable Base URL, separate models for vision and analysis, temperature, timeout and connection test.
- **The API key is never entered or stored in the browser**; the server reads the key only from environment variables.

### 👥 Users, Roles and Access Control
- Two roles: **operator** (admin) and **patient**, with public registration, login, token refresh (JWT) and logout.
- A Setup Wizard for creating the main operator account, downloading the OCR model, connecting the LLM and configuring clinical settings.
- Operator-side user management, credit grants and system log viewing (`/api/logs/`).
- **License flow**: an Ed25519-signed license file with `install_id`, a trial period (`trial_days`) and a time cap, with local or remote-service validation.

### 💳 Credits and Subscription
- Toman-priced plans: **single-report analysis** (1 credit), **5-report pack** (credits valid for 90 days) and **unlimited monthly subscription** (30 days).
- Server-side validation, payment history and a usage exemption for operators.

### ⚡ User Experience
- Live WebSocket progress for every job and for the overall queue (`/ws/job/:id/`, `/ws/queue/`).
- Persian (Jalali) dates, a printable report view, `sonner` notifications and a glass UI with the Vazirmatn and JetBrains Mono fonts.

---

## 🏗️ Architecture and Processing Flow

```text
1. Upload pages  (+ optional clinical data or screening type)
        │
        ▼
2. OCR extraction  (Granite Docling / Azure / Google Vision / PaddleOCR-EasyOCR / Vision LLM)
   • Per-page quality check and lab-report validation
   • Automatic pause at the `ocr_review` step
        │
        ▼
3. Human review and editing
   • Zoomable image next to page/combined text
   • Save draft (PATCH /api/jobs/:id/ocr/) or re-run OCR
   • Confirm and start analysis (POST /api/jobs/:id/confirm-ocr/)
        │
        ▼
4. AI analysis and post-processing
   • General panel: LLM clinical interpretation + factor and label normalization
   • Trisomy/cfDNA: data extraction only + deterministic server-side scoring
        │
        ▼
5. Structured report  (ResultDetailScreen)
   • Summary, health score ring, interactive factors, trisomy table, print, OCR re-edit
```

```text
┌──────────────── React SPA (Vite + Tailwind + TS) ────────────────┐
│  Dashboard · AddLabResult · OcrReview · AiAnalysis · ResultDetail │
│  TrisomyPregnancy · ProcessingQueue · AdminSettings · Users        │
└───────┬───────────────────────────────────────────────┬──────────┘
        │ REST /api  +  WebSockets /ws                   │
        ▼                                                ▼
┌──────────────── server.ts (Express :3000) ────────┐  ┌──────────────┐
│ store · settingsStore · ocrProviders · pipeline   │  │  SQLite/JSON │
│ (jobs, settings, authStore, billing, logs)        │  │  + data/     │
└───┬───────────────────────────┬───────────────────┘  └──────────────┘
    │                           │
    ▼                           ▼
 OCR Provider             LLM Provider
 (Azure / Google /        (OpenAI / OpenRouter /
  Granite Docling /        vLLM / Ollama /
  PaddleOCR / Vision)      LiteLLM)

── Alternative / production stack (backend/) ──
Nginx :80 ──► Django/Gunicorn :8000 ──► PostgreSQL 16
          ──► Daphne :8001 (WS)   ──► Redis 7
          ──► Celery worker/beat  ──► MinIO (S3)
          ──► ocr-service :8866 (Granite Docling V2)
```

---

## 🧱 Tech Stack

| Layer | Technology |
| :--- | :--- |
| UI | React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`, `motion`, `sonner` |
| Main server | Node.js 20+, Express 4, `tsx`, `ws` (WebSocket), `multer`, `dotenv` |
| Text extraction | Granite Docling V2 (IBM, 258M/500M), Azure Document Intelligence, Google Cloud Vision, PaddleOCR / EasyOCR (FastAPI), Vision LLM |
| AI | Any OpenAI-compatible service (`@google/genai` is also present in the dependencies) |
| Reference backend | Django 5, Django REST, Celery + Celery Beat, Daphne/ASGI, PostgreSQL 16, Redis 7, MinIO |
| Infrastructure | Docker Compose, Nginx, offline install scripts (bash/PowerShell) |
| Fonts | Vazirmatn (Persian) and JetBrains Mono |

---

## 📁 Project Structure

```text
.
├── index.html                  # Persian RTL HTML entry (Vazirmatn + JetBrains Mono)
├── package.json                # Node/Express/React scripts and dependencies
├── server.ts                   # Main Express + Vite + WebSocket server (port 3000)
├── Dockerfile.web              # Multi-stage SPA build + Nginx for deployment
├── server/
│   ├── store.ts                # File-based storage for jobs and uploads (data/jobs.json)
│   ├── settingsStore.ts        # Settings and prompt templates (data/settings.json)
│   ├── ocrProviders.ts         # Azure, Google Vision, local and Vision LLM clients
│   ├── pipeline.ts             # OCR → ocr_review → analysis and trisomy scoring pipeline
│   ├── authStore.ts            # Users, roles, JWT, credit plans
│   ├── logStore.ts             # System diagnostic logs
│   └── seedData.ts             # Seed data
├── src/
│   ├── App.tsx                 # Main shell, routing, WebSocket and Toaster
│   ├── types/lab.ts            # Interfaces and categories
│   ├── hooks/                  # useJobSocket, useQueueSocket
│   ├── utils/                  # Jalali dates and sample report generation
│   └── components/             # Dashboard, AddLabResult, OcrExtraction, OcrReview,
│                               # AiAnalysis, ResultDetail, TrisomyPregnancy,
│                               # ProcessingQueue, AdminSettings, SetupWizard,
│                               # Auth, Billing, UsersManagement, SystemLogs …
├── backend/                    # Optional Django 5 + Celery + OCR stack
│   ├── docker-compose.yml      # Postgres, Redis, MinIO, Django, Daphne, Celery, ocr-service, Nginx
│   ├── docker-compose.offline.yml
│   ├── ocr_service/            # FastAPI microservice for Granite Docling / PaddleOCR / EasyOCR
│   ├── labpoc/                 # Django project settings
│   ├── analysis/               # Models, consumers and Celery tasks
│   └── licensing/              # License file validation and licensing flow
├── scripts/                    # Offline bundle build and install (bash + PowerShell)
├── docs/DEPLOYMENT_OFFLINE.md  # Full offline deployment guide
├── data/                       # (dynamic) jobs, settings, uploaded images
└── public/                     # Static assets
```

---

## 🚀 Quick Start

### Prerequisites
- **Node.js 20+** and `npm` (or `bun` — a `bun.lock` file is present)
- For the backend/offline stack: **Docker** and **Docker Compose v2**
- For local OCR without Docker: **Python 3.11**

### 1) Install dependencies
```bash
npm install
# or
bun install
```

### 2) Configure environment variables
```bash
cp .env.example .env
```
Then put the API keys for your language model service and OCR engine(s) into `.env`.

### 3) Run in development mode
```bash
npm run dev
```
The server starts on `http://localhost:3000` with the API routes, WebSockets and Vite middleware.

### 4) Build and run in production
```bash
npm run build
NODE_ENV=production npm start
```

---

## 🔐 Environment Variables

Sample `.env`:

```env
# ── Language model ─────────────────────────────────────────
OPENAI_API_KEY="sk-..."
# OPENROUTER_API_KEY="sk-or-..."
# LLM_BASE_URL="http://localhost:20128/v1"
# LLM_API_KEY="local-key"
# LLM_MODEL="your-model-name"
# LLM_MAX_TOKENS="4096"

# ── OCR engines ────────────────────────────────────────────
# AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT="https://<resource>.cognitiveservices.azure.com"
# AZURE_DOCUMENT_INTELLIGENCE_KEY="..."
# GOOGLE_CLOUD_VISION_API_KEY="..."
# LOCAL_OCR_URL="http://localhost:8866/ocr"
# LOCAL_OCR_API_KEY="optional-token"

# ── Auth and operator ──────────────────────────────────────
# OPERATOR_USERNAME="root"
# OPERATOR_PASSCODE=""          # leave empty to enable the Setup Wizard
# SESSION_SECRET="..."
# GEMINI_API_KEY="..."
```

> Note: sample keys are defined in `.env.example`; never commit `.env` to the repository.

---

## 🔎 OCR Engine Setup

In the app, go to **System Settings → OCR Engine**, select the engine you want and test it.

### 1) Granite Docling V2 (default, local)
The model runs locally on the server and produces structured Markdown output.

**With Docker:**
```bash
cd backend
docker compose up -d --build ocr-service
```
**Running directly with Python 3.11:**
```bash
# System libraries (Ubuntu/Debian)
sudo apt-get update && sudo apt-get install -y libgl1 libglib2.0-0 libgomp1

cd backend/ocr_service
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export LOCAL_OCR_API_KEY="optional-token"
uvicorn app:app --host 0.0.0.0 --port 8866
```
For GPU acceleration, install the matching versions of `torch` and `paddlepaddle-gpu`. Models are downloaded on first run into `~/.cache/huggingface` (or `~/.paddleocr` for PaddleOCR). For offline deployments, set `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`.

Service health check:
```bash
curl http://localhost:8866/health
# {"ok": true, "engines": {"granite_docling_v2_500m": true, ...}}
```
Then in **Settings → OCR Engine**: choose **Granite Docling V2**, set the Endpoint to `http://localhost:8866/ocr` and press **Test OCR Engine**.

### 2) Azure Document Intelligence
- Set `AZURE_DOCUMENT_INTELLIGENCE_KEY` on the Node server.
- In settings, enter the Azure resource Endpoint, pick `prebuilt-layout` (recommended for tables) and the `markdown` output format, test and save.

### 3) Google Cloud Vision
- Set `GOOGLE_CLOUD_VISION_API_KEY` on the Node server.
- In settings, choose `DOCUMENT_TEXT_DETECTION`, set the languages to `fa, en` and enable **Y/X Alignment** so that lab table columns are preserved.

### 4) Vision LLM
- No separate OCR key is required; it uses the multimodal model (`ocrModel`) and the provider selected in **Settings → Model and API**.

---

## 🧠 Connecting to an LLM

In **Settings → Model and API**, choose one of the following modes:

| Option | Description |
| :--- | :--- |
| Local / custom server | vLLM, Ollama, LiteLLM or any OpenAI-compatible service (`LLM_BASE_URL` + `LLM_MODEL`) |
| OpenAI API | The official OpenAI service |
| OpenRouter | Unified access to a variety of cloud models |

The `Base URL`, vision model, analysis model, temperature and timeout fields are configurable, and the **Test Connection** button checks the `/models` endpoint. Keys are read only from server environment variables.

---

## 👤 Authentication, Roles and Setup Wizard

- **Roles**: `operator` (admin/operator) and `patient` (patient). Public registration always creates a patient role.
- **Setup Wizard** on first run:
  1. Server check
  2. Create or sign in to the main operator account
  3. Select/download the OCR model
  4. Connect to the LLM service
  5. Finish setup and save clinical settings
- If you set `OPERATOR_PASSCODE` in `.env`, operator login is verified against exactly that code; otherwise the Setup Wizard asks you to create an operator.
- Tokens are issued as JWT (`/api/auth/login/`, `refresh/`, `me/`, `logout/`).

---

## 💳 Credits, Subscription and User Management

| Plan | Price (Toman) | Credits | Duration |
| :--- | ---: | ---: | :--- |
| Single-report analysis | 89,000 | 1 analysis | — |
| 5-report pack (recommended) | 290,000 | 5 analyses | 90 days |
| Unlimited monthly subscription | 490,000 | Unlimited | 30 days |

- Operators are exempt from usage metering.
- `/api/billing/plans/`, `/api/billing/history/` and `/api/billing/checkout/` handle plans, history and purchase.
- The operator creates users via `/api/users/` and grants credits with `/api/users/:id/credits/`.

---

## 📝 Prompt Templates and Variables

In **Settings → Prompts**, two independent templates are editable:

**General lab panel**
- `{{TITLE}}` — job title
- `{{CATEGORY}}` — selected category
- `{{CATEGORIES_LIST}}` — the system's allowed categories
- `{{PATIENT_INFO}}` — optional patient clinical data
- `{{LAB_TEXT}}` — the confirmed OCR text

**Trisomy / cfDNA screening**
- `{{TITLE}}` — job title
- `{{TRISOMY_TYPE}}` — selected screening type
- `{{OCR_TEXT}}` — the confirmed OCR text

**Restore Defaults** buttons are available for each template (`reset-prompt/`, `reset-trisomy-prompt/`).

---

## 🔌 API and WebSocket Reference

### REST routes (`server.ts`)

**Authentication**
| Method | Route | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/auth/status/` | Operator configuration status |
| `POST` | `/api/auth/bootstrap-operator/` | Create the main operator |
| `POST` | `/api/auth/register/` | Register a user (patient role) |
| `POST` | `/api/auth/login/` | Log in and receive a token |
| `POST` | `/api/auth/refresh/` | Refresh the token |
| `GET` | `/api/auth/me/` | Current user |
| `POST` | `/api/auth/logout/` | Log out |

**Jobs and OCR**
| Method | Route | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/jobs/` | Paginated list of jobs (`?page=1&page_size=20`) |
| `POST` | `/api/jobs/` | Upload up to 20 report images (`multipart/form-data`) and start OCR |
| `GET` | `/api/jobs/:id/` | Details of a single job |
| `DELETE` | `/api/jobs/:id/` | Delete a job |
| `PATCH` | `/api/jobs/:id/ocr/` | Save the OCR draft without starting the analysis |
| `POST` | `/api/jobs/:id/confirm-ocr/` | Save the edited text and start the analysis |
| `POST` | `/api/jobs/:id/retry/` | Re-run the whole pipeline (`{"mode":"ai_only"}` for analysis only) |
| `GET` | `/api/uploads/:filename` | Fetch a page image (with access control) |

**Settings, users, credits and logs**
| Method | Route | Purpose |
| :--- | :--- | :--- |
| `GET` / `PUT` | `/api/settings/` | Read/update OCR/LLM settings and prompts |
| `POST` | `/api/settings/test/` | Test the LLM connection (`/models`) |
| `POST` | `/api/settings/test-ocr/` | Test the active OCR engine connection |
| `POST` | `/api/settings/reset-prompt/` | Restore the general prompt |
| `POST` | `/api/settings/reset-trisomy-prompt/` | Restore the trisomy prompt |
| `GET` | `/api/setup/status/` | Setup Wizard status |
| `GET` / `POST` | `/api/setup/ocr-model/status/`, `.../download/` | OCR model status and download |
| `GET` / `POST` | `/api/setup/ocr-torch/status/`, `.../install/` | PyTorch status and installation |
| `POST` | `/api/setup/complete/` | Finish the Setup Wizard |
| `GET` / `POST` | `/api/billing/plans/`, `history/`, `checkout/` | Plans, history and purchase |
| `GET` / `POST` | `/api/users/` | List and create users (operator) |
| `POST` | `/api/users/:id/credits/` | Grant credits (operator) |
| `GET` / `DELETE` | `/api/logs/` | Read/clear system logs (operator) |

### WebSocket
- `/ws/job/:id/` — `job:snapshot`, `ocr:page_started`, `ocr:page_completed`, `ocr:page_skipped`, `ocr:review_ready`, `ai:step`, `job:done`, `job:failed`.
- `/ws/queue/` — `queue:snapshot` and live updates for the processing queue and badges.

---

## 🛠️ Project Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Run the Express + Vite server in development mode (port 3000) |
| `npm run build` | Build the client bundle into `dist/` |
| `npm start` | Run the production server (`tsx server.ts`) |
| `npm run lint` | Type-check with TypeScript (`tsc --noEmit`) |
| `npm run clean` | Remove `dist` and `server.js` |
| `./scripts/build-offline-bundle.sh` | Build the complete offline bundle for the clinic |
| `./scripts/install-offline.sh` | Install the offline bundle on the clinic server (supports `--overwrite-model`) |

---

## 📦 Offline Clinic Deployment

The offline bundle is designed for **machines without internet access**. See [`docs/DEPLOYMENT_OFFLINE.md`](docs/DEPLOYMENT_OFFLINE.md) for details.

### Building the bundle (machine with internet)
```bash
chmod +x scripts/build-offline-bundle.sh scripts/install-offline.sh
./scripts/build-offline-bundle.sh
```
Output: `dist-offline/labpoc-offline-bundle.zip`, containing the Docker images (`labpoc-backend`, `labpoc-ocr-service`, `labpoc-web`, PostgreSQL, Redis, MinIO), the Granite Docling V2 model weights, Compose files, the Nginx configuration and the installers.

### Installing (clinic machine)
```bash
./scripts/install-offline.sh
# Windows: powershell -ExecutionPolicy Bypass -File scripts\install-offline.ps1
```
The installer creates `.env` from `.env.clinic.example`, generates a random `DJANGO_SECRET_KEY` and brings the stack up with `docker compose`.

### Important `.env` notes for the clinic
- Change `POSTGRES_PASSWORD` and `MINIO_SECRET_KEY` before the first run.
- Service names must be the Docker service names: `POSTGRES_HOST=postgres`, `REDIS_URL=redis://redis:6379/0`, `MINIO_ENDPOINT=http://minio:9000`, `LOCAL_OCR_URL=http://ocr-service:8866/ocr`.
- Offline flags: `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`.
- If the LLM runs on the clinic machine itself: `LLM_BASE_URL=http://host.docker.internal:<PORT>/v1`.
- Leave `OPERATOR_PASSCODE` empty so the Setup Wizard is enabled.
- If staff access from other computers, add the clinic network IP to `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS`.

### Docker services
`postgres` (database and settings), `redis` (queue and WebSocket), `minio` (report image storage in the `labpoc-reports` bucket), `django-wsgi` (Gunicorn :8000), `daphne-asgi` (:8001), `celery-worker` + `celery-beat` (background processing and periodic cleanup), `ocr-service` (:8866), `nginx` (:80 — serves the SPA and proxies `/api/`, `/admin/`, `/static/`, `/ws/`).

> Difference from the Express version: in the Django backend, the Celery task runs the OCR → LLM pipeline automatically without pausing for human review; the interactive `ocr_review` flow and live settings are implemented in `server.ts`.

---

## 🩹 Troubleshooting

| Problem | Solution |
| :--- | :--- |
| "OCR service is not reachable" error | Check the `LOCAL_OCR_URL` value and `docker compose ps`; the service's `/health` must return `ok: true`. |
| DNS/timeout error in the offline clinic | Set `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1` and make sure `ocr-service` is reachable. |
| LLM connection error | In Settings → Model and API, review the Base URL and model and press **Test Connection**; the key must be in the server `.env`, not the UI. |
| OCR output for tables is jumbled | Enable Y/X Alignment in Google Vision, or use Azure `prebuilt-layout` / Granite Docling. |
| Operator login fails | If `OPERATOR_PASSCODE` is empty, use the Setup Wizard to create an operator; otherwise match the code with `.env`. |
| Need to re-edit the OCR text after analysis | Press the OCR review button on the completed report, or call `POST /api/jobs/:id/retry/` with `{"mode":"ai_only"}`. |

---

## ⚠️ Medical Disclaimer

LabPoc outputs are **for informational and assistive purposes only** and are not a substitute for diagnosis, treatment or consultation by a specialist physician. Interpretation of lab results and clinical decision-making — especially for pregnancy and trisomy screening — must be done by a physician. In trisomy reports, the disclaimer is included automatically.

---

## 📄 License

This software is released under a **proprietary license** and its use is subject to the terms of the issued license (a signed `license/license.json` file with `install_id`, trial period and time cap). Contact the repository maintainer to obtain a license or to coordinate a deployment.

<div align="center">

**Built for Persian-speaking laboratories and clinics** 🩺

[Report an issue](https://github.com/amirrezesf/LabPoc/issues) · [Request a feature](https://github.com/amirrezesf/LabPoc/issues) · [Project repository](https://github.com/amirrezesf/LabPoc)

</div>
