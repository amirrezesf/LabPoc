import io
import json
from datetime import timedelta
from asgiref.sync import async_to_sync
from celery import shared_task
from channels.layers import get_channel_layer
from django.conf import settings
from django.utils import timezone
from openai import OpenAI
from PIL import Image, ImageFilter, ImageStat
import pytesseract

from .models import AnalysisJob, AuditEvent
from .serializers import AnalysisJobDetailSerializer
from .storage import download_report_image

PERSIAN_SYSTEM_PROMPT = """شما یک دستیار پزشکی هوشمند متخصص تفسیر برگه‌های آزمایشگاه بالینی در ایران هستید.
فقط یک JSON معتبر مطابق ساختار زیر برگردانید و تمام توضیحات به زبان فارسی ساده و دقیق باشد:
{
  "test_type": "نوع آزمایش",
  "summary_fa": "خلاصه ۲ تا ۳ جمله‌ای به فارسی با اشاره به موارد غیرطبیعی",
  "health_rating": {
    "score": 1 تا 10,
    "label": "عالی | خوب | متوسط | ضعیف | بحرانی",
    "reasoning": "یک جمله توضیح امتیاز"
  },
  "tags": {"قند خون": "عالی", "کلیه": "متوسط"},
  "possible_reasons": ["دلیل ۱", "دلیل ۲", "دلیل ۳"],
  "factors": [
    {
      "name": "نام فاکتور مطابق برگه",
      "value": "مقدار",
      "unit": "واحد",
      "reference_range": "محدوده مرجع",
      "status": "نرمال | بالا | پایین | ناشناخت",
      "explanation_fa": "توضیح یک خطی ساده برای بیمار"
    }
  ]
}"""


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

            text = pytesseract.image_to_string(img, lang="fas+eng").strip()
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

        client = OpenAI(base_url=settings.LLM_BASE_URL, api_key=settings.LLM_API_KEY)
        job.stage = "ai_insights"
        job.progress = 85
        job.save(update_fields=["stage", "progress", "updated_at"])
        _broadcast(job, "ai:step", "تولید تحلیل هوشمند به زبان فارسی...")

        completion = client.chat.completions.create(
            model=settings.LLM_MODEL,
            messages=[
                {"role": "system", "content": PERSIAN_SYSTEM_PROMPT},
                {"role": "user", "content": f"عنوان: {job.title}\n\nمتن OCR:\n{combined_ocr}"},
            ],
            response_format={"type": "json_object"},
        )

        result_json = json.loads(completion.choices[0].message.content)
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
