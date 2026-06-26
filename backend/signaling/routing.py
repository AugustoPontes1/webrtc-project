"""
ROTEAMENTO WEBSOCKET
====================

Define quais URLs WebSocket são aceitas e qual consumer as trata.

Padrão da URL: ws://<host>/ws/room/<room_name>/
  - "ws/"        → prefixo que distingue WebSocket de HTTP na mesma porta
  - "room/"      → recurso que estamos acessando
  - <room_name>  → nome da sala; capturado e passado ao consumer via scope
  - "\\w+"       → aceita letras, números e underscore (sem espaços ou símbolos)

O URLRouter do asgi.py mapeia a conexão WS para o consumer correspondente,
igual ao URL dispatcher do Django para views HTTP.
"""

from django.urls import re_path
from . import consumers

websocket_urlpatterns = [
    # Cada sala tem seu próprio "canal" de sinalização isolado
    re_path(r"ws/room/(?P<room_name>\w+)/$", consumers.SignalingConsumer.as_asgi()),
]
