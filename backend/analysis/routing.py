from django.urls import re_path
from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter

# Import the consumer at module level to avoid early import issues
def get_websocket_urlpatterns():
    from .consumers import JobProgressConsumer
    return [
        re_path(r"^ws/job/(?P<job_id>[^/]+)/$", JobProgressConsumer.as_asgi()),
    ]

websocket_urlpatterns = get_websocket_urlpatterns()
