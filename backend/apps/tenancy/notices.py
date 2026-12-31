"""Telling a school's admin accounts something from eSkoolia: the bell in their own ERP and an email from the platform's mailbox."""
import logging
from contextlib import nullcontext

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import EmailMessage
from django.db import transaction

from .context import is_multi_tenancy_enabled

logger = logging.getLogger(__name__)


def in_school(tenant):
    """Where this school's own records are: its schema, or the one place all schools share."""
    if is_multi_tenancy_enabled() and tenant is not None and tenant.schema_name:
        from django_tenants.utils import schema_context

        return schema_context(tenant.schema_name)
    return nullcontext()


def has_records(tenant):
    """Whether this school's students and staff can be counted. Without separate schemas no school has a schema name."""
    return bool(tenant.school_id and (tenant.schema_name or not is_multi_tenancy_enabled()))


def admins_of(school_id):
    """The accounts eSkoolia talks to. No teacher, parent or other office role is among them."""
    return get_user_model().objects.filter(school_id=school_id, is_school_admin=True, is_active=True, is_superuser=False).order_by("pk")


def ring_admins(tenant, title, body, link_url, *, event, dedupe_key=""):
    """The bell of every admin of this school. Returns how many were told. A problem here never stops the invoice or the message itself."""
    if tenant is None or not tenant.school_id:
        return 0
    from apps.communication.school_mail import notify_user

    try:
        with in_school(tenant), transaction.atomic():
            admins = list(admins_of(tenant.school_id))
            for admin in admins:
                notify_user(tenant.school, admin, title, body, event=event, link_url=link_url, email=False, dedupe_key=dedupe_key)
            return len(admins)
    except Exception:  # noqa: BLE001
        logger.exception("Could not tell the admins of %s: %s", tenant.tenant_id, title)
        return 0


def mail_admins(tenant, subject, body, attachment=None, also=""):
    """{"to": [addresses], "error": why nothing went out}. Sent while the super user waits, so the answer is true."""
    made_up = f"@{tenant.subdomain_url}.eskoolia.com" if tenant is not None and tenant.subdomain_url else None  # set when a school is added, nobody reads it
    addresses = [also, *(admins_of(tenant.school_id).values_list("email", flat=True) if tenant is not None and tenant.school_id else [])]
    to = list(dict.fromkeys(a.strip().lower() for a in addresses if a and a.strip() and not (made_up and a.strip().lower().endswith(made_up.lower()))))
    if not to:
        return {"to": [], "error": "No email address is saved for this school."}
    if settings.EMAIL_BACKEND.endswith("smtp.EmailBackend") and not settings.EMAIL_HOST_USER:
        return {"to": [], "error": "The platform mailbox is not set up yet, so no email was sent."}
    try:
        EmailMessage(subject, body, f'"eSkoolia" <{settings.DEFAULT_FROM_EMAIL}>', to[:1], bcc=to[1:] or None, attachments=[attachment] if attachment else None).send()
        return {"to": to, "error": ""}
    except Exception as exc:  # noqa: BLE001 - reported to the super user by the caller
        logger.warning("Platform mail to %s failed: %s", tenant.tenant_id if tenant else "-", exc)
        return {"to": [], "error": "The email could not be sent. Check the platform mailbox."}
