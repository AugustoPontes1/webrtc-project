from django.http import FileResponse
import os

FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "../../frontend")


def index(request):
    return FileResponse(open(os.path.join(FRONTEND_DIR, "index.html"), "rb"))


def app_js(request):
    return FileResponse(
        open(os.path.join(FRONTEND_DIR, "app.js"), "rb"),
        content_type="application/javascript",
    )
