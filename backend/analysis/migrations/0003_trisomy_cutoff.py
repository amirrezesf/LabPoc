from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("analysis", "0002_auth_billing_settings"),
    ]

    operations = [
        migrations.AddField(
            model_name="llmpromptconfig",
            name="trisomy_high_risk_cutoff",
            field=models.PositiveSmallIntegerField(default=100),
        ),
    ]
