import logging
import uuid
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.response import Response

from .models import AnalysisJob, AuditEvent
from .serializers import AnalysisJobDetailSerializer, AnalysisJobListSerializer
from .storage import delete_report_objects, upload_report_image
from .tasks import process_lab_report_job

logger = logging.getLogger("analysis.views")


class AnalysisJobViewSet(viewsets.ModelViewSet):
    queryset = AnalysisJob.objects.all()
    parser_classes = [MultiPartParser, FormParser]

    def get_serializer_class(self):
        if self.action == "list":
            return AnalysisJobListSerializer
        return AnalysisJobDetailSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.user and self.request.user.is_authenticated:
            qs = qs.filter(user=self.request.user)
        category = self.request.query_params.get("category")
        if category and category in AnalysisJob.Category.values:
            qs = qs.filter(category=category)
        return qs

    def create(self, request, *args, **kwargs):
        title = str(request.data.get("title", "")).strip()
        raw_category = str(request.data.get("category", "")).strip()
        category = (
            raw_category
            if raw_category in AnalysisJob.Category.values
            else AnalysisJob.Category.FULL_CHECKUP
        )
        images = request.FILES.getlist("images")

        logger.info(
            "POST /api/jobs/ -> title=%r category=%s files=%d",
            title,
            category,
            len(images),
        )

        if not title:
            return Response(
                {"error": "عنوان آزمایش الزامی است."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not images:
            return Response(
                {"error": "حداقل یک تصویر از برگه آزمایش بارگذاری کنید."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        job = AnalysisJob.objects.create(
            user=request.user if request.user.is_authenticated else None,
            title=title,
            category=category,
            status=AnalysisJob.Status.PENDING,
            stage="queued",
            progress=5,
            page_count=len(images),
        )

        try:
            image_keys = []
            pages_meta = []
            for idx, img in enumerate(images, start=1):
                ext = img.name.split(".")[-1] if "." in img.name else "jpg"
                key = f"jobs/{job.id}/page_{idx}_{uuid.uuid4().hex[:8]}.{ext}"
                upload_report_image(img.file, key, img.content_type)
                image_keys.append(key)
                pages_meta.append({"pageNumber": idx, "key": key, "status": "pending"})

            job.image_keys = image_keys
            job.pages_meta = pages_meta
            job.save(update_fields=["image_keys", "pages_meta", "updated_at"])

            AuditEvent.objects.create(
                job=job,
                event_type="job_created",
                detail={"page_count": len(images)},
            )

            logger.info("[job=%s] Dispatching process_lab_report_job to Celery", job.id)
            process_lab_report_job.delay(str(job.id))
            return Response(
                {"job_id": str(job.id), "job": AnalysisJobDetailSerializer(job).data},
                status=status.HTTP_201_CREATED,
            )
        except Exception:
            logger.exception("[job=%s] Failed during job creation / storage upload / Celery dispatch", job.id)
            raise

    @action(detail=True, methods=["post"])
    def retry(self, request, pk=None):
        job = self.get_object()
        logger.info("[job=%s] POST /api/jobs/%s/retry/", job.id, job.id)
        job.status = AnalysisJob.Status.PENDING
        job.stage = "queued"
        job.progress = 5
        job.error_message = ""
        job.save(update_fields=["status", "stage", "progress", "error_message", "updated_at"])

        AuditEvent.objects.create(job=job, event_type="job_retried")
        try:
            process_lab_report_job.delay(str(job.id))
        except Exception:
            logger.exception("[job=%s] Failed to dispatch retry task to Celery", job.id)
            raise
        return Response({"status": "restarted", "job_id": str(job.id)})

    def destroy(self, request, *args, **kwargs):
        job = self.get_object()
        logger.info("[job=%s] DELETE /api/jobs/%s/ (keys=%d)", job.id, job.id, len(job.image_keys or []))
        try:
            delete_report_objects(job.image_keys or [])
        except Exception:
            logger.exception("[job=%s] Failed to delete report objects from storage", job.id)
            raise
        return super().destroy(request, *args, **kwargs)
