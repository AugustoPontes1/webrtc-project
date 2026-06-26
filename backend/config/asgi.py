"""
ASGI — Entry point da aplicação
================================

ASGI (Asynchronous Server Gateway Interface) é o equivalente assíncrono do WSGI.
O Django padrão usa WSGI, que só suporta HTTP. Para WebSockets, precisamos do ASGI
via Django Channels + Daphne (servidor ASGI).

ProtocolTypeRouter separa as requisições por protocolo:
  - "http"      → tratado pelo Django normal (views, urls)
  - "websocket" → tratado pelos Consumers do Channels (signaling)

Fluxo de uma conexão WebSocket:
  navegador → Daphne (ASGI server) → ProtocolTypeRouter → URLRouter → SignalingConsumer
"""

import os
from django.core.asgi import get_asgi_application
from channels.routing import ProtocolTypeRouter, URLRouter
from signaling.routing import websocket_urlpatterns

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

application = ProtocolTypeRouter({
    # Requisições HTTP normais (GET /, GET /app.js) vão para o Django
    "http": get_asgi_application(),

    # Conexões WebSocket (ws://host/ws/room/<sala>/) vão para os consumers
    # URLRouter mapeia o path da URL para o consumer correto
    "websocket": URLRouter(websocket_urlpatterns),
})
