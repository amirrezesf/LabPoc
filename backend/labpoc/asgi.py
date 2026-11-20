import os
from dotenv import load_dotenv
from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter
from django.core.asgi import get_asgi_application

load_dotenv()

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "labpoc.settings")

django_asgi_app = get_asgi_application()

# Lazy import to avoid AppRegistryNotReady
def get_websocket_application():
    from analysis.routing import websocket_urlpatterns
    return AuthMiddlewareStack(URLRouter(websocket_urlpatterns))

application = ProtocolTypeRouter(
    {
        "http": django_asgi_app,
        "websocket": get_websocket_application(),
    }
)
