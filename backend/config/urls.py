from django.urls import path
from signaling.views import index, app_js

urlpatterns = [
    path("", index),
    path("app.js", app_js),
]
