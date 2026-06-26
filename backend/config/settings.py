"""
CONFIGURAÇÕES DJANGO — ambiente de desenvolvimento/demonstração
===============================================================

Notas importantes:
- SECRET_KEY e DEBUG são inseguros para produção — use variáveis de ambiente
- ALLOWED_HOSTS = ["*"] aceita qualquer host — restringir em produção
- InMemoryChannelLayer não persiste entre reinicializações e não escala
  além de um processo. Para produção, substituir por channels_redis.
"""

SECRET_KEY = "dev-only-secret-key"
DEBUG = True
ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "channels",   # Django Channels: suporte a WebSockets e protocolos assíncronos
    "signaling",  # nossa app: consumers, routing, views
]

# Aponta o Django para o asgi.py como entry point (não o wsgi.py padrão)
ASGI_APPLICATION = "config.asgi.application"

CHANNEL_LAYERS = {
    "default": {
        # InMemoryChannelLayer: armazena os groups/canais em memória do processo.
        # Suficiente para demo com poucos peers. Em produção usar:
        # "BACKEND": "channels_redis.core.RedisChannelLayer"
        "BACKEND": "channels.layers.InMemoryChannelLayer",
    }
}

ROOT_URLCONF = "config.urls"
