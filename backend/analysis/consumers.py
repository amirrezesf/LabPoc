import json
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from .models import AnalysisJob
from .serializers import AnalysisJobDetailSerializer


class JobProgressConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.job_id = self.scope["url_route"]["kwargs"]["job_id"]
        self.group_name = f"job_{self.job_id}"

        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept()

        snapshot = await self.get_job_snapshot()
        if snapshot:
            await self.send(
                text_data=json.dumps({"type": "job:snapshot", "job": snapshot})
            )

    async def disconnect(self, close_code):
        await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def job_update(self, event):
        await self.send(text_data=json.dumps(event["payload"]))

    @database_sync_to_async
    def get_job_snapshot(self):
        try:
            job = AnalysisJob.objects.get(id=self.job_id)
            return AnalysisJobDetailSerializer(job).data
        except AnalysisJob.DoesNotExist:
            return None
