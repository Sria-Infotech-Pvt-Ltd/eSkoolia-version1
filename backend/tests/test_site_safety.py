"""Things that guard the whole site: sign-in limits, visitor addresses, closed documentation, production settings."""
import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest
from django.core.cache import cache
from django.test import RequestFactory
from rest_framework.test import APIClient

from apps.core.client_ip import client_ip
from apps.tenancy.models import School
from apps.users.models import User

BACKEND = Path(__file__).resolve().parent.parent
LOGIN = "/api/v1/auth/login/"


@pytest.fixture(autouse=True)
def fresh_counts():
    cache.clear()
    yield
    cache.clear()


@pytest.mark.parametrize("header, address, expected", [
    ("", "203.0.113.9", "203.0.113.9"),
    ("8.8.8.8", "127.0.0.1", "8.8.8.8"),
    # A visitor who writes a made-up address at the start does not become somebody else.
    ("1.1.1.1, 8.8.8.8", "127.0.0.1", "8.8.8.8"),
    ("8.8.8.8, 10.0.0.4", "127.0.0.1", "8.8.8.8"),
    ("not-an-address", "192.168.1.20", "192.168.1.20"),
])
def test_the_visitors_address_cannot_be_made_up(header, address, expected):
    request = RequestFactory().get("/", REMOTE_ADDR=address, **({"HTTP_X_FORWARDED_FOR": header} if header else {}))
    assert client_ip(request) == expected


@pytest.mark.django_db
def test_guessing_a_password_is_stopped_but_others_can_still_sign_in():
    school = School.objects.create(name="Safe School", code="SAFE")
    for name in ("ann", "bob"):
        User.objects.create_user(username=name, password="x12345678", school=school)
    client = APIClient()
    answers = [client.post(LOGIN, {"username": "ann", "password": "wrong"}, REMOTE_ADDR="8.8.8.8").status_code for _ in range(11)]
    assert answers == [401] * 10 + [429]
    # The right password does not help at that place now, a new made-up address does not either, others are not stopped.
    right = {"username": "ann", "password": "x12345678"}
    assert client.post(LOGIN, right, REMOTE_ADDR="8.8.8.8").status_code == 429
    assert client.post(LOGIN, right, REMOTE_ADDR="8.8.8.8", HTTP_X_FORWARDED_FOR="8.8.4.4, 8.8.8.8").status_code == 429
    assert client.post(LOGIN, {"username": "bob", "password": "x12345678"}, REMOTE_ADDR="8.8.8.8").status_code == 200
    assert client.post(LOGIN, right, REMOTE_ADDR="8.8.4.4").status_code == 200


@pytest.mark.django_db
def test_a_temporary_password_opens_nothing_but_the_password_change(school):
    user = User.objects.create_user(username="new", password="First-Entry-77x", school=school, is_school_admin=True, must_change_password=True)
    client = APIClient()
    sign_in = lambda password: client.credentials(  # noqa: E731
        HTTP_AUTHORIZATION="Bearer " + client.post(LOGIN, {"username": "new", "password": password}, format="json").json()["access"])
    sign_in("First-Entry-77x")
    assert client.get("/api/v1/auth/me/").json()["must_change_password"] is True
    for page in ("/api/v1/students/students/", "/api/v1/teacher/me/", "/api/v1/parent/me/"):
        answer = client.get(page)
        assert (answer.status_code, "own password" in str(answer.json())) == (403, True), page
    assert client.get("/media/student_photos/x.jpg").status_code in (401, 403)
    changed = client.post("/api/v1/auth/change-password/", {"old_password": "First-Entry-77x", "new_password": "Blue-Kite-River-52"}, format="json")
    assert changed.status_code == 200, changed.json()
    client.credentials()
    sign_in("Blue-Kite-River-52")
    assert client.get("/api/v1/students/students/").status_code == 200


@pytest.mark.django_db
def test_an_address_that_does_not_exist_gives_a_short_answer(client):
    answer = client.get("/api/v1/no-such-thing/")
    assert (answer.status_code, answer.json()["error"]["code"]) == (404, "not_found")


def start(code, **env):
    """Runs a few lines with the production settings, in a program of its own."""
    clean = {k: v for k, v in os.environ.items() if k not in {"DJANGO_SECRET_KEY", "SECRET_KEY", "DATABASE_URL", "REDIS_URL", "DEBUG"}}
    # An empty value keeps a developer's own .env file out of the test.
    clean.update({"DJANGO_SETTINGS_MODULE": "config.settings.production", "DJANGO_SECRET_KEY": "", "SECRET_KEY": "", "DATABASE_URL": "", **env})
    return subprocess.run([sys.executable, "-c", f"import django; django.setup()\n{code}"], cwd=BACKEND, env=clean, capture_output=True, text=True, timeout=120)


GOOD = {"DJANGO_SECRET_KEY": "k" * 60, "DATABASE_URL": "postgres://u:p@127.0.0.1:1/none"}


@pytest.mark.parametrize("env, reason", [
    ({"DATABASE_URL": GOOD["DATABASE_URL"]}, "DJANGO_SECRET_KEY"),
    ({"DJANGO_SECRET_KEY": GOOD["DJANGO_SECRET_KEY"]}, "DATABASE_URL"),
])
def test_production_does_not_start_without_its_key_or_database(env, reason):
    answer = start("print('started')", **env)
    assert "started" not in answer.stdout
    assert f"Set {reason}" in answer.stderr


def test_production_is_closed_where_it_should_be():
    answer = start(
        "from django.conf import settings as s\n"
        "from django.urls import resolve, Resolver404\n"
        "def closed(p):\n"
        "    try: resolve(p)\n"
        "    except Resolver404: return True\n"
        "    return False\n"
        "print(s.DEBUG, s.CORS_ALLOW_ALL_ORIGINS, '*' in s.ALLOWED_HOSTS, closed('/api/docs/'), closed('/api/schema/'),"
        " s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE, s.SECURE_SSL_REDIRECT)",
        **GOOD, DEBUG="True",
    )
    assert answer.stdout.split() == ["False", "False", "False", "True", "True", "True", "True", "True"], answer.stderr[-2000:]


def test_a_site_on_its_own_address_is_named_in_the_settings_file():
    answer = start(
        "from django.conf import settings as s\nprint(s.CORS_ALLOWED_ORIGINS, 'https://school.example.com' in s.CSRF_TRUSTED_ORIGINS)",
        **GOOD, DJANGO_TRUSTED_ORIGINS="https://school.example.com, https://*.example.org",
    )
    assert answer.stdout.strip() == "['https://school.example.com'] True", answer.stderr[-2000:]


CACHE = "from django.conf import settings as s\nprint(s.CACHES['default']['BACKEND'].rsplit('.')[-1])"


def test_a_laptop_without_redis_keeps_its_cache_in_memory():
    env = {**GOOD, "DJANGO_SETTINGS_MODULE": "config.settings.local", "REDIS_URL": "redis://127.0.0.1:1/0"}
    answer = start(CACHE + "\nfrom django.core.cache import cache\ncache.set('a', 1)\nprint(cache.get('a'))", **env)
    assert answer.stdout.split() == ["LocMemCache", "1"], answer.stderr[-2000:]
    assert "Redis is not running" in answer.stderr


def test_redis_is_used_when_it_answers():
    with socket.create_server(("127.0.0.1", 0)) as redis:
        answer = start(CACHE, **GOOD, DJANGO_SETTINGS_MODULE="config.settings.local", REDIS_URL=f"redis://127.0.0.1:{redis.getsockname()[1]}/0")
    assert answer.stdout.split() == ["RedisCache"], answer.stderr[-2000:]


def test_production_never_falls_back_to_memory():
    """Several web servers count wrong passwords together, so a live server must not quietly count on its own."""
    answer = start(CACHE, **GOOD, REDIS_URL="redis://127.0.0.1:1/0")
    assert answer.stdout.split() == ["RedisCache"], answer.stderr[-2000:]
