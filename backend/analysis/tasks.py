import base64
import io
import json
import os
import time
import urllib.request
from datetime import timedelta
from asgiref.sync import async_to_sync
from celery import shared_task
from channels.layers import get_channel_layer
from django.conf import settings
from django.utils import timezone
from openai import OpenAI
from PIL import Image, ImageFilter, ImageStat
import pytesseract

from .models import (
    DEFAULT_GENERAL_LAB_PROMPT,
    DEFAULT_TRISOMY_PROMPT,
    AnalysisJob,
    AuditEvent,
    LlmPromptConfig,
)
from .serializers import AnalysisJobDetailSerializer
from .storage import download_report_image


def _render_general_prompt(template: str, job: AnalysisJob, combined_ocr: str) -> str:
    categories_list = "، ".join(choice[0] for choice in AnalysisJob.Category.choices)
    patient_info = (job.patient_context or "").strip() or "Not provided"
    has_patient_placeholder = "{{PATIENT_INFO}}" in template

    rendered = (
        template.replace("{{TITLE}}", job.title)
        .replace("{{CATEGORY}}", job.category)
        .replace("{{CATEGORIES_LIST}}", categories_list)
        .replace("{{PATIENT_INFO}}", patient_info)
    )
    if not has_patient_placeholder and (job.patient_context or "").strip():
        rendered = f"{rendered.strip()}\n\nPATIENT INFO:\n{patient_info}"

    if "{{LAB_TEXT}}" in rendered:
        return rendered.replace("{{LAB_TEXT}}", combined_ocr)
    return f"{rendered.strip()}\n\nLAB TEXT:\n{combined_ocr}\n\nReturn only JSON."


def _render_trisomy_prompt(template: str, job: AnalysisJob, combined_ocr: str) -> str:
    rendered = (
        template.replace("{{TITLE}}", job.title)
        .replace("{{TRISOMY_TYPE}}", "غربالگری بارداری و تریزومی (cfDNA / NIPT)")
    )
    if "{{OCR_TEXT}}" in rendered:
        return rendered.replace("{{OCR_TEXT}}", combined_ocr)
    return f"{rendered.strip()}\n\n<ocr_text>\n{combined_ocr}\n</ocr_text>"


def _broadcast(job: AnalysisJob, event_type: str, message: str = "") -> None:
    channel_layer = get_channel_layer()
    payload = {
        "type": event_type,
        "job": AnalysisJobDetailSerializer(job).data,
    }
    if message:
        payload["message"] = message
    async_to_sync(channel_layer.group_send)(
        f"job_{job.id}",
        {"type": "job_update", "payload": payload},
    )


def _check_image_sharpness(img: Image.Image) -> float:
    gray = img.convert("L")
    edges = gray.filter(ImageFilter.FIND_EDGES)
    stat = ImageStat.Stat(edges)
    return float(stat.stddev[0])


def _extract_ocr_with_engine(raw_bytes: bytes, active_config: LlmPromptConfig | None) -> str:
    engine = active_config.ocr_engine if active_config else LlmPromptConfig.OcrEngine.VISION_LLM
    b64 = base64.b64encode(raw_bytes).decode("ascii")

    if engine == LlmPromptConfig.OcrEngine.AZURE_DOC_INTEL:
        endpoint = (
            (active_config.azure_doc_endpoint if active_config else "")
            or os.getenv("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", "")
        ).rstrip("/")
        api_key = os.getenv("AZURE_DOCUMENT_INTELLIGENCE_KEY", "").strip()
        model_id = (active_config.azure_doc_model_id if active_config else "prebuilt-layout") or "prebuilt-layout"
        submit_url = f"{endpoint}/documentintelligence/documentModels/{model_id}:analyze?api-version=2024-11-30&outputContentFormat=markdown"
        req = urllib.request.Request(
            submit_url,
            data=json.dumps({"base64Source": b64}).encode("utf-8"),
            headers={"Content-Type": "application/json", "Ocp-Apim-Subscription-Key": api_key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            op_loc = resp.headers.get("operation-location")
        for _ in range(60):
            time.sleep(0.8)
            poll_req = urllib.request.Request(op_loc, headers={"Ocp-Apim-Subscription-Key": api_key})
            with urllib.request.urlopen(poll_req, timeout=30) as poll_resp:
                poll_data = json.loads(poll_resp.read().decode("utf-8"))
            if poll_data.get("status") == "succeeded":
                return (poll_data.get("analyzeResult") or {}).get("content", "").strip()
            if poll_data.get("status") == "failed":
                raise RuntimeError("Azure Document Intelligence OCR failed")
        raise TimeoutError("Azure OCR polling timed out")

    if engine == LlmPromptConfig.OcrEngine.GOOGLE_VISION:
        api_key = os.getenv("GOOGLE_CLOUD_VISION_API_KEY", "").strip()
        feature = (active_config.google_vision_feature if active_config else "DOCUMENT_TEXT_DETECTION") or "DOCUMENT_TEXT_DETECTION"
        hints = [h.strip() for h in ((active_config.google_vision_language_hints if active_config else "fa, en").split(",")) if h.strip()]
        payload = {
            "requests": [{
                "image": {"content": b64},
                "features": [{"type": feature}],
                "imageContext": {"languageHints": hints},
            }]
        }
        req = urllib.request.Request(
            "https://vision.googleapis.com/v1/images:annotate",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Goog-Api-Key": api_key},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        first = (data.get("responses") or [{}])[0]
        return ((first.get("fullTextAnnotation") or {}).get("text") or "").strip()

    if engine == LlmPromptConfig.OcrEngine.PADDLE_EASY_OCR:
        url = (active_config.local_ocr_url if active_config else "") or os.getenv("LOCAL_OCR_URL", "http://ocr-service:8866/ocr")
        local_engine = (active_config.local_ocr_engine if active_config else "paddleocr") or "paddleocr"
        langs = [l.strip() for l in ((active_config.local_ocr_languages if active_config else "fa,en").split(",")) if l.strip()]
        req = urllib.request.Request(
            url,
            data=json.dumps({"image_base64": b64, "engine": local_engine, "languages": langs, "use_table_structure": True, "reconstruct_lines": True}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return str(data.get("extracted_text") or data.get("text") or "").strip()

    img = Image.open(io.BytesIO(raw_bytes))
    return pytesseract.image_to_string(img, lang="fas+eng").strip()


@shared_task(bind=True, max_retries=2)
def process_lab_report_job(self, job_id: str) -> None:
    job = AnalysisJob.objects.get(id=job_id)
    job.status = AnalysisJob.Status.PROCESSING
    job.stage = "ocr"
    job.progress = 10
    job.error_message = ""
    job.save()
    _broadcast(job, "job:snapshot")

    try:
        active_config = LlmPromptConfig.objects.filter(is_active=True).order_by("-updated_at").first()
        extracted_pages: list[str] = []
        pages_meta = list(job.pages_meta or [])
        total = len(job.image_keys)

        for idx, key in enumerate(job.image_keys, start=1):
            job.current_page = idx
            job.progress = int(10 + ((idx - 1) / max(1, total)) * 20)
            job.save(update_fields=["current_page", "progress", "updated_at"])
            _broadcast(job, "ocr:page_started", f"صفحه {idx} از {total} — در حال استخراج متن...")

            raw_bytes = download_report_image(key)
            img = Image.open(io.BytesIO(raw_bytes))
            sharpness = _check_image_sharpness(img)

            if sharpness < 8.0:
                if idx - 1 < len(pages_meta):
                    pages_meta[idx - 1]["status"] = "skipped"
                    pages_meta[idx - 1]["skipReasonFa"] = "تصویر تار یا غیرقابل خواندن است."
                job.pages_meta = pages_meta
                job.save(update_fields=["pages_meta", "updated_at"])
                _broadcast(job, "ocr:page_skipped", "تصویر تار است و نادیده گرفته شد.")
                continue

            text = _extract_ocr_with_engine(raw_bytes, active_config)
            if len(text) < 25:
                if idx - 1 < len(pages_meta):
                    pages_meta[idx - 1]["status"] = "skipped"
                    pages_meta[idx - 1]["skipReasonFa"] = "متن آزمایش معتبری در تصویر یافت نشد."
                job.pages_meta = pages_meta
                job.save(update_fields=["pages_meta", "updated_at"])
                _broadcast(job, "ocr:page_skipped", "صفحه غیرآزمایشگاهی نادیده گرفته شد.")
                continue

            extracted_pages.append(f"--- صفحه {idx} ---\n{text}")
            if idx - 1 < len(pages_meta):
                pages_meta[idx - 1]["status"] = "extracted"
            job.pages_meta = pages_meta
            job.progress = int(10 + (idx / max(1, total)) * 20)
            job.save(update_fields=["pages_meta", "progress", "updated_at"])
            _broadcast(job, "ocr:page_completed")

        if not extracted_pages:
            raise ValueError("هیچ صفحه معتبر آزمایشگاهی برای تحلیل یافت نشد.")

        combined_ocr = "\n\n".join(extracted_pages)
        job.ocr_text = combined_ocr
        job.stage = "ai_validating"
        job.progress = 60
        job.save(update_fields=["ocr_text", "stage", "progress", "updated_at"])
        _broadcast(job, "ai:step", "اعتبارسنجی داده‌ها و تطبیق محدوده مرجع...")

        base_url = (active_config.base_url if active_config and active_config.base_url else settings.LLM_BASE_URL)
        model_name = (active_config.model_name if active_config and active_config.model_name else settings.LLM_MODEL)
        temperature = active_config.temperature if active_config else 0.2
        is_trisomy = job.category == AnalysisJob.Category.TRISOMY_PREGNANCY
        if is_trisomy:
            prompt_template = (
                active_config.trisomy_prompt
                if active_config and active_config.trisomy_prompt.strip()
                else DEFAULT_TRISOMY_PROMPT
            )
            rendered_prompt = _render_trisomy_prompt(prompt_template, job, combined_ocr)
        else:
            prompt_template = (
                active_config.general_prompt
                if active_config and active_config.general_prompt.strip()
                else DEFAULT_GENERAL_LAB_PROMPT
            )
            rendered_prompt = _render_general_prompt(prompt_template, job, combined_ocr)

        client = OpenAI(base_url=base_url, api_key=settings.LLM_API_KEY)
        job.stage = "ai_insights"
        job.progress = 85
        job.save(update_fields=["stage", "progress", "updated_at"])
        _broadcast(job, "ai:step", "تولید تحلیل هوشمند به زبان فارسی...")

        completion = client.chat.completions.create(
            model=model_name,
            temperature=temperature,
            messages=[
                {
                    "role": "system",
                    "content": "Return ONLY valid JSON matching the requested schema.",
                },
                {"role": "user", "content": rendered_prompt},
            ],
            response_format={"type": "json_object"},
        )

        result_json = json.loads(completion.choices[0].message.content)
        if is_trisomy:
            all_rows = list(result_json.get("main_results") or []) + list(result_json.get("additional_results") or [])
            high_count = sum(1 for r in all_rows if r.get("risk_category") == "high_risk")
            unclear_count = sum(1 for r in all_rows if r.get("risk_category") == "unclear")
            if high_count > 0:
                score, rating_label = 2, "ضعیف"
            elif unclear_count > 0 or result_json.get("unreadable_fields"):
                score, rating_label = 5, "متوسط"
            else:
                score, rating_label = 10, "عالی"
            result_json.setdefault("health_rating", {"score": score, "label": rating_label, "reasoning": ""})
        else:
            score = int(result_json.get("health_rating", {}).get("score", 5))

        job.ai_result = result_json
        job.dart_health_score = round(score / 2.0, 1)
        job.status = AnalysisJob.Status.DONE
        job.stage = "done"
        job.progress = 100
        job.save()

        AuditEvent.objects.create(job=job, event_type="job_completed", detail={"score": score})
        _broadcast(job, "job:done")

    except Exception as exc:
        job.status = AnalysisJob.Status.FAILED
        job.stage = "failed"
        job.error_message = str(exc)
        job.save()
        AuditEvent.objects.create(job=job, event_type="job_failed", detail={"error": str(exc)})
        _broadcast(job, "job:failed", str(exc))


@shared_task
def cleanup_stale_jobs() -> int:
    cutoff = timezone.now() - timedelta(hours=2)
    stale = AnalysisJob.objects.filter(
        status=AnalysisJob.Status.PROCESSING,
        updated_at__lt=cutoff,
    )
    count = stale.update(
        status=AnalysisJob.Status.FAILED,
        stage="failed",
        error_message="زمان مجاز پردازش به پایان رسید.",
    )
    return count
