from django.urls import re_path


def get_websocket_urlpatterns():
    from .consumers import JobProgressConsumer, QueueConsumer

    return [
        re_path(r"^ws/queue/?$", QueueConsumer.as_asgi()),
        re_path(r"^ws/job/(?P<job_id>[^/]+)/?$", JobProgressConsumer.as_asgi()),
    ]


websocket_urlpatterns = get_websocket_urlpatterns()
