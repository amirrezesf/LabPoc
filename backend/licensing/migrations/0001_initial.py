from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name="FirstRun",
            fields=[
                (
                    "id",
                    models.PositiveSmallIntegerField(
                        default=1, editable=False, primary_key=True, serialize=False
                    ),
                ),
                ("first_run_at", models.DateTimeField()),
            ],
            options={
                "verbose_name": "First Run Timestamp",
                "verbose_name_plural": "First Run Timestamp",
                "db_table": "licensing_firstrun",
            },
        ),
    ]
