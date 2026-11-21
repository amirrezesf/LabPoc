import os
from dotenv import load_dotenv
from celery import Celery

load_dotenv()

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "labpoc.settings")

app = Celery("labpoc")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()
