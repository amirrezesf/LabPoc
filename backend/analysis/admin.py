from django.contrib import admin

from .models import (
    AnalysisJob,
    AuditEvent,
    LlmPromptConfig,
    PaymentRecord,
    UserProfile,
)


@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "full_name",
        "role",
        "active_plan",
        "analysis_credits",
        "unlimited_until",
        "is_primary_operator",
    )
    list_filter = ("role", "active_plan", "is_primary_operator")
    search_fields = ("user__username", "full_name", "phone")
    readonly_fields = ("created_at", "updated_at")


@admin.register(PaymentRecord)
class PaymentRecordAdmin(admin.ModelAdmin):
    list_display = (
        "reference_code",
        "user",
        "plan_title_fa",
        "amount_toman",
        "payment_method",
        "created_at",
    )
    list_filter = ("payment_method", "plan_id")
    search_fields = ("reference_code", "user__username", "plan_title_fa")
    readonly_fields = ("id", "created_at")


@admin.register(LlmPromptConfig)
class LlmPromptConfigAdmin(admin.ModelAdmin):
    list_display = (
        "name",
        "is_active",
        "ocr_engine",
        "provider",
        "model_name",
        "temperature",
        "updated_at",
    )
    list_filter = ("is_active", "ocr_engine", "provider")
    search_fields = ("name", "model_name", "base_url", "azure_doc_endpoint", "local_ocr_url")
    fieldsets = (
        (
            "موتور استخراج متن (OCR Engine)",
            {
                "fields": (
                    "ocr_engine",
                    "azure_doc_endpoint",
                    "azure_doc_model_id",
                    "google_vision_feature",
                    "google_vision_language_hints",
                    "local_ocr_engine",
                    "local_ocr_url",
                    "local_ocr_languages",
                )
            },
        ),
        (
            "اتصال سرویس LLM",
            {
                "fields": (
                    "name",
                    "is_active",
                    "provider",
                    "base_url",
                    "model_name",
                    "temperature",
                    "timeout_seconds",
                )
            },
        ),
        (
            "پرامپت تحلیل آزمایش‌های عمومی (غیرتریزومی)",
            {
                "description": "متغیرهای قابل استفاده: {{TITLE}}، {{CATEGORY}}، {{CATEGORIES_LIST}}، {{PATIENT_INFO}}، {{LAB_TEXT}}.",
                "fields": ("general_prompt",),
            },
        ),
        (
            "پرامپت استخراج گزارش غربالگری تریزومی (cfDNA)",
            {
                "description": "متغیرهای قابل استفاده: {{TITLE}}، {{TRISOMY_TYPE}}، {{OCR_TEXT}}.",
                "fields": ("trisomy_prompt",),
            },
        ),
    )


@admin.register(AnalysisJob)
class AnalysisJobAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "user",
        "category",
        "billing_mode",
        "status",
        "stage",
        "progress",
        "created_at",
    )
    list_filter = ("status", "category", "billing_mode")
    search_fields = ("title", "ocr_text", "user__username")
    readonly_fields = ("id", "created_at", "updated_at")


@admin.register(AuditEvent)
class AuditEventAdmin(admin.ModelAdmin):
    list_display = ("job", "event_type", "created_at")
    list_filter = ("event_type",)
    readonly_fields = ("created_at",)
