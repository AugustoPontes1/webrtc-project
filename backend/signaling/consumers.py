import json
from channels.generic.websocket import AsyncWebsocketConsumer


class SignalingConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.room_name = self.scope["url_route"]["kwargs"]["room_name"]
        self.room_group = f"room_{self.room_name}"

        await self.channel_layer.group_add(self.room_group, self.channel_name)
        await self.accept()
        print(f"[connect] {self.channel_name} joined room '{self.room_name}'")

    async def disconnect(self, code):
        await self.channel_layer.group_discard(self.room_group, self.channel_name)
        # Notify remaining peers
        await self.channel_layer.group_send(
            self.room_group,
            {"type": "signaling.message", "data": {"type": "peer_left"}},
        )
        print(f"[disconnect] {self.channel_name} left room '{self.room_name}'")

    async def receive(self, text_data):
        payload = json.loads(text_data)
        msg_type = payload.get("type")
        print(f"[{self.room_name}] received '{msg_type}' from {self.channel_name}")

        # Relay offer, answer, and ICE candidates to all other peers in the room
        await self.channel_layer.group_send(
            self.room_group,
            {
                "type": "signaling.message",
                "data": payload,
                "sender": self.channel_name,
            },
        )

    async def signaling_message(self, event):
        # Don't echo back to the sender
        if event.get("sender") == self.channel_name:
            return
        await self.send(text_data=json.dumps(event["data"]))
