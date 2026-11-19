import uuid
from django.conf import settings
from django.db import models


class AnalysisJob(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "در انتظار"
        PROCESSING = "processing", "در حال پردازش"
        DONE = "done", "تکمیل‌شده"
        FAILED = "failed", "ناموفق"

    class Category(models.TextChoices):
        FULL_CHECKUP = "چک‌آپ کامل", "چک‌آپ کامل"
        TRISOMY_PREGNANCY = "غربالگری بارداری و تریزومی", "غربالگری بارداری و تریزومی"
        CBC = "آزمایش خون (CBC)", "آزمایش خون (CBC)"
        GLUCOSE = "قند و دیابت", "قند و دیابت"
        LIPIDS = "چربی خون و قلب", "چربی خون و قلب"
        LIVER = "کبد و گوارش", "کبد و گوارش"
        KIDNEY = "کلیه و مجاری ادراری", "کلیه و مجاری ادراری"
        THYROID = "تیروئید و هورمون‌ها", "تیروئید و هورمون‌ها"
        VITAMINS = "ویتامین‌ها و املاح", "ویتامین‌ها و املاح"
        OTHER = "سایر آزمایش‌ها", "سایر آزمایش‌ها"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="lab_jobs",
        null=True,
        blank=True,
    )
    title = models.CharField(max_length=255)
    category = models.CharField(
        max_length=64,
        choices=Category.choices,
        default=Category.FULL_CHECKUP,
        db_index=True,
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PENDING,
        db_index=True,
    )
    stage = models.CharField(max_length=40, default="queued")
    progress = models.PositiveSmallIntegerField(default=0)
    current_page = models.PositiveSmallIntegerField(default=0)
    image_keys = models.JSONField(default=list)
    pages_meta = models.JSONField(default=list)
    ocr_text = models.TextField(blank=True, default="")
    page_count = models.PositiveSmallIntegerField(default=0)
    ai_result = models.JSONField(null=True, blank=True)
    dart_health_score = models.FloatField(null=True, blank=True)
    error_message = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"


class AuditEvent(models.Model):
    job = models.ForeignKey(
        AnalysisJob,
        on_delete=models.CASCADE,
        related_name="audit_events",
    )
    event_type = models.CharField(max_length=64)
    detail = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
