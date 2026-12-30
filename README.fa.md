<img src="./banner.png" alt="Banner"/>
<div align="center">

# 🧪 LabPoc — لب‌پاک

### سامانه هوشمند دیجیتال‌سازی برگه‌های آزمایش پزشکی و تحلیل بالینی

**از عکس برگه آزمایش تا گزارش تحلیلی فارسی — با OCR چندموتوره، بازبینی انسانی و هوش مصنوعی**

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

[معرفی](#-معرفی) · [ویژگی‌ها](#-ویژگی‌های-کلیدی) · [معماری](#-معماری-و-جریان-پردازش) · [راه‌اندازی سریع](#-راه‌اندازی-سریع) · [API](#-مرجع-api-و-websocket) · [استقرار آفلاین](#-استقرار-آفلاین-در-کلینیک)

</div>

---

## 📋 فهرست مطالب

- [معرفی](#-معرفی)
- [ویژگی‌های کلیدی](#-ویژگی‌های-کلیدی)
- [معماری و جریان پردازش](#-معماری-و-جریان-پردازش)
- [پشته فناوری](#-پشته-فناوری)
- [ساختار پروژه](#-ساختار-پروژه)
- [راه‌اندازی سریع](#-راه‌اندازی-سریع)
- [متغیرهای محیطی](#-متغیرهای-محیطی)
- [راه‌اندازی موتور OCR](#-راه‌اندازی-موتور-ocr)
- [اتصال به مدل زبانی (LLM)](#-اتصال-به-مدل-زبانی-llm)
- [احراز هویت، نقش‌ها و راه‌انداز اولیه](#-احراز-هویت-نقش‌ها-و-راه‌انداز-اولیه)
- [اعتبار، اشتراک و مدیریت کاربران](#-اعتبار-اشتراک-و-مدیریت-کاربران)
- [قالب‌های پرامپت](#-قالب‌های-پرامپت-و-متغیرها)
- [مرجع API و WebSocket](#-مرجع-api-و-websocket)
- [اسکریپت‌ها](#-اسکریپت‌های-پروژه)
- [استقرار آفلاین در کلینیک](#-استقرار-آفلاین-در-کلینیک)
- [عیب‌یابی](#-عیب‌یابی)
- [سلب مسئولیت پزشکی](#️-سلب-مسئولیت-پزشکی)

---

## 🎯 معرفی

**LabPoc (لب‌پاک)** یک وب‌اپلیکیشن فارسی، راست‌به‌چپ (`lang="fa" dir="rtl"`) و کاملاً خودمیزبان برای **دیجیتال‌سازی برگه‌های آزمایش پزشکی** است. کاربر می‌تواند چند صفحه از برگه آزمایش را به‌صورت عکس بارگذاری کند؛ سامانه متن آن را با یکی از چند موتور OCR استخراج می‌کند، **پیش از تحلیل** نتیجه را در کنار تصویر اصلی برای بازبینی و ویرایش انسانی نمایش می‌دهد و سپس با یک مدل زبانی سازگار با OpenAI، گزارش بالینی ساختاریافته فارسی تولید می‌کند.

این پروژه برای دو مسیر بالینی طراحی شده است:

1. **چکاپ عمومی** — تفسیر فیزیولوژیک کل پنل (کبد، کلیه، CBC/کم‌خونی، چربی، قند، تیروئید، الکترولیت‌ها و التهاب) با توضیح فارسی هر فاکتور، برچسب دستگاه/ارگان و نمره سلامت ۱ تا ۱۰.
2. **غربالگری بارداری و تریزومی** — بارگذاری اختصاصی برای سونوگرافی سه‌ماهه اول (`NT + Double Marker`)، `NIPT / cfDNA`، `Quad Marker` و `Integrated / Sequential`؛ ترکیبی از پرامپت استخراج صرف و **امتیازدهی قطعی سمت سرور** (بررسی fetal fraction، تجمیع ریسک کم/زیاد/نامشخص و سلب مسئولیت پزشکی).

> پروژه هم به‌صورت یک **سرور Node/Express + React** (سرور اصلی و تعاملی) و هم به‌صورت یک **استک مرجع Django 5 + Celery + PostgreSQL + MinIO + Nginx** قابل اجراست؛ بسته‌بندی **آفلاین Docker** برای نصب روی دستگاه بدون اینترنت کلینیک نیز فراهم است.

---

## ✨ ویژگی‌های کلیدی

### 🩺 دو جریان کاری بالینی
- **پنل‌های عمومی آزمایش**: تفسیر کل پنل، پشتیبانی از اطلاعات بالینی اختیاری بیمار (سن، جنس، ناشتا بودن، داروها، علائم)، توضیح فارسی هر فاکتور و نمره سلامت ۱ تا ۱۰ با حلقه امتیاز.
- **غربالگری تریزومی / cfDNA**: مراحل بارگذاری مجزا برای `NT + Double Marker`، `NIPT / cfDNA`، `Quad Marker` و `Integrated / Sequential`، همراه با جدول ریسک، محاسبات قطعی سرور و درج سلب مسئولیت.

### 🔍 پشتیبانی از چند موتور OCR (قابل انتخاب و پیکربندی)
| موتور | توضیح |
| :--- | :--- |
| **Granite Docling V2 (500M)** | پیش‌فرض — مدل محلی روی سرور با خروجی Markdown ساختاریافته و حفظ جدول‌ها |
| **Azure Document Intelligence** | `prebuilt-layout` / `prebuilt-read` با خروجی Markdown برای جدول‌های آزمایش |
| **Google Cloud Vision** | `DOCUMENT_TEXT_DETECTION` / `TEXT_DETECTION` با بازسازی سطر/ستون جدول بر اساس مختصات RTL/LTR |
| **Vision LLM** | استخراج چندوجهی از طریق مدل OpenAI-compatible بدون نیاز به سرویس OCR جدا |
| **PaddleOCR / EasyOCR** | میکروسرویس FastAPI خودمیزبان در `backend/ocr_service/` |

### 👁️ بازبینی و ویرایش انسانی OCR (`ocr_review`)
- توقف خودکار پس از استخراج تا کاربر تصویر بزرگ‌نمایی‌شده هر صفحه را در کنار متن استخراج‌شده ببیند — در حالت **صفحه‌به‌صفحه** یا **ترکیبی**.
- ذخیره پیش‌نویس، اجرای مجدد OCR، اصلاح اعشار/واحدها/برچسب‌های ریسک و تأیید برای شروع تحلیل.
- امکان بازگشت به مرحله بازبینی OCR حتی از گزارش‌های تکمیل‌شده.

### 🤖 اتصال به مدل زبانی سازگار با OpenAI
- پشتیبانی از **OpenAI API**، **OpenRouter** و **سرورهای محلی/اختصاصی** (vLLM، Ollama، LiteLLM و …).
- تنظیم Base URL، مدل جداگانه برای بینایی و تحلیل، دما، مهلت پاسخ و تست اتصال.
- **کلید API هرگز در مرورگر وارد یا ذخیره نمی‌شود**؛ سرور کلید را فقط از متغیرهای محیطی می‌خواند.

### 👥 کاربران، نقش‌ها و مجوز دسترسی
- دو نقش **اپراتور** (مدیر) و **بیمار**، با ثبت‌نام عمومی، ورود، تازه‌سازی توکن (JWT) و خروج.
- راه‌انداز اولیه (Setup Wizard) برای ایجاد حساب اپراتور اصلی، دانلود مدل OCR، اتصال LLM و تنظیمات بالینی.
- مدیریت کاربران توسط اپراتور، اعطای اعتبار، مشاهده لاگ‌های سیستم (`/api/logs/`).
- **جریان مجوز (License)**: فایل مجوز امضاشده Ed25519 همراه با `install_id`، دوره آزمایشی (`trial_days`) و سقف زمانی، با امکان اعتبارسنجی محلی یا از سرویس راه دور.

### 💳 اعتبار و اشتراک
- پلن‌های پرداخت به تومان: **تحلیل تک‌آزمایش** (۱ اعتبار)، **بسته ۵ آزمایش** (اعتبار ۹۰ روزه) و **اشتراک ماهانه نامحدود** (۳۰ روز).
- اعتبارسنجی سمت سرور، تاریخچه پرداخت‌ها و معافیت مصرف برای اپراتورها.

### ⚡ تجربه کاربری
- پیشرفت زنده با WebSocket برای هر کار و صف کلی (`/ws/job/:id/`، `/ws/queue/`).
- تاریخ‌های شمسی فارسی، نمای گزارش قابل چاپ، اعلان‌های `sonner` و رابط شیشه‌ای (Glass) با فونت‌های Vazirmatn و JetBrains Mono.

---

## 🏗️ معماری و جریان پردازش

```text
1. بارگذاری صفحات  (+ اطلاعات بالینی اختیاری یا نوع غربالگری)
        │
        ▼
2. استخراج OCR  (Granite Docling / Azure / Google Vision / PaddleOCR-EasyOCR / Vision LLM)
   • بررسی کیفیت هر صفحه و اعتبارسنجی برگه آزمایش
   • توقف خودکار در مرحله `ocr_review`
        │
        ▼
3. بازبینی و ویرایش انسانی
   • نمایش تصویر بزرگ‌نمایی‌شده در کنار متن صفحه/ترکیبی
   • ذخیره پیش‌نویس (PATCH /api/jobs/:id/ocr/) یا اجرای مجدد OCR
   • تأیید و شروع تحلیل (POST /api/jobs/:id/confirm-ocr/)
        │
        ▼
4. تحلیل هوش مصنوعی و پس‌پردازش
   • پنل عمومی: تفسیر بالینی LLM + نرمال‌سازی فاکتورها و برچسب‌ها
   • تریزومی/cfDNA: استخراج صرف داده + امتیازدهی قطعی سمت سرور
        │
        ▼
5. گزارش ساختاریافته  (ResultDetailScreen)
   • خلاصه، حلقه نمره سلامت، فاکتورهای تعاملی، جدول تریزومی، چاپ، بازویرایش OCR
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

── استک جایگزین/تولیدی (backend/) ──
Nginx :80 ──► Django/Gunicorn :8000 ──► PostgreSQL 16
          ──► Daphne :8001 (WS)   ──► Redis 7
          ──► Celery worker/beat  ──► MinIO (S3)
          ──► ocr-service :8866 (Granite Docling V2)
```

---

## 🧱 پشته فناوری

| لایه | فناوری |
| :--- | :--- |
| رابط کاربری | React 19، TypeScript، Vite 8، Tailwind CSS v4، `lucide-react`، `motion`، `sonner` |
| سرور اصلی | Node.js 20+، Express 4، `tsx`، `ws` (WebSocket)، `multer`، `dotenv` |
| استخراج متن | Granite Docling V2 (IBM، 258M/500M)، Azure Document Intelligence، Google Cloud Vision، PaddleOCR / EasyOCR (FastAPI)، Vision LLM |
| هوش مصنوعی | هر سرویس سازگار با OpenAI (`@google/genai` نیز در وابستگی‌ها موجود است) |
| بک‌اند مرجع | Django 5، Django REST، Celery + Celery Beat، Daphne/ASGI، PostgreSQL 16، Redis 7، MinIO |
| زیرساخت | Docker Compose، Nginx، اسکریپت‌های نصب آفلاین (bash/PowerShell) |
| فونت‌ها | Vazirmatn (فارسی) و JetBrains Mono |

---

## 📁 ساختار پروژه

```text
.
├── index.html                  # ورودی HTML راست‌به‌چپ فارسی (Vazirmatn + JetBrains Mono)
├── package.json                # اسکریپت‌ها و وابستگی‌های Node/Express/React
├── server.ts                   # سرور اصلی Express + Vite + WebSocket (پورت 3000)
├── Dockerfile.web              # ساخت چندمرحله‌ای SPA + Nginx برای استقرار
├── server/
│   ├── store.ts                # ذخیره‌سازی فایل‌محور کارها و بارگذاری‌ها (data/jobs.json)
│   ├── settingsStore.ts        # تنظیمات و قالب پرامپت‌ها (data/settings.json)
│   ├── ocrProviders.ts         # کلاینت‌های Azure، Google Vision، محلی و Vision LLM
│   ├── pipeline.ts             # خط OCR → ocr_review → تحلیل و امتیازدهی تریزومی
│   ├── authStore.ts            # کاربران، نقش‌ها، JWT، پلن‌های اعتبار
│   ├── logStore.ts             # لاگ‌های تشخیصی سیستم
│   └── seedData.ts             # داده اولیه
├── src/
│   ├── App.tsx                 # پوسته اصلی، مسیریابی، WebSocket و Toaster
│   ├── types/lab.ts            # اینترفیس‌ها و دسته‌بندی‌ها
│   ├── hooks/                  # useJobSocket، useQueueSocket
│   ├── utils/                  # تاریخ شمسی و ساخت گزارش نمونه
│   └── components/             # Dashboard، AddLabResult، OcrExtraction، OcrReview،
│                               # AiAnalysis، ResultDetail، TrisomyPregnancy،
│                               # ProcessingQueue، AdminSettings، SetupWizard،
│                               # Auth، Billing، UsersManagement، SystemLogs …
├── backend/                    # استک اختیاری Django 5 + Celery + OCR
│   ├── docker-compose.yml      # Postgres، Redis، MinIO، Django، Daphne، Celery، ocr-service، Nginx
│   ├── docker-compose.offline.yml
│   ├── ocr_service/            # میکروسرویس FastAPI برای Granite Docling / PaddleOCR / EasyOCR
│   ├── labpoc/                 # تنظیمات پروژه جنگو
│   ├── analysis/               # مدل‌ها، مصرف‌کننده‌ها و تسک‌های Celery
│   └── licensing/              # اعتبارسنجی فایل مجوز و جریان لایسنس
├── scripts/                    # ساخت بسته آفلاین و نصب (bash + PowerShell)
├── docs/DEPLOYMENT_OFFLINE.md  # راهنمای کامل استقرار آفلاین
├── data/                       # (پویا) کارها، تنظیمات، تصاویر بارگذاری‌شده
└── public/                     # دارایی‌های استاتیک
```

---

## 🚀 راه‌اندازی سریع

### پیش‌نیازها
- **Node.js 20+** و `npm` (یا `bun` — فایل `bun.lock` موجود است)
- برای استک بک‌اند/آفلاین: **Docker** و **Docker Compose v2**
- برای OCR محلی بدون Docker: **Python 3.11**

### ۱) نصب وابستگی‌ها
```bash
npm install
# یا
bun install
```

### ۲) تنظیم متغیرهای محیطی
```bash
cp .env.example .env
```
سپس کلیدهای سرویس مدل زبانی و موتور(های) OCR مورد استفاده را در `.env` قرار دهید.

### ۳) اجرا در حالت توسعه
```bash
npm run dev
```
سرور روی `http://localhost:3000` با مسیرهای API، WebSocket و میان‌افزار Vite بالا می‌آید.

### ۴) ساخت و اجرا در محیط تولید
```bash
npm run build
NODE_ENV=production npm start
```

---

## 🔐 متغیرهای محیطی

نمونه‌ای از `.env`:

```env
# ── مدل زبانی ──────────────────────────────────────────────
OPENAI_API_KEY="sk-..."
# OPENROUTER_API_KEY="sk-or-..."
# LLM_BASE_URL="http://localhost:20128/v1"
# LLM_API_KEY="local-key"
# LLM_MODEL="your-model-name"
# LLM_MAX_TOKENS="4096"

# ── موتورهای OCR ────────────────────────────────────────────
# AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT="https://<resource>.cognitiveservices.azure.com"
# AZURE_DOCUMENT_INTELLIGENCE_KEY="..."
# GOOGLE_CLOUD_VISION_API_KEY="..."
# LOCAL_OCR_URL="http://localhost:8866/ocr"
# LOCAL_OCR_API_KEY="توکن-اختیاری"

# ── احراز هویت و اپراتور ───────────────────────────────────
# OPERATOR_USERNAME="root"
# OPERATOR_PASSCODE=""          # خالی بگذارید تا راه‌انداز اولیه فعال شود
# SESSION_SECRET="..."
# GEMINI_API_KEY="..."
```

> نکته: کلیدهای نمونه در `.env.example` تعریف شده‌اند؛ `.env` را هرگز در مخزن قرار ندهید.

---

## 🔎 راه‌اندازی موتور OCR

در برنامه به **تنظیمات سیستم → موتور OCR** بروید و موتور مورد نظر را انتخاب و تست کنید.

### ۱) Granite Docling V2 (پیش‌فرض، محلی)
مدل به‌صورت محلی روی سرور اجرا می‌شود و خروجی Markdown ساختاریافته می‌دهد.

**با Docker:**
```bash
cd backend
docker compose up -d --build ocr-service
```
**اجرای مستقیم با Python 3.11:**
```bash
# کتابخانه‌های سیستمی (Ubuntu/Debian)
sudo apt-get update && sudo apt-get install -y libgl1 libglib2.0-0 libgomp1

cd backend/ocr_service
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export LOCAL_OCR_API_KEY="توکن-اختیاری"
uvicorn app:app --host 0.0.0.0 --port 8866
```
برای شتاب GPU، نسخه سازگار `torch` و `paddlepaddle-gpu` را نصب کنید. مدل‌ها در اولین اجرا در `~/.cache/huggingface` (یا `~/.paddleocr` برای PaddleOCR) دانلود می‌شوند. در استقرار آفلاین، `HF_HUB_OFFLINE=1` و `TRANSFORMERS_OFFLINE=1` را تنظیم کنید.

بررسی سلامت سرویس:
```bash
curl http://localhost:8866/health
# {"ok": true, "engines": {"granite_docling_v2_500m": true, ...}}
```
سپس در **تنظیمات → موتور OCR**: گزینه **Granite Docling V2** را انتخاب کنید، Endpoint را `http://localhost:8866/ocr` بگذارید و **تست موتور OCR** را بزنید.

### ۲) Azure Document Intelligence
- `AZURE_DOCUMENT_INTELLIGENCE_KEY` را روی سرور Node تنظیم کنید.
- در تنظیمات، Endpoint منبع Azure را وارد کنید، `prebuilt-layout` (توصیه‌شده برای جدول‌ها) و قالب خروجی `markdown` را برگزینید، تست و ذخیره کنید.

### ۳) Google Cloud Vision
- `GOOGLE_CLOUD_VISION_API_KEY` را روی سرور Node تنظیم کنید.
- در تنظیمات، `DOCUMENT_TEXT_DETECTION` را انتخاب کنید، زبان‌ها را `fa, en` بگذارید و **Y/X Alignment** را فعال کنید تا ستون‌های جدول آزمایش حفظ شوند.

### ۴) Vision LLM
- به کلید OCR جداگانه نیاز ندارد؛ از مدل چندوجهی (`ocrModel`) و ارائه‌دهنده تعیین‌شده در **تنظیمات → مدل و API** استفاده می‌کند.

---

## 🧠 اتصال به مدل زبانی (LLM)

در **تنظیمات → مدل و API** یکی از حالت‌های زیر را انتخاب کنید:

| گزینه | توضیح |
| :--- | :--- |
| سرور محلی / اختصاصی | vLLM، Ollama، LiteLLM یا هر سرویس سازگار با OpenAI (`LLM_BASE_URL` + `LLM_MODEL`) |
| OpenAI API | سرویس رسمی OpenAI |
| OpenRouter | دسترسی یکپارچه به مدل‌های متنوع ابری |

فیلدهای `Base URL`، مدل بینایی، مدل تحلیل، دما و مهلت پاسخ قابل تنظیم‌اند و دکمه **تست اتصال** مسیر `/models` را بررسی می‌کند. کلیدها فقط از متغیرهای محیطی سرور خوانده می‌شوند.

---

## 👤 احراز هویت، نقش‌ها و راه‌انداز اولیه

- **نقش‌ها**: `operator` (مدیر/اپراتور) و `patient` (بیمار). ثبت‌نام عمومی همیشه با نقش بیمار انجام می‌شود.
- **راه‌انداز اولیه (Setup Wizard)** در اولین اجرا:
  1. بررسی سرور
  2. ایجاد یا ورود حساب اپراتور اصلی
  3. انتخاب/دانلود مدل OCR
  4. اتصال به سرویس LLM
  5. پایان راه‌اندازی و ذخیره تنظیمات بالینی
- اگر `OPERATOR_PASSCODE` را در `.env` تعیین کنید، ورود اپراتور دقیقاً با همان کد تأیید می‌شود؛ در غیر این صورت راه‌انداز اولیه از شما ساخت اپراتور را می‌خواهد.
- توکن‌ها با JWT صادر می‌شوند (`/api/auth/login/`, `refresh/`, `me/`, `logout/`).

---

## 💳 اعتبار، اشتراک و مدیریت کاربران

| پلن | قیمت (تومان) | اعتبار | مدت |
| :--- | ---: | ---: | :--- |
| تحلیل تک‌آزمایش | ۸۹٬۰۰۰ | ۱ تحلیل | — |
| بسته ۵ آزمایش (پیشنهادی) | ۲۹۰٬۰۰۰ | ۵ تحلیل | ۹۰ روز |
| اشتراک ماهانه نامحدود | ۴۹۰٬۰۰۰ | نامحدود | ۳۰ روز |

- اپراتور از مصرف نامحدود معاف است.
- مسیرهای `/api/billing/plans/`، `/api/billing/history/`، `/api/billing/checkout/` برای پلن‌ها، تاریخچه و خرید.
- اپراتور از `/api/users/` کاربر می‌سازد و با `/api/users/:id/credits/` اعتبار اهدا می‌کند.

---

## 📝 قالب‌های پرامپت و متغیرها

در **تنظیمات → پرامپت‌ها** دو قالب مستقل قابل ویرایش است:

**پنل عمومی آزمایش**
- `{{TITLE}}` — عنوان کار
- `{{CATEGORY}}` — دسته‌بندی انتخاب‌شده
- `{{CATEGORIES_LIST}}` — دسته‌های مجاز سیستم
- `{{PATIENT_INFO}}` — اطلاعات بالینی اختیاری بیمار
- `{{LAB_TEXT}}` — متن تأییدشده OCR

**غربالگری تریزومی / cfDNA**
- `{{TITLE}}` — عنوان کار
- `{{TRISOMY_TYPE}}` — نوع غربالگری انتخاب‌شده
- `{{OCR_TEXT}}` — متن تأییدشده OCR

دکمه‌های **بازگردانی به پیش‌فرض** برای هر قالب (`reset-prompt/`، `reset-trisomy-prompt/`) موجود است.

---

## 🔌 مرجع API و WebSocket

### مسیرهای REST (`server.ts`)

**احراز هویت**
| متد | مسیر | کاربرد |
| :--- | :--- | :--- |
| `GET` | `/api/auth/status/` | وضعیت پیکربندی اپراتور |
| `POST` | `/api/auth/bootstrap-operator/` | ایجاد اپراتور اصلی |
| `POST` | `/api/auth/register/` | ثبت‌نام کاربر (نقش بیمار) |
| `POST` | `/api/auth/login/` | ورود و دریافت توکن |
| `POST` | `/api/auth/refresh/` | تازه‌سازی توکن |
| `GET` | `/api/auth/me/` | کاربر فعلی |
| `POST` | `/api/auth/logout/` | خروج |

**کارها و OCR**
| متد | مسیر | کاربرد |
| :--- | :--- | :--- |
| `GET` | `/api/jobs/` | فهرست صفحه‌بندی‌شده کارها (`?page=1&page_size=20`) |
| `POST` | `/api/jobs/` | بارگذاری تا ۲۰ تصویر برگه (`multipart/form-data`) و شروع OCR |
| `GET` | `/api/jobs/:id/` | جزئیات یک کار |
| `DELETE` | `/api/jobs/:id/` | حذف کار |
| `PATCH` | `/api/jobs/:id/ocr/` | ذخیره پیش‌نویس OCR بدون شروع تحلیل |
| `POST` | `/api/jobs/:id/confirm-ocr/` | ذخیره متن ویرایش‌شده و شروع تحلیل |
| `POST` | `/api/jobs/:id/retry/` | اجرای مجدد کل خط (`{"mode":"ai_only"}` برای فقط تحلیل) |
| `GET` | `/api/uploads/:filename` | دریافت تصویر صفحه (با کنترل دسترسی) |

**تنظیمات، کاربران، اعتبار و لاگ**
| متد | مسیر | کاربرد |
| :--- | :--- | :--- |
| `GET` / `PUT` | `/api/settings/` | خواندن/به‌روزرسانی تنظیمات OCR/LLM و پرامپت‌ها |
| `POST` | `/api/settings/test/` | تست اتصال LLM (`/models`) |
| `POST` | `/api/settings/test-ocr/` | تست اتصال موتور OCR فعال |
| `POST` | `/api/settings/reset-prompt/` | بازگردانی پرامپت عمومی |
| `POST` | `/api/settings/reset-trisomy-prompt/` | بازگردانی پرامپت تریزومی |
| `GET` | `/api/setup/status/` | وضعیت راه‌انداز اولیه |
| `GET` / `POST` | `/api/setup/ocr-model/status/`، `.../download/` | وضعیت و دانلود مدل OCR |
| `GET` / `POST` | `/api/setup/ocr-torch/status/`، `.../install/` | وضعیت و نصب PyTorch |
| `POST` | `/api/setup/complete/` | پایان راه‌انداز |
| `GET` / `POST` | `/api/billing/plans/`، `history/`، `checkout/` | پلن‌ها، تاریخچه و خرید |
| `GET` / `POST` | `/api/users/` | فهرست و ایجاد کاربر (اپراتور) |
| `POST` | `/api/users/:id/credits/` | اعطای اعتبار (اپراتور) |
| `GET` / `DELETE` | `/api/logs/` | خواندن/پاک‌سازی لاگ‌های سیستم (اپراتور) |

### WebSocket
- `/ws/job/:id/` — رویدادهای `job:snapshot`، `ocr:page_started`، `ocr:page_completed`، `ocr:page_skipped`، `ocr:review_ready`، `ai:step`، `job:done`، `job:failed`.
- `/ws/queue/` — `queue:snapshot` و به‌روزرسانی زنده صف پردازش و نشان‌ها.

---

## 🛠️ اسکریپت‌های پروژه

| دستور | توضیح |
| :--- | :--- |
| `npm run dev` | اجرای سرور Express + Vite در حالت توسعه (پورت ۳۰۰۰) |
| `npm run build` | ساخت بسته کلاینت در `dist/` |
| `npm start` | اجرای سرور تولیدی (`tsx server.ts`) |
| `npm run lint` | بررسی نوع‌ها با TypeScript (`tsc --noEmit`) |
| `npm run clean` | حذف `dist` و `server.js` |
| `./scripts/build-offline-bundle.sh` | ساخت بسته آفلاین کامل برای کلینیک |
| `./scripts/install-offline.sh` | نصب بسته آفلاین روی سرور کلینیک (پشتیبانی از `--overwrite-model`) |

---

## 📦 استقرار آفلاین در کلینیک

بسته آفلاین برای دستگاه‌های **بدون اینترنت** طراحی شده است. جزئیات در [`docs/DEPLOYMENT_OFFLINE.md`](docs/DEPLOYMENT_OFFLINE.md) آمده است.

### ساخت بسته (ماشین دارای اینترنت)
```bash
chmod +x scripts/build-offline-bundle.sh scripts/install-offline.sh
./scripts/build-offline-bundle.sh
```
خروجی: `dist-offline/labpoc-offline-bundle.zip` شامل تصاویر Docker (`labpoc-backend`, `labpoc-ocr-service`, `labpoc-web`, PostgreSQL، Redis، MinIO)، وزن‌های مدل Granite Docling V2، فایل‌های Compose، پیکربندی Nginx و نصاب‌ها.

### نصب (ماشین کلینیک)
```bash
./scripts/install-offline.sh
# ویندوز: powershell -ExecutionPolicy Bypass -File scripts\install-offline.ps1
```
نصب‌کننده `.env` را از `.env.clinic.example` می‌سازد، `DJANGO_SECRET_KEY` تصادفی تولید می‌کند و استک را با `docker compose` بالا می‌آورد.

### نکات مهم `.env` در کلینیک
- `POSTGRES_PASSWORD` و `MINIO_SECRET_KEY` را قبل از اولین اجرا تغییر دهید.
- نام سرویس‌ها باید نام سرویس Docker باشد: `POSTGRES_HOST=postgres`، `REDIS_URL=redis://redis:6379/0`، `MINIO_ENDPOINT=http://minio:9000`، `LOCAL_OCR_URL=http://ocr-service:8866/ocr`.
- پرچم‌های آفلاین: `HF_HUB_OFFLINE=1` و `TRANSFORMERS_OFFLINE=1`.
- اگر LLM روی خود ماشین کلینیک است: `LLM_BASE_URL=http://host.docker.internal:<PORT>/v1`.
- `OPERATOR_PASSCODE` را خالی بگذارید تا راه‌انداز اولیه فعال شود.
- در صورت دسترسی کارکنان از رایانه‌های دیگر، IP شبکه کلینیک را به `CORS_ALLOWED_ORIGINS` و `CSRF_TRUSTED_ORIGINS` اضافه کنید.

### سرویس‌های Docker
`postgres` (دیتابیس و تنظیمات)، `redis` (صف و WebSocket)، `minio` (ذخیره تصاویر گزارش‌ها در سطل `labpoc-reports`)، `django-wsgi` (Gunicorn :8000)، `daphne-asgi` (:8001)، `celery-worker` + `celery-beat` (پردازش پس‌زمینه و پاک‌سازی دوره‌ای)، `ocr-service` (:8866)، `nginx` (:80 — سرویس SPA و پروکسی `/api/`، `/admin/`، `/static/`، `/ws/`).

> تفاوت با نسخه Express: در بک‌اند Django، تسک Celery خط OCR → LLM را خودکار و بدون توقف بازبینی انسانی اجرا می‌کند؛ جریان تعاملی `ocr_review` و تنظیمات زنده در `server.ts` پیاده‌سازی شده‌اند.

---

## 🩹 عیب‌یابی

| مشکل | راه‌حل |
| :--- | :--- |
| خطای «سرویس OCR در دسترس نیست» | مقدار `LOCAL_OCR_URL` و `docker compose ps` را بررسی کنید؛ `/health` سرویس باید `ok: true` برگرداند. |
| خطای DNS/timeout در کلینیک آفلاین | `HF_HUB_OFFLINE=1` و `TRANSFORMERS_OFFLINE=1` را تنظیم کنید و از دسترس بودن `ocr-service` مطمئن شوید. |
| خطای اتصال LLM | در تنظیمات → مدل و API، Base URL و مدل را بازبینی و **تست اتصال** را بزنید؛ کلید باید در `.env` سرور باشد نه رابط کاربری. |
| داده OCR جدول‌ها به‌هم ریخته است | در Google Vision گزینه Y/X Alignment را فعال کنید یا از Azure `prebuilt-layout` / Granite Docling استفاده کنید. |
| ورود اپراتور ناموفق است | اگر `OPERATOR_PASSCODE` خالی است، از راه‌انداز اولیه برای ساخت اپراتور استفاده کنید؛ در غیر این صورت کد را با `.env` تطبیق دهید. |
| نیاز به بازویرایش متن OCR پس از تحلیل | از گزارش تکمیل‌شده دکمه بازبینی OCR را بزنید یا `POST /api/jobs/:id/retry/` با `{"mode":"ai_only"}` اجرا کنید. |

---

## ⚠️ سلب مسئولیت پزشکی

خروجی‌های LabPoc **صرفاً جنبه اطلاع‌رسانی و کمکی دارند** و جایگزین تشخیص، درمان یا مشاوره پزشک متخصص نیستند. تفسیر نتایج آزمایش و تصمیم‌گیری بالینی — به‌ویژه در غربالگری‌های بارداری و تریزومی — باید توسط پزشک انجام شود. در گزارش‌های تریزومی، سلب مسئولیت به‌صورت خودکار درج می‌شود.

---

## 📄 مجوز

این نرم‌افزار تحت **مجوز اختصاصی** عرضه می‌شود و استفاده از آن تابع شرایط مجوز صادرشده (فایل امضاشده `license/license.json` با `install_id`، دوره آزمایشی و سقف زمانی) است. برای دریافت مجوز یا هماهنگی استقرار با نگه‌دارنده مخزن تماس بگیرید.

<div align="center">

**ساخته‌شده برای آزمایشگاه‌ها و کلینیک‌های فارسی‌زبان** 🩺

[گزارش خطا](https://github.com/amirrezesf/LabPoc/issues) · [درخواست قابلیت](https://github.com/amirrezesf/LabPoc/issues) · [مخزن پروژه](https://github.com/amirrezesf/LabPoc)

</div>
