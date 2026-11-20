# LabPoc (لب‌پاک) — Medical Lab Report Digitizer & AI Analyzer

**LabPoc** is a Persian RTL (`lang="fa" dir="rtl"`) web application for digitizing medical lab reports from multi-page photos, verifying/correcting extracted OCR text side-by-side with the original images, and generating structured clinical interpretations or deterministic prenatal trisomy/cfDNA summaries.

---

## Key Features

- **Dual Clinical Workflows**:
  - **General Lab Panels**: Interprets whole panels physiologically (Hepatic, Renal, CBC/Anemia, Lipid, Glucose, Thyroid, Electrolytes, Inflammation), supports optional patient clinical context (age, sex, fasting, medications, symptoms), and computes Persian factor explanations, organ-system tags, and a 1–10 health rating.
  - **Prenatal Trisomy & cfDNA Screening (`غربالگری بارداری و تریزومی`)**: Dedicated upload workflow for First Trimester (`NT + Double Marker`), `NIPT / cfDNA`, `Quad Marker`, and `Integrated / Sequential` screenings. Uses strict extraction-only prompting paired with **deterministic server-side scoring** (fetal fraction checks, low/high/unclear risk aggregation, and medical disclaimer).
- **Multi-Engine OCR Support** (selectable & configurable in Admin Settings):
  1. **Azure Document Intelligence** (`prebuilt-layout` / `prebuilt-read` with Markdown table output)
  2. **Google Cloud Vision** (`DOCUMENT_TEXT_DETECTION` / `TEXT_DETECTION` with RTL/LTR coordinate-based table row/column reconstruction)
  3. **PaddleOCR / EasyOCR** (self-hosted FastAPI microservice in `backend/ocr_service/`)
  4. **Vision LLM** (multimodal extraction via the configured OpenAI-compatible model)
- **Human-in-the-Loop OCR Review & Edit (`ocr_review`)**:
  - Automatically pauses after OCR extraction so users can inspect zoomed page images alongside extracted text in either **per-page** or **combined** mode.
  - Supports saving drafts, re-running OCR extraction, fixing decimals/units/risk labels, and confirming to trigger AI analysis—as well as re-opening OCR review from completed reports.
- **OpenAI-Compatible LLM Integration**:
  - Supports **OpenAI API**, **OpenRouter**, and **self-hosted/local endpoints** (vLLM, Ollama, LiteLLM, etc.) with configurable Base URL, separate Vision/Analysis models, temperature, timeout, and connection testing.
  - API keys are never entered or stored in the browser UI; the server reads keys solely from configured environment variables.
- **Admin Prompt Management**:
  - Separate editable prompt templates for **General Lab Reports** and **Trisomy/cfDNA Reports**, with one-click placeholder insertion and reset-to-default endpoints.
- **Real-Time Progress & Queue**:
  - Live per-job and global queue WebSockets (`/ws/job/:id/`, `/ws/queue/`), live Persian Shamsi dates, print-friendly report view, and `sonner` toast notifications.

---

## End-to-End Processing Flow

```text
1. Upload Pages (+ optional patient context or trisomy test type)
        │
        ▼
2. OCR Extraction (Azure / Google Vision / PaddleOCR-EasyOCR / Vision LLM)
   • Per-page quality & lab-sheet validation
   • Automatic pause at stage `ocr_review`
        │
        ▼
3. Human OCR Review & Edit
   • Side-by-side zoomed image viewer + editable per-page/combined text
   • Save Draft (PATCH /api/jobs/:id/ocr/) or Re-extract OCR
   • Confirm & Start AI Analysis (POST /api/jobs/:id/confirm-ocr/)
        │
        ▼
4. AI Analysis & Post-Processing
   • General Panels: Clinical LLM interpretation + factor/tag normalization
   • Trisomy/cfDNA: Strict OCR data extraction + deterministic server scoring
        │
        ▼
5. Structured Report (`ResultDetailScreen`)
   • Summary, Health Score Ring, Interactive Factors, Trisomy Table, Print, Re-edit OCR
```

---

## Project Structure

```text
.
├── index.html                  # RTL Persian HTML entry (Vazirmatn + JetBrains Mono)
├── package.json                # Node/Express/React scripts & dependencies
├── server.ts                   # Primary Express + Vite + WebSocket server (port 3000)
├── server/
│   ├── store.ts                # File-backed job & upload persistence (data/jobs.json)
│   ├── settingsStore.ts        # Settings & prompt templates store (data/settings.json)
│   ├── ocrProviders.ts         # Azure, Google Vision, Paddle/EasyOCR & Vision LLM clients
│   └── pipeline.ts             # OCR -> ocr_review -> AI analysis & trisomy scoring
├── src/
│   ├── App.tsx                 # Main desktop shell, routing, WebSockets & Sonner Toaster
│   ├── types/lab.ts            # Shared TypeScript interfaces & categories
│   ├── hooks/                  # useJobSocket, useQueueSocket
│   ├── utils/                  # Persian/Shamsi formatters & sample report generator
│   └── components/             # Dashboard, AddLabResult, OcrExtraction, OcrReview,
│                               # AiAnalysis, ResultDetail, TrisomyPregnancy,
│                               # ProcessingQueue, AdminSettings, MacSidebar, TopBar
└── backend/                    # Optional Dockerized Django 5 + Celery + OCR microservice
    ├── docker-compose.yml      # Postgres, Redis, MinIO, Django, Daphne, Celery, ocr-service, Nginx
    ├── ocr_service/            # Self-hosted FastAPI service for PaddleOCR & EasyOCR
    │   ├── app.py
    │   ├── Dockerfile
    │   └── requirements.txt
    ├── labpoc/                 # Django project config
    └── analysis/               # Reference Django models & Celery tasks
```

---

## Quick Start (Express + React App)

### Prerequisites
- **Node.js 20+** and **npm**

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in the keys for the LLM provider and OCR engine(s) you plan to use:

```bash
cp .env.example .env
```

Example `.env`:
```env
# LLM Provider (pick the env var matching your Settings -> Model & API)
OPENAI_API_KEY="sk-..."
# OPENROUTER_API_KEY="sk-or-..."
# LLM_BASE_URL="http://localhost:20128/v1"
# LLM_API_KEY="local-key"
# LLM_MODEL="nmotron-opencode"

# OCR Engines (configure whichever engine you select in Settings -> OCR Engine)
# AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT="https://<your-resource>.cognitiveservices.azure.com"
# AZURE_DOCUMENT_INTELLIGENCE_KEY="..."
# GOOGLE_CLOUD_VISION_API_KEY="..."
# LOCAL_OCR_URL="http://localhost:8866/ocr"
# LOCAL_OCR_API_KEY="optional-shared-bearer-token"
```

### 3. Run in Development
```bash
npm run dev
```
The server starts on **`http://localhost:3000`** with Express API routes, WebSockets, and Vite middleware.

### 4. Build & Run in Production
```bash
npm run build
NODE_ENV=production npm start
```

---

## Setting Up Each OCR Engine

Open **تنظیمات سیستم → موتور OCR** inside the app to choose and configure an engine:

### 1. PaddleOCR / EasyOCR (Self-Hosted)
A ready-to-run FastAPI microservice lives in `backend/ocr_service/`.

**With Docker:**
```bash
cd backend
docker compose up -d --build ocr-service
```
Or standalone:
```bash
cd backend/ocr_service
docker build -t labpoc-ocr .
docker run -d --name labpoc-ocr -p 8866:8866 \
  -e LOCAL_OCR_API_KEY="optional-secret-token" \
  labpoc-ocr
```

**Directly with Python 3.11:**
```bash
# Ubuntu/Debian system libraries
sudo apt-get update && sudo apt-get install -y libgl1 libglib2.0-0 libgomp1

cd backend/ocr_service
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export LOCAL_OCR_API_KEY="optional-secret-token"
uvicorn app:app --host 0.0.0.0 --port 8866
```
*(For NVIDIA GPU acceleration, install the matching `paddlepaddle-gpu` package instead of `paddlepaddle`. On first run, PaddleOCR downloads its model weights into `~/.paddleocr/`.)*

Verify health:
```bash
curl http://localhost:8866/health
# {"ok":true,"engines":{"paddleocr":true,"easyocr":true}}
```
Then in **Settings → موتور OCR**:
- Select **PaddleOCR / EasyOCR** and choose **PaddleOCR** or **EasyOCR**.
- Set Endpoint to `http://localhost:8866/ocr` (or your reachable HTTPS/reverse-proxy URL if LabPoc runs in the cloud).
- Keep Languages as `fa,en`, click **تست موتور OCR**, and click **ذخیره تنظیمات**.

### 2. Azure Document Intelligence
- Set `AZURE_DOCUMENT_INTELLIGENCE_KEY` on the Node server.
- In **Settings → موتور OCR**, enter your Azure resource Endpoint (`https://<resource>.cognitiveservices.azure.com`), choose `prebuilt-layout` (recommended for tables) and `markdown` output format, then test & save.

### 3. Google Cloud Vision
- Set `GOOGLE_CLOUD_VISION_API_KEY` on the Node server.
- In **Settings → موتور OCR**, select `DOCUMENT_TEXT_DETECTION`, keep Language Hints as `fa, en`, and enable **Y/X Alignment** to preserve lab table columns.

### 4. Vision LLM
- No extra OCR key is required; uses the multimodal model (`ocrModel`) and provider configured under **Settings → مدل و API**.

---

## Prompt Templates & Placeholders

In **Settings → پرامپت‌ها**, you can customize both analysis prompts:

- **General Lab Prompt Placeholders**:
  - `{{TITLE}}` — Job title
  - `{{CATEGORY}}` — Selected test category
  - `{{CATEGORIES_LIST}}` — Allowed system categories
  - `{{PATIENT_INFO}}` — Optional clinical patient context
  - `{{LAB_TEXT}}` — Verified OCR text
- **Trisomy / cfDNA Prompt Placeholders**:
  - `{{TITLE}}` — Job title
  - `{{TRISOMY_TYPE}}` — Selected screening test type
  - `{{OCR_TEXT}}` — Verified OCR text

---

## API & WebSocket Reference

### REST Endpoints (`server.ts`)
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/jobs/` | List paginated analysis jobs (`?page=1&page_size=20`) |
| `POST` | `/api/jobs/` | Upload up to 20 report images (`multipart/form-data`) & start OCR |
| `GET` | `/api/jobs/:id/` | Fetch single job details |
| `PATCH` | `/api/jobs/:id/ocr/` | Save edited OCR draft without starting LLM yet |
| `POST` | `/api/jobs/:id/confirm-ocr/` | Save edited OCR text & start AI analysis |
| `POST` | `/api/jobs/:id/retry/` | Restart full pipeline (or `{"mode":"ai_only"}` for AI phase only) |
| `DELETE` | `/api/jobs/:id/` | Delete a job |
| `GET` | `/api/uploads/:filename` | Serve stored report page image |
| `GET` | `/api/settings/` | Get active OCR/LLM settings, prompt templates & server key readiness |
| `PUT` | `/api/settings/` | Update OCR/LLM settings & prompts |
| `POST` | `/api/settings/test/` | Test LLM server connectivity (`/models`) |
| `POST` | `/api/settings/test-ocr/` | Test active OCR engine connectivity |
| `POST` | `/api/settings/reset-prompt/` | Reset General Lab prompt to default |
| `POST` | `/api/settings/reset-trisomy-prompt/` | Reset Trisomy prompt to default |

### WebSockets
- `/ws/job/:id/` — Streams `job:snapshot`, `ocr:page_started`, `ocr:page_completed`, `ocr:page_skipped`, `ocr:review_ready`, `ai:step`, `job:done`, and `job:failed`.
- `/ws/queue/` — Streams `queue:snapshot` and live job updates for the processing queue & badges.

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Express + Vite dev server on port `3000` |
| `npm run build` | Build client bundle into `dist/` |
| `npm start` | Start production Express server (`tsx server.ts`) |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`) |

---

## Optional Django + Celery Reference Backend (`/backend/`)

The `/backend/` folder contains a Docker Compose reference stack (PostgreSQL, Redis, MinIO, Django/Daphne, Celery worker/beat, Nginx, and `ocr-service`). Note that the interactive **`ocr_review`** pause/edit workflow and live Settings UI are wired to the primary **Express + React** server (`server.ts`), whereas the Celery task in `/backend/analysis/tasks.py` runs OCR → LLM automatically end-to-end.
