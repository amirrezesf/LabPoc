import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("analysis", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name="analysisjob",
            name="billing_mode",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="analysisjob",
            name="category_auto",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="analysisjob",
            name="ocr_engine_label",
            field=models.CharField(blank=True, default="", max_length=64),
        ),
        migrations.AddField(
            model_name="analysisjob",
            name="payment_amount_toman",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name="analysisjob",
            name="trisomy_type",
            field=models.CharField(blank=True, default="", max_length=128),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="api_key_env_var",
            field=models.CharField(default="LLM_API_KEY", max_length=64),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="azure_doc_api_version",
            field=models.CharField(default="2024-11-30", max_length=32),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="azure_doc_key_env_var",
            field=models.CharField(
                default="AZURE_DOCUMENT_INTELLIGENCE_KEY", max_length=64
            ),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="azure_doc_locale",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="azure_doc_output_format",
            field=models.CharField(default="markdown", max_length=16),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="google_vision_endpoint",
            field=models.URLField(
                blank=True,
                default="https://vision.googleapis.com/v1/images:annotate",
            ),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="google_vision_key_env_var",
            field=models.CharField(
                default="GOOGLE_CLOUD_VISION_API_KEY", max_length=64
            ),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="google_vision_reconstruct_lines",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="local_ocr_key_env_var",
            field=models.CharField(default="LOCAL_OCR_API_KEY", max_length=64),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="local_ocr_reconstruct_lines",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="local_ocr_use_gpu",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="local_ocr_use_table_structure",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="min_ocr_quality",
            field=models.PositiveSmallIntegerField(default=30),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="ocr_model",
            field=models.CharField(default="nmotron-opencode", max_length=128),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="skip_blurry_pages",
            field=models.BooleanField(default=True),
        ),
        migrations.CreateModel(
            name="PaymentRecord",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                ("plan_id", models.CharField(max_length=32)),
                ("plan_title_fa", models.CharField(max_length=255)),
                ("amount_toman", models.PositiveIntegerField(default=0)),
                ("credits_granted", models.PositiveIntegerField(default=0)),
                (
                    "payment_method",
                    models.CharField(
                        choices=[
                            ("online_gateway", "پرداخت آنلاین"),
                            ("clinic_counter", "ثبت در پذیرش کلینیک"),
                        ],
                        default="online_gateway",
                        max_length=32,
                    ),
                ),
                ("reference_code", models.CharField(db_index=True, max_length=64)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="payments",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "تراکنش پرداخت",
                "verbose_name_plural": "تراکنش‌های پرداخت",
                "ordering": ["-created_at"],
            },
        ),
        migrations.CreateModel(
            name="UserProfile",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "role",
                    models.CharField(
                        choices=[
                            ("operator", "اپراتور / منشی کلینیک"),
                            ("patient", "بیمار"),
                        ],
                        db_index=True,
                        default="patient",
                        max_length=20,
                    ),
                ),
                ("full_name", models.CharField(blank=True, default="", max_length=255)),
                ("phone", models.CharField(blank=True, default="", max_length=32)),
                ("is_primary_operator", models.BooleanField(default=False)),
                (
                    "active_plan",
                    models.CharField(
                        choices=[
                            ("none", "بدون طرح"),
                            ("pay_per_test", "تحلیل تک‌آزمایش"),
                            ("pack_5", "بسته ۵ آزمایش"),
                            ("monthly_unlimited", "اشتراک ماهانه نامحدود"),
                        ],
                        default="none",
                        max_length=32,
                    ),
                ),
                ("analysis_credits", models.PositiveIntegerField(default=0)),
                ("unlimited_until", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "user",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="profile",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "verbose_name": "پروفایل کاربر",
                "verbose_name_plural": "پروفایل‌های کاربران",
            },
        ),
    ]
