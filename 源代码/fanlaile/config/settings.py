"""饭来了 · Django 配置。

独立项目：目录、数据库、静态与媒体资源都放在 fanlaile 自己的目录下，
部署在原服务器子路径 /fanlaile/，不影响原「果子来了」项目。
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("FANLAILE_SECRET_KEY", "dev-only-insecure-key-change-me")
DEBUG = os.environ.get("FANLAILE_DEBUG", "0") == "1"
ALLOWED_HOSTS = [
    item.strip()
    for item in os.environ.get(
        "FANLAILE_ALLOWED_HOSTS",
        "guozilaile.cn,www.guozilaile.cn,127.0.0.1,localhost",
    ).split(",")
    if item.strip()
]

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "core",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    }
]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "data" / "db.sqlite3",
        "OPTIONS": {"timeout": 20},
    }
}
(BASE_DIR / "data").mkdir(exist_ok=True)

AUTH_USER_MODEL = "core.User"

LANGUAGE_CODE = "zh-hans"
TIME_ZONE = "Asia/Shanghai"
USE_I18N = True
USE_TZ = False

STATIC_URL = "/fanlaile/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/fanlaile/media/"
MEDIA_ROOT = BASE_DIR / "media"
MEDIA_ROOT.mkdir(exist_ok=True)

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# 阿里云短信（复用原项目同一套「号码认证·短信认证」配置；缺省为 mock，验证码只打印日志）
SMS_MODE = os.environ.get("SMS_MODE", "mock")
SMS_ACCESS_KEY_ID = os.environ.get("SMS_ACCESS_KEY_ID", "")
SMS_ACCESS_KEY_SECRET = os.environ.get("SMS_ACCESS_KEY_SECRET", "")
SMS_SIGN_NAME = os.environ.get("SMS_SIGN_NAME", "")
SMS_TEMPLATE_CODE = os.environ.get("SMS_TEMPLATE_CODE", "")
SMS_VALID_MINUTES = int(os.environ.get("SMS_VALID_MINUTES", "5"))
