from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("analysis", "0003_trisomy_cutoff"),
    ]

    operations = [
        migrations.AlterField(
            model_name="llmpromptconfig",
            name="ocr_engine",
            field=models.CharField(
                choices=[
                    ("azure_doc_intel", "Azure Document Intelligence"),
                    ("google_vision", "Google Cloud Vision"),
                    ("paddle_easy_ocr", "Granite Docling V2 500M (Self-Hosted)"),
                    ("vision_llm", "Vision LLM"),
                ],
                default="paddle_easy_ocr",
                max_length=32,
            ),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="setup_completed",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="llmpromptconfig",
            name="setup_completed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
