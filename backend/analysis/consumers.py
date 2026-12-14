import asyncio
import json
from http.cookies import SimpleCookie

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.contrib.auth import get_user_model

from .auth_utils import ACCESS_COOKIE_NAME, get_user_role, verify_auth_token
from .models import AnalysisJob, UserProfile
from .serializers import AnalysisJobDetailSerializer, AnalysisJobListSerializer

User = get_user_model()


def _extract_cookie_access_token(scope) -> str:
    for header_name, header_val in scope.get("headers") or []:
        if header_name == b"cookie":
            jar = SimpleCookie()
            try:
                jar.load(header_val.decode("latin1"))
            except Exception:
                return ""
            morsel = jar.get(ACCESS_COOKIE_NAME)
            if morsel:
                return morsel.value
    return ""


class JobProgressConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.job_id = self.scope["url_route"]["kwargs"]["job_id"]
        self.group_name = f"job_{self.job_id}"
        self.authenticated = False
        self.joined_group = False
        self.user_id = None

        await self.accept()
        self.auth_timer = asyncio.create_task(self._enforce_auth_timeout())

    async def _enforce_auth_timeout(self):
        await asyncio.sleep(5)
        if not self.authenticated:
            await self.close(code=4001)

    async def disconnect(self, close_code):
        if hasattr(self, "auth_timer") and not self.auth_timer.done():
            self.auth_timer.cancel()
        if self.joined_group:
            await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def receive(self, text_data=None, bytes_data=None):
        if self.authenticated or not text_data:
            return
        try:
            payload = json.loads(text_data)
        except Exception:
            await self.close(code=4001)
            return

        raw_token = payload.get("token")
        token = (
            raw_token
            if isinstance(raw_token, str) and raw_token and raw_token != "cookie"
            else _extract_cookie_access_token(self.scope)
        )
        if payload.get("type") != "auth" or not token:
            await self.close(code=4001)
            return

        auth_res = await self.authenticate_for_job(token, self.job_id)
        status_code = auth_res["status"]
        if status_code == "invalid":
            await self.close(code=4001)
            return
        if status_code == "forbidden":
            await self.close(code=4003)
            return

        self.authenticated = True
        self.user_id = auth_res["user_id"]
        if hasattr(self, "auth_timer") and not self.auth_timer.done():
            self.auth_timer.cancel()

        await self.channel_layer.group_add(self.group_name, self.channel_name)
        self.joined_group = True

        if auth_res["snapshot"]:
            await self.send(
                text_data=json.dumps({"type": "job:snapshot", "job": auth_res["snapshot"]})
            )

    async def job_update(self, event):
        if not self.authenticated:
            return
        await self.send(text_data=json.dumps(event["payload"]))

    @database_sync_to_async
    def authenticate_for_job(self, token: str, job_id: str) -> dict:
        user = verify_auth_token(token)
        if not user:
            return {"status": "invalid", "user_id": None, "snapshot": None}

        role = get_user_role(user)
        try:
            job = AnalysisJob.objects.select_related("user", "user__profile").get(id=job_id)
        except AnalysisJob.DoesNotExist:
            return {"status": "ok", "user_id": str(user.id), "snapshot": None}

        if role != UserProfile.Role.OPERATOR and job.user_id != user.id:
            return {"status": "forbidden", "user_id": None, "snapshot": None}

        return {
            "status": "ok",
            "user_id": str(user.id),
            "snapshot": AnalysisJobDetailSerializer(job).data,
        }


class QueueConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.authenticated = False
        self.user_id = None
        self.group_names: list[str] = []

        await self.accept()
        self.auth_timer = asyncio.create_task(self._enforce_auth_timeout())

    async def _enforce_auth_timeout(self):
        await asyncio.sleep(5)
        if not self.authenticated:
            await self.close(code=4001)

    async def disconnect(self, close_code):
        if hasattr(self, "auth_timer") and not self.auth_timer.done():
            self.auth_timer.cancel()
        for grp in self.group_names:
            await self.channel_layer.group_discard(grp, self.channel_name)

    async def receive(self, text_data=None, bytes_data=None):
        if self.authenticated or not text_data:
            return
        try:
            payload = json.loads(text_data)
        except Exception:
            await self.close(code=4001)
            return

        raw_token = payload.get("token")
        token = (
            raw_token
            if isinstance(raw_token, str) and raw_token and raw_token != "cookie"
            else _extract_cookie_access_token(self.scope)
        )
        if payload.get("type") != "auth" or not token:
            await self.close(code=4001)
            return

        auth_res = await self.authenticate_for_queue(token)
        if not auth_res["ok"]:
            await self.close(code=4001)
            return

        self.authenticated = True
        self.user_id = auth_res["user_id"]
        if hasattr(self, "auth_timer") and not self.auth_timer.done():
            self.auth_timer.cancel()

        group_name = (
            "queue_operators"
            if auth_res["role"] == UserProfile.Role.OPERATOR
            else f"queue_user_{auth_res['user_id']}"
        )
        await self.channel_layer.group_add(group_name, self.channel_name)
        self.group_names.append(group_name)

        await self.send(
            text_data=json.dumps({"type": "queue:snapshot", "jobs": auth_res["jobs"]})
        )

    async def queue_refresh(self, event):
        if not self.authenticated or not self.user_id:
            return
        jobs = await self.load_queue_snapshot(self.user_id)
        await self.send(text_data=json.dumps({"type": "queue:snapshot", "jobs": jobs}))

    async def job_update(self, event):
        if not self.authenticated:
            return
        await self.send(text_data=json.dumps(event["payload"]))

    @database_sync_to_async
    def authenticate_for_queue(self, token: str) -> dict:
        user = verify_auth_token(token)
        if not user:
            return {"ok": False}
        role = get_user_role(user)
        jobs = self._query_jobs_for_user(user, role)
        return {
            "ok": True,
            "user_id": str(user.id),
            "role": role,
            "jobs": jobs,
        }

    @database_sync_to_async
    def load_queue_snapshot(self, user_id: str) -> list[dict]:
        user = User.objects.select_related("profile").filter(id=user_id, is_active=True).first()
        if not user:
            return []
        role = get_user_role(user)
        return self._query_jobs_for_user(user, role)

    def _query_jobs_for_user(self, user, role: str) -> list[dict]:
        qs = AnalysisJob.objects.select_related("user", "user__profile").order_by("-created_at")
        if role != UserProfile.Role.OPERATOR:
            qs = qs.filter(user=user)
        return AnalysisJobListSerializer(qs[:50], many=True).data
