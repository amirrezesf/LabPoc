from rest_framework import serializers
from .auth_utils import ensure_user_profile
from .models import AnalysisJob


def _build_pages(job: AnalysisJob) -> list[dict]:
    meta = job.pages_meta or []
    keys = job.image_keys or []
    pages: list[dict] = []

    if meta:
        for idx, item in enumerate(meta, start=1):
            page_num = int(item.get("pageNumber") or idx)
            key = str(item.get("key") or (keys[idx - 1] if idx - 1 < len(keys) else ""))
            filename = key.split("/")[-1] if key else f"page_{page_num}.jpg"
            pages.append(
                {
                    "pageNumber": page_num,
                    "filename": filename,
                    "mimeType": item.get("mimeType") or "image/jpeg",
                    "url": f"/api/uploads/{key}" if key else "",
                    "status": item.get("status") or "pending",
                    **(
                        {"qualityScore": item["qualityScore"]}
                        if "qualityScore" in item and item["qualityScore"] is not None
                        else {}
                    ),
                    **(
                        {"ocrText": item["ocrText"]}
                        if "ocrText" in item and item["ocrText"] is not None
                        else {}
                    ),
                    **(
                        {"skipReasonFa": item["skipReasonFa"]}
                        if item.get("skipReasonFa")
                        else {}
                    ),
                }
            )
        return pages

    for idx, key in enumerate(keys, start=1):
        filename = key.split("/")[-1] if key else f"page_{idx}.jpg"
        pages.append(
            {
                "pageNumber": idx,
                "filename": filename,
                "mimeType": "image/jpeg",
                "url": f"/api/uploads/{key}" if key else "",
                "status": "pending",
            }
        )
    return pages


class AnalysisJobListSerializer(serializers.ModelSerializer):
    owner_id = serializers.SerializerMethodField()
    owner_name = serializers.SerializerMethodField()
    pages = serializers.SerializerMethodField()

    class Meta:
        model = AnalysisJob
        fields = [
            "id",
            "title",
            "category",
            "category_auto",
            "trisomy_type",
            "owner_id",
            "owner_name",
            "billing_mode",
            "payment_amount_toman",
            "status",
            "stage",
            "progress",
            "current_page",
            "page_count",
            "pages",
            "ocr_text",
            "ocr_engine_label",
            "ai_result",
            "dart_health_score",
            "error_message",
            "created_at",
            "updated_at",
        ]

    def get_owner_id(self, obj: AnalysisJob) -> str | None:
        return str(obj.user_id) if obj.user_id else None

    def get_owner_name(self, obj: AnalysisJob) -> str | None:
        if not obj.user:
            return None
        profile = ensure_user_profile(obj.user)
        return profile.full_name or obj.user.username

    def get_pages(self, obj: AnalysisJob) -> list[dict]:
        return _build_pages(obj)


class AnalysisJobDetailSerializer(AnalysisJobListSerializer):
    class Meta(AnalysisJobListSerializer.Meta):
        fields = [
            "id",
            "title",
            "category",
            "category_auto",
            "trisomy_type",
            "patient_context",
            "owner_id",
            "owner_name",
            "billing_mode",
            "payment_amount_toman",
            "status",
            "stage",
            "progress",
            "current_page",
            "page_count",
            "image_keys",
            "pages_meta",
            "pages",
            "ocr_text",
            "ocr_engine_label",
            "ai_result",
            "dart_health_score",
            "error_message",
            "created_at",
            "updated_at",
        ]
