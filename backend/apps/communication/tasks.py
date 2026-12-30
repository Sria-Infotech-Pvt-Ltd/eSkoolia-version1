"""Celery tasks for the communication module (Quick Broadcast)."""

from __future__ import annotations

import logging

from celery import shared_task

from .greetings import send_daily_greetings  # noqa: E402,F401  (registers the task)
from .school_mail import send_school_mail  # noqa: E402,F401  (registers the task)

logger = logging.getLogger(__name__)


@shared_task(name="communication.dispatch_broadcast")
def dispatch_broadcast_task(broadcast_id: int) -> None:
    from .broadcast import dispatch_broadcast

    try:
        dispatch_broadcast(broadcast_id)
    except Exception:
        logger.exception("Broadcast %s failed to dispatch", broadcast_id)


@shared_task(name="communication.send_broadcast_sms")
def send_broadcast_sms_task(broadcast_id: int, user_ids: list[int]) -> None:
    from .broadcast import send_broadcast_sms

    send_broadcast_sms(broadcast_id, user_ids)


@shared_task(name="communication.send_due_broadcasts")
def send_due_broadcasts() -> None:
    """Every minute: a scheduled message still goes out if its own queue entry was lost in a restart."""
    from django.utils import timezone

    from .models import BroadcastMessage

    due = BroadcastMessage.objects.filter(status=BroadcastMessage.STATUS_SCHEDULED, scheduled_at__lte=timezone.now())
    for broadcast_id in due.values_list("pk", flat=True):
        dispatch_broadcast_task(broadcast_id)


@shared_task(name="communication.remind_about_events")
def remind_about_events_task() -> int:
    """Calendar entries whose reminder day has come."""
    from .broadcast import remind_about_events

    return remind_about_events()
