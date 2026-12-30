"""Opening a school's own site as its admin, from the platform console.

The console and a school live on different addresses, so the browser cannot pass a session between them. The
console gets a short code instead, and the school's sign-in page swaps it for a session. A code works once and
only for a minute, so one left in a browser's history opens nothing.
"""
import secrets

from django.core import signing
from django.core.cache import cache

SALT = "apps.users.handoff"
SECONDS = 60


def make_code(user, opened_by) -> str:
    return signing.dumps({"user": user.pk, "by": opened_by.get_username(), "once": secrets.token_hex(8)}, salt=SALT)


def use_code(code: str) -> dict | None:
    """The code's content, or None when it is wrong, too old or already used."""
    try:
        content = signing.loads(code, salt=SALT, max_age=SECONDS)
    except signing.BadSignature:
        return None
    return content if cache.add(f"handoff:{content['once']}", 1, timeout=SECONDS * 2) else None
