from django.urls import re_path
from . import consumers

websocket_urlpatterns = [
    re_path(r"^ws/job/(?P<job_id>[^/]+)/$", consumers.JobProgressConsumer.as_asgi()),
]
