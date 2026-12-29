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
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from celery import current_app, shared_task
from django.conf import settings
from django.core.mail import EmailMessage, get_connection
from django.db import close_old_connections, connections, transaction
from django.db.models import Count, Max, Q
from django.utils import timezone

from .models import CommunicationNotification, CommunicationPreference, EmailMessageLog

logger = logging.getLogger(__name__)


def school_url(school):
    return f"https://{school.subdomain}.eskoolia.com" if school.subdomain else "https://eskoolia.com"


def smtp_for(school):
    """(connection, from address) - the school's own active SMTP, else the platform's."""
    from apps.settings.models import SchoolSMTPSettings

    own = SchoolSMTPSettings.objects.filter(school=school, is_active=True).order_by("-updated_at").first() if school else None
    if own is None:
        return get_connection(), f'"{school.name if school else "eSkoolia"}" <{settings.DEFAULT_FROM_EMAIL}>', None
    ssl = own.port == 465  # this port is encrypted from the first byte
    conn = get_connection(host=own.host, port=own.port, username=own.username, password=own.password,
                          use_tls=own.use_tls and not ssl, use_ssl=ssl, timeout=20)
    return conn, f'"{own.sender_name or school.name}" <{own.from_email}>', own.bcc_email or None


@shared_task(name="communication.send_school_mail")
def send_school_mail(log_id):
    log = EmailMessageLog.objects.select_related("school").filter(pk=log_id, status=EmailMessageLog.STATUS_QUEUED).first()
    if log is None:
        return
    try:
        conn, sender, bcc = smtp_for(log.school)
        EmailMessage(log.subject, log.body, sender, [log.to_email], bcc=[bcc] if bcc else None, connection=conn).send()
        log.status, log.sent_at, log.error_message = EmailMessageLog.STATUS_SENT, timezone.now(), ""
        if log.metadata.get("private"):  # do not keep login details in the log
            log.body = "(login details, not stored)"
    except Exception as exc:  # noqa: BLE001 - a mail failure must stay a logged failure
        log.status, log.error_message = EmailMessageLog.STATUS_FAILED, str(exc)[:500]
        logger.warning("School mail %s failed: %s", log_id, exc)
    log.save(update_fields=["status", "sent_at", "error_message", "body", "updated_at"])


_here = ThreadPoolExecutor(max_workers=2, thread_name_prefix="school-messages")
_worker = {"alive": False, "checked": None}


def worker_alive():
    """Is a Celery worker really reading the queue? Asked at most once a minute."""
    now = time.monotonic()
    if _worker["checked"] is None or now - _worker["checked"] > 60:
        try:
            alive = bool(current_app.control.ping(timeout=1.0, limit=1))
        except Exception as exc:  # noqa: BLE001 - queue (Redis) is down
            logger.warning("Task queue unavailable: %s", exc)
            alive = False
        _worker.update(alive=alive, checked=now)
    return _worker["alive"]


def _run_here(task, args):
    close_old_connections()
    try:
        task.run(*args)
    except Exception:  # noqa: BLE001
        logger.exception("%s failed", task.name)
    finally:
        connections.close_all()


def run_in_background(task, *args):
    """Run a Celery task without keeping the screen waiting: by a worker when one is running, else by this server."""
    if current_app.conf.task_always_eager:
        task.apply_async(args=args)
    else:
        _here.submit(_hand_over, task, args)


def _hand_over(task, args):
    if worker_alive():
        try:
            task.apply_async(args=args, retry=False)
            return
        except Exception as exc:  # noqa: BLE001
            logger.warning("Task queue unavailable: %s", exc)
    _run_here(task, args)


def _waiting(school):
    """Never tried: queued with no worker reading the queue, or refused because the queue was down.

    Login emails stay useful for a month. Older notices ("the bus is late today") must not go out days later.
    """
    now = timezone.now()
    return EmailMessageLog.objects.filter(school=school).filter(
        Q(status=EmailMessageLog.STATUS_QUEUED, created_at__lt=now - timedelta(minutes=5))
        | Q(status=EmailMessageLog.STATUS_FAILED, error_message__startswith="Queue unavailable")
    ).filter(Q(created_at__gte=now - timedelta(days=1)) | Q(metadata__event="welcome", created_at__gte=now - timedelta(days=30)))


def send_waiting(school, limit=200):
    ids = list(_waiting(school).order_by("pk").values_list("pk", flat=True)[:limit])
    EmailMessageLog.objects.filter(pk__in=ids).update(status=EmailMessageLog.STATUS_QUEUED)
    for log_id in ids:
        _here.submit(_run_here, send_school_mail, (log_id,))
    return len(ids)


def delivery_status(school):
    from apps.settings.models import SchoolSMTPSettings
    from apps.communication.sms import COMPANIES, sms_account

    own = SchoolSMTPSettings.objects.filter(school=school, is_active=True).first() if school else None
    platform = bool(settings.EMAIL_HOST_USER) or not settings.EMAIL_BACKEND.endswith("smtp.EmailBackend")
    logs = EmailMessageLog.objects.filter(school=school, created_at__gte=timezone.now() - timedelta(days=30))
    counts = dict(logs.order_by().values_list("status").annotate(Count("pk")))
    failed = logs.filter(status=EmailMessageLog.STATUS_FAILED).order_by("-updated_at").first()
    sms = sms_account(school)
    return {
        "email": {
            "ready": bool(own) or platform,
            "from": own.from_email if own else (settings.DEFAULT_FROM_EMAIL if platform else ""),
            "own_mailbox": bool(own),
            "sent": counts.get(EmailMessageLog.STATUS_SENT, 0),
            "failed": counts.get(EmailMessageLog.STATUS_FAILED, 0),
            "waiting": _waiting(school).count(),
            "last_sent_at": logs.aggregate(last=Max("sent_at"))["last"],
            "last_error": failed.error_message if failed else "",
        },
        "sms": {"ready": sms is not None, "company": COMPANIES[sms[0]].name if sms else ""},
    }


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
    transaction.on_commit(lambda: run_in_background(send_school_mail, log.pk))
    return log


def mail_file(school, to_email, subject, body, attachment, *, event, created_by=None):
    """Send one e-mail with a file at once, while the sender waits. Files are not kept in the log. Returns the log row."""
    log = EmailMessageLog.objects.create(school=school, created_by=created_by, to_email=to_email, subject=subject[:255], body=body, metadata={"event": event, "file": attachment[0]})
    try:
        conn, sender, bcc = smtp_for(school)
        EmailMessage(log.subject, body, sender, [to_email], bcc=[bcc] if bcc else None, attachments=[attachment], connection=conn).send()
        log.status, log.sent_at = EmailMessageLog.STATUS_SENT, timezone.now()
    except Exception as exc:  # noqa: BLE001 - reported to the sender by the caller
        log.status, log.error_message = EmailMessageLog.STATUS_FAILED, str(exc)[:500]
        logger.warning("School mail %s failed: %s", log.pk, exc)
    log.save(update_fields=["status", "sent_at", "error_message", "updated_at"])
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


def send_welcome(school, user, *, created_by=None, about="", again=False):
    """Login details for a staff member, student or parent. No password is put in the e-mail. `again`: staff asked to resend."""
    password = "To set your password" if user.must_change_password or not user.last_login else "Use the password you already have. If you forgot it"
    body = (f"Dear {user.get_full_name() or user.username},\n\nYour {school.name} account is ready.\n\n{about}"
            f"Sign in at: {school_url(school)}/login\nUsername: {user.username}\n\n"
            f"{password}, open {school_url(school)}/forgot-password and enter this e-mail address.\n\n{school.name}")
    notify_user(school, user, f"Your {school.name} login", body, event="welcome", created_by=created_by,
                dedupe_key="" if again else f"welcome:{user.pk}", private=True)
