"""
VIEWS HTTP — Serve o frontend estático
=======================================

Em produção o frontend seria servido por nginx ou CDN. Aqui o próprio
Django serve os arquivos para manter tudo em um único container e
simplificar a demonstração.

Não usamos django.contrib.staticfiles para evitar a necessidade de
rodar collectstatic — os arquivos são lidos diretamente do filesystem.
"""

from django.http import FileResponse
import os

# Caminho absoluto para a pasta frontend (relativo a este arquivo)
FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "../../frontend")


def index(request):
    """Retorna o HTML principal da aplicação."""
    return FileResponse(open(os.path.join(FRONTEND_DIR, "index.html"), "rb"))


def app_js(request):
    """Retorna o JavaScript do cliente WebRTC."""
    return FileResponse(
        open(os.path.join(FRONTEND_DIR, "app.js"), "rb"),
        content_type="application/javascript",
    )
