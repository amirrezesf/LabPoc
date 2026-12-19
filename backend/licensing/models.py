from django.db import models


class FirstRun(models.Model):
    """Single-row table recording the UTC timestamp of first valid license run."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    first_run_at = models.DateTimeField()

    class Meta:
        db_table = "licensing_firstrun"
        verbose_name = "First Run Timestamp"
        verbose_name_plural = "First Run Timestamp"

    def __str__(self) -> str:
        return f"FirstRun(first_run_at={self.first_run_at.isoformat()})"
