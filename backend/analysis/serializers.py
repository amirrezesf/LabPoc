from rest_framework import serializers
from .models import AnalysisJob


class AnalysisJobListSerializer(serializers.ModelSerializer):
    class Meta:
        model = AnalysisJob
        fields = [
            "id",
            "title",
            "category",
            "status",
            "stage",
            "progress",
            "page_count",
            "ai_result",
            "dart_health_score",
            "error_message",
            "created_at",
            "updated_at",
        ]


class AnalysisJobDetailSerializer(serializers.ModelSerializer):
    class Meta:
        model = AnalysisJob
        fields = [
            "id",
            "title",
            "category",
            "status",
            "stage",
            "progress",
            "current_page",
            "page_count",
            "image_keys",
            "pages_meta",
            "ocr_text",
            "ai_result",
            "dart_health_score",
            "error_message",
            "created_at",
            "updated_at",
        ]
