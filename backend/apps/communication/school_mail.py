"""One place for every e-mail and bell notification a school sends.

Copy to: backend/apps/communication/school_mail.py

    from apps.communication.school_mail import notify_user, mail_address
    notify_user(school, user, "Result published", "...", event="result_published", link_url="/parent/results")

Rules it enforces, so callers do not have to:
  * a user of another school is never contacted;
  * the school's own active SMTP (Settings > SMTP) is used, else the platform mailbox;
  * the person's preferences are respected (login details are always sent);
  * nothing leaves until the database change is really saved (on_commit);
  * a mail problem never breaks the screen that triggered it; it is kept in EmailMessageLog;
  * the same dedupe_key is never sent twice to the same person or address.
"""
import logging

from celery import shared_task
from django.conf import settings
from django.core.mail import EmailMessage, get_connection
from django.db import transaction
from django.utils import timezone

from .models import CommunicationNotification, CommunicationPreference, EmailMessageLog

logger = logging.getLogger(__name__)


def school_url(school):
    return f"https://{school.subdomain}.eskoolia.com" if school.subdomain else "https://eskoolia.com"


def _smtp_for(school):
    """(connection, from address) - the school's own active SMTP, else the platform's."""
    from apps.settings.models import SchoolSMTPSettings

    own = SchoolSMTPSettings.objects.filter(school=school, is_active=True).order_by("-updated_at").first()
    if own is None:
        return get_connection(), f'"{school.name}" <{settings.DEFAULT_FROM_EMAIL}>', None
    conn = get_connection(host=own.host, port=own.port, username=own.username, password=own.password,
                          use_tls=own.use_tls, timeout=20)
    return conn, f'"{own.sender_name or school.name}" <{own.from_email}>', own.bcc_email or None


@shared_task(name="communication.send_school_mail")
def send_school_mail(log_id):
    log = EmailMessageLog.objects.select_related("school").filter(pk=log_id, status=EmailMessageLog.STATUS_QUEUED).first()
    if log is None:
        return
    try:
        conn, sender, bcc = _smtp_for(log.school)
        EmailMessage(log.subject, log.body, sender, [log.to_email], bcc=[bcc] if bcc else None, connection=conn).send()
        log.status, log.sent_at = EmailMessageLog.STATUS_SENT, timezone.now()
        if log.metadata.get("private"):  # do not keep login details in the log
            log.body = "(login details, not stored)"
    except Exception as exc:  # noqa: BLE001 - a mail failure must stay a logged failure
        log.status, log.error_message = EmailMessageLog.STATUS_FAILED, str(exc)[:500]
        logger.warning("School mail %s failed: %s", log_id, exc)
    log.save(update_fields=["status", "sent_at", "error_message", "body", "updated_at"])


def _enqueue(log_id):
    try:
        send_school_mail.delay(log_id)
    except Exception as exc:  # noqa: BLE001 - queue (Redis) is down
        EmailMessageLog.objects.filter(pk=log_id).update(status=EmailMessageLog.STATUS_FAILED, error_message=f"Queue unavailable: {exc}"[:500])


def mail_address(school, to_email, subject, body, *, event, user=None, created_by=None, dedupe_key="", private=False):
    """Queue one e-mail. Returns the log row, or None when there is nothing to send."""
    to_email = (to_email or "").strip()
    if not school or not to_email:
        return None
    if dedupe_key and EmailMessageLog.objects.filter(school=school, to_email__iexact=to_email, metadata__dedupe=dedupe_key).exclude(status=EmailMessageLog.STATUS_FAILED).exists():
        return None
    log = EmailMessageLog.objects.create(
        school=school, recipient=user, created_by=created_by, to_email=to_email, subject=subject[:255], body=body,
        status=EmailMessageLog.STATUS_QUEUED, metadata={"event": event, "dedupe": dedupe_key, "private": private})
    transaction.on_commit(lambda: _enqueue(log.pk))
    return log


def notify_user(school, user, title, body, *, event, link_url="", email=True, created_by=None, dedupe_key="", private=False):
    """Bell notification plus (optionally) an e-mail. Never crosses schools."""
    if not school or user is None or not user.is_active:
        return
    if user.school_id != school.id:
        logger.error("Blocked %s: user %s is not in school %s", event, user.pk, school.pk)
        return
    pref = CommunicationPreference.objects.filter(user=user).first()
    if not private and (pref is None or (pref.allow_in_app and pref.allow_notifications and not pref.mute_all)):
        same = CommunicationNotification.objects.filter(school=school, recipient=user, title=title[:255], body=body)
        if not (dedupe_key and same.filter(created_at__date=timezone.localdate()).exists()):
            CommunicationNotification.objects.create(school=school, recipient=user, created_by=created_by, title=title[:255], body=body, link_url=link_url)
    if email and (private or pref is None or (pref.allow_email and not pref.mute_all)):
        mail_address(school, user.email, title, body, event=event, user=user, created_by=created_by, dedupe_key=dedupe_key, private=private)


def send_welcome(school, user, *, created_by=None):
    """Login details for a new staff member, student or parent. No password is put in the e-mail."""
    body = (f"Dear {user.get_full_name() or user.username},\n\nYour {school.name} account is ready.\n\n"
            f"Sign in at: {school_url(school)}/login\nUsername: {user.username}\n\n"
            f"To set your password, open {school_url(school)}/forgot-password and enter this e-mail address.\n\n{school.name}")
    notify_user(school, user, f"Your {school.name} login", body, event="welcome", created_by=created_by,
                dedupe_key=f"welcome:{user.pk}", private=True)
