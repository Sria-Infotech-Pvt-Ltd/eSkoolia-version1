"""Audience resolution + delivery for BroadcastMessage.

Kept separate from views.py/tasks.py so both the synchronous (immediate
send) and Celery (scheduled send) paths call the exact same logic.
"""

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import BroadcastMessage, CommunicationNotification, CommunicationPreference, EmailSmsLog


def parents_without_login(school, audience_type, class_ids):
    """Active students whose parent cannot be reached because there is no parent login."""
    from apps.students.models import Student

    students = Student.objects.filter(school=school, status="active", guardian__user__isnull=True)
    if audience_type == BroadcastMessage.AUDIENCE_CLASS_PARENTS:
        students = students.filter(current_class_id__in=class_ids or [])
    elif audience_type != BroadcastMessage.AUDIENCE_ALL_PARENTS:
        return 0
    return students.count()


def resolve_recipient_user_ids(school, audience_type, class_ids):
    """Returns a set of User IDs for the given audience — always school-scoped."""
    from apps.students.models import Student
    from apps.hr.models import Staff

    if audience_type == BroadcastMessage.AUDIENCE_ALL_PARENTS:
        qs = Student.objects.filter(school=school, status="active", guardian__user__isnull=False)
        return set(qs.values_list("guardian__user_id", flat=True))

    if audience_type == BroadcastMessage.AUDIENCE_CLASS_PARENTS:
        if not class_ids:
            return set()
        qs = Student.objects.filter(
            school=school, status="active", current_class_id__in=class_ids, guardian__user__isnull=False
        )
        return set(qs.values_list("guardian__user_id", flat=True))

    if audience_type == BroadcastMessage.AUDIENCE_TEACHERS:
        qs = Staff.objects.filter(school=school, status="active", user__isnull=False).filter(
            Q(designation__role_template__icontains="teacher") | Q(role__name__icontains="teacher")
        )
        return set(qs.values_list("user_id", flat=True))

    if audience_type == BroadcastMessage.AUDIENCE_ALL_STAFF:
        qs = Staff.objects.filter(school=school, status="active", user__isnull=False)
        return set(qs.values_list("user_id", flat=True))

    return set()


def teacher_assigned_class_ids(user):
    """Class IDs (core.Class) where `user` is the active class teacher."""
    from apps.academics.models import ClassTeacherAssignment

    return list(
        ClassTeacherAssignment.objects.filter(teacher=user, active_status=True)
        .values_list("school_class_id", flat=True)
        .distinct()
    )


TEMPLATE_TITLES = {
    "bus_delay": "Bus delay notice",
    "closure": "School closure notice",
    "exam_remind": "Exam reminder",
    "event": "Event notice",
    "fee_due": "Fee due reminder",
    "custom": "School announcement",
}


def dispatch_broadcast(broadcast_id):
    """Resolve recipients and actually deliver. Safe to call for both an
    immediate send and a scheduled one (Celery task calls this)."""
    try:
        broadcast = BroadcastMessage.objects.select_related("school", "created_by").get(pk=broadcast_id)
    except BroadcastMessage.DoesNotExist:
        return

    # Only one caller may send it: the queue can hand over the same scheduled message more than once.
    claimed = BroadcastMessage.objects.filter(pk=broadcast_id, status=BroadcastMessage.STATUS_SCHEDULED)
    if not claimed.update(status=BroadcastMessage.STATUS_SENT, sent_at=timezone.now()):
        return

    try:
        user_ids = resolve_recipient_user_ids(broadcast.school, broadcast.audience_type, broadcast.audience_class_ids)

        title = TEMPLATE_TITLES.get(broadcast.template, "School announcement")

        User = get_user_model()
        recipients = list(User.objects.filter(id__in=user_ids, school=broadcast.school, is_active=True))

        muted = set(CommunicationPreference.objects.filter(user__in=recipients).filter(
            Q(allow_in_app=False) | Q(allow_notifications=False) | Q(mute_all=True)).values_list("user_id", flat=True))
        notifications = [
            CommunicationNotification(
                school=broadcast.school,
                recipient=user,
                created_by=broadcast.created_by,
                title=title,
                body=broadcast.message,
                notification_type=CommunicationNotification.TYPE_ANNOUNCEMENT,
            )
            for user in recipients if "push" in broadcast.channels and user.pk not in muted
        ]
        CommunicationNotification.objects.bulk_create(notifications, batch_size=500)

        if "email" in broadcast.channels:
            from .school_mail import mail_address

            no_email = set(CommunicationPreference.objects.filter(Q(allow_email=False) | Q(mute_all=True), user__in=recipients).values_list("user_id", flat=True))
            for user in recipients:
                if user.email and user.pk not in no_email:
                    mail_address(broadcast.school, user.email, title, broadcast.message, event="broadcast", user=user,
                                 created_by=broadcast.created_by, dedupe_key=f"broadcast:{broadcast.pk}")

        if "sms" in broadcast.channels:
            from .school_mail import run_in_background
            from .tasks import send_broadcast_sms_task

            people = [user.pk for user in recipients]
            transaction.on_commit(lambda: run_in_background(send_broadcast_sms_task, broadcast.pk, people))

        broadcast.status = BroadcastMessage.STATUS_SENT
        broadcast.sent_at = timezone.now()
        broadcast.recipient_count = len(recipients)
        broadcast.save(update_fields=["status", "sent_at", "recipient_count"])
    except Exception as exc:
        broadcast.status = BroadcastMessage.STATUS_FAILED
        broadcast.error = str(exc)[:2000]
        broadcast.save(update_fields=["status", "error"])
        raise


def send_broadcast_sms(broadcast_id, user_ids):
    """One SMS per person, each with its real outcome in EmailSmsLog."""
    from apps.communication.sms import send_sms

    broadcast = BroadcastMessage.objects.select_related("school", "created_by").get(pk=broadcast_id)
    done = set()
    for user in get_user_model().objects.filter(id__in=user_ids, school=broadcast.school).select_related("guardian_profile"):
        guardian = getattr(user, "guardian_profile", None)
        phone = (user.phone or (guardian.phone if guardian else "") or "").strip()
        if phone in done and phone:
            continue
        done.add(phone)
        status, _, error = send_sms(phone, broadcast.message, school=broadcast.school) if phone else ("skipped", "", "No mobile number")
        EmailSmsLog.objects.create(
            school=broadcast.school, created_by=broadcast.created_by,
            title=TEMPLATE_TITLES.get(broadcast.template, "School announcement"), description=broadcast.message,
            send_through="S", send_to=EmailSmsLog.SEND_TO_INDIVIDUAL, send_date=timezone.localdate(),
            target_data={"broadcast": broadcast.pk, "user_id": user.pk, "phone": phone, "status": status, "error": error},
        )
