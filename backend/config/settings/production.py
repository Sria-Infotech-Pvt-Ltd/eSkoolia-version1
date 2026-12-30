from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa
from .base import CSRF_TRUSTED_ORIGINS, DATABASES, REDIS_URL, SECRET_KEY

DEBUG = False

# Starting without these would look fine while anyone could forge a login, or while a new empty database is in use.
if SECRET_KEY == "change-me":
    raise ImproperlyConfigured("Set DJANGO_SECRET_KEY to a long random value (docs/HOSTING.md shows how to make one).")
if "sqlite" in DATABASES["default"]["ENGINE"]:
    raise ImproperlyConfigured("Set DATABASE_URL to the PostgreSQL database (see docs/HOSTING.md).")

CORS_ALLOWED_ORIGIN_REGEXES = [
    r"^https://.*\.eskoolia\.com$",
    r"^https://eskoolia\.com$",
]
CORS_ALLOWED_ORIGINS = [origin for origin in CSRF_TRUSTED_ORIGINS if "*" not in origin]  # from DJANGO_TRUSTED_ORIGINS
CSRF_TRUSTED_ORIGINS = ["https://eskoolia.com", "https://*.eskoolia.com", *CSRF_TRUSTED_ORIGINS]

# Live chat, notifications and bus tracking reach every web server process, not only the one that sent them.
if REDIS_URL:
    CHANNEL_LAYERS = {
        "default": {"BACKEND": "channels_redis.core.RedisChannelLayer", "CONFIG": {"hosts": [REDIS_URL]}},
    }

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
