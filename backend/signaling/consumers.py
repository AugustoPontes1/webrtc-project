"""
SERVIDOR DE SINALIZAÇÃO WEBRTC — Django Channels Consumer
==========================================================

O que é sinalização?
--------------------
WebRTC estabelece conexão P2P (peer-to-peer) diretamente entre navegadores,
mas os dois peers precisam se "encontrar" antes: trocar endereços de rede
(candidatos ICE) e parâmetros de mídia (SDP offer/answer). Esse processo
inicial é chamado de sinalização, e é aqui que o Django Channels entra.

O fluxo completo de sinalização é:

  [Peer A]                  [Django Channels]                 [Peer B]
     |                           |                               |
     |-- WS connect (sala X) --> |                               |
     |                           | <-- WS connect (sala X) ---  |
     |                           |                               |
     |-- offer (SDP) ----------> | -- relay offer -------------> |
     |                           | <-- answer (SDP) -----------  |
     | <-- relay answer -------- |                               |
     |                           |                               |
     |-- ICE candidate --------> | -- relay ICE candidate -----> |
     | <-- relay ICE candidate - | <-- ICE candidate ----------- |
     |                           |                               |
     |<========= conexão P2P estabelecida (mídia direta) =======>|

Após a troca de SDP + ICE, a mídia (áudio/vídeo) flui diretamente entre
os peers via RTP/SRTP, sem mais passar pelo servidor.
"""

import json
from channels.generic.websocket import AsyncWebsocketConsumer


class SignalingConsumer(AsyncWebsocketConsumer):
    """
    Consumer WebSocket responsável por retransmitir (relay) mensagens de
    sinalização entre todos os peers de uma mesma sala.

    Cada conexão WebSocket é um peer. Todos os peers da mesma sala ficam
    no mesmo "group" do channel layer (InMemoryChannelLayer em dev).
    """

    async def connect(self):
        """
        Chamado quando um novo peer abre a conexão WebSocket.

        Passos:
        1. Extrai o nome da sala da URL (ws/room/<room_name>/).
        2. Adiciona este canal ao group da sala no channel layer.
        3. Aceita a conexão — sem isso, o WebSocket é recusado.
        """
        # Nome da sala vem da URL capturada pelo roteador em routing.py
        self.room_name = self.scope["url_route"]["kwargs"]["room_name"]
        self.room_group = f"room_{self.room_name}"

        # Entra no grupo da sala — mensagens enviadas ao grupo chegam aqui
        await self.channel_layer.group_add(self.room_group, self.channel_name)
        await self.accept()
        print(f"[connect] {self.channel_name} entrou na sala '{self.room_name}'")

    async def disconnect(self, code):
        """
        Chamado quando o peer fecha a conexão (aba fechada, saiu da sala, etc.).

        Passos:
        1. Remove o canal do group da sala.
        2. Avisa os peers restantes que este peer saiu (peer_left).
           Isso permite que o frontend limpe o vídeo remoto.
        """
        await self.channel_layer.group_discard(self.room_group, self.channel_name)

        # Notifica os outros peers na sala que este saiu
        await self.channel_layer.group_send(
            self.room_group,
            {"type": "signaling.message", "data": {"type": "peer_left"}},
        )
        print(f"[disconnect] {self.channel_name} saiu da sala '{self.room_name}'")

    async def receive(self, text_data):
        """
        Chamado quando o peer envia uma mensagem pelo WebSocket.

        Tipos de mensagem esperados:
        - "offer"   → SDP offer criado pelo peer iniciante (Peer A)
        - "answer"  → SDP answer criado pelo peer receptor (Peer B)
        - "ice"     → candidato ICE descoberto localmente por qualquer peer

        O servidor não interpreta o conteúdo das mensagens — apenas
        retransmite (relay) para todos os outros peers da sala.
        Isso mantém a lógica de sinalização simples e stateless.
        """
        payload = json.loads(text_data)
        msg_type = payload.get("type")
        print(f"[{self.room_name}] recebido '{msg_type}' de {self.channel_name}")

        # Republica a mensagem no group da sala com o remetente identificado.
        # O campo "sender" é usado em signaling_message para evitar echo.
        await self.channel_layer.group_send(
            self.room_group,
            {
                "type": "signaling.message",  # mapeia para o método abaixo
                "data": payload,
                "sender": self.channel_name,
            },
        )

    async def signaling_message(self, event):
        """
        Handler chamado pelo channel layer quando o group recebe uma mensagem.

        O channel layer entrega a mensagem para TODOS os canais do group,
        incluindo o remetente original. A verificação abaixo evita que o
        peer receba de volta a própria mensagem (echo).
        """
        # Ignora se esta mensagem veio do próprio canal (sem echo)
        if event.get("sender") == self.channel_name:
            return

        # Envia a mensagem de sinalização ao peer conectado neste canal
        await self.send(text_data=json.dumps(event["data"]))
