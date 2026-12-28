"""What to send when something happens in a school. One function per event; views call them in one line.

Copy to: backend/apps/communication/events.py   (needs school_mail.py beside it)

Every function is safe to call from a view: people are taken from the record's own school only,
mail leaves after the save, and a mail problem never breaks the screen.
"""
import logging
from functools import wraps

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import CommunicationNotification, CommunicationPreference
from .school_mail import notify_user, send_welcome

logger = logging.getLogger(__name__)


def _never_break(func):
    @wraps(func)
    def wrapper(*args, **kwargs):
        try:
            with transaction.atomic():  # a failed message must not spoil the caller's own save
                return func(*args, **kwargs)
        except Exception:  # noqa: BLE001
            logger.exception("Message %s failed", func.__name__)
    return wrapper


def ring_many(school, users, title, body, link_url="", created_by=None):
    """Bell only, for large groups: two queries whatever the number of people."""
    users = {user.pk: user for user in users if user and user.is_active and user.school_id == school.id}
    muted = set(CommunicationPreference.objects.filter(user_id__in=users).filter(
        Q(allow_in_app=False) | Q(allow_notifications=False) | Q(mute_all=True)).values_list("user_id", flat=True))
    CommunicationNotification.objects.bulk_create(
        [CommunicationNotification(school=school, recipient=user, created_by=created_by, title=title[:255], body=body, link_url=link_url)
         for pk, user in users.items() if pk not in muted], batch_size=500)


def _family(student):
    """(user, page) for the student and the parent."""
    if student.user_id:
        yield student.user, "/student"
    if student.guardian_id and student.guardian.user_id:
        yield student.guardian.user, "/parent"


@_never_break
def login_created(school, user, created_by=None):
    send_welcome(school, user, created_by=created_by)


@_never_break
def result_published(publish_row):
    from apps.students.models import Student

    students = Student.objects.filter(school_id=publish_row.school_id, current_class_id=publish_row.school_class_id, status="active")
    if publish_row.section_id:
        students = students.filter(current_section_id=publish_row.section_id)
    for student in students.select_related("user", "guardian__user"):
        for user, page in _family(student):
            notify_user(publish_row.school, user, "Results published",
                        f"The results of {publish_row.exam_term} are ready for {student.first_name}. Please sign in to see them.",
                        event="result_published", link_url=f"{page}/results", dedupe_key=f"result:{publish_row.pk}:{student.pk}")


@_never_break
def fee_received(payment):
    student = payment.student
    parent = student.guardian.user if student.guardian_id and student.guardian.user_id else None
    state = "has been received" if payment.status == "posted" else "has been recorded and will be confirmed after checking"
    notify_user(student.school, parent, "Fee payment received",
                f"The payment of Rs. {payment.amount_paid} for {student.first_name} {state}. Receipt no. {payment.pk}.",
                event="fee_received", link_url="/parent/fees", dedupe_key=f"fee:{payment.pk}")


@_never_break
def fee_reminder(student, message=""):
    parent = student.guardian.user if student.guardian_id and student.guardian.user_id else None
    notify_user(student.school, parent, "Fee reminder",
                message or f"School fees are due for {student.first_name}. Please sign in to see the amount and the date.",
                event="fee_reminder", link_url="/parent/fees", dedupe_key=f"due:{student.pk}:{timezone.localdate()}")


@_never_break
def leave_requested(leave):
    from apps.hr.approval_chain import current_step

    step = current_step(leave)
    if step and step.approver_id:
        notify_user(leave.school, step.approver, "Leave request to approve",
                    f"{leave.staff.first_name} {leave.staff.last_name} asked for leave from {leave.from_date} to {leave.to_date}.",
                    event="leave_requested", link_url="/hr/leave", dedupe_key=f"leave-ask:{leave.pk}:{step.sequence}")


@_never_break
def leave_decided(leave):
    notify_user(leave.school, leave.staff.user, f"Leave {leave.status}",
                f"Your leave from {leave.from_date} to {leave.to_date} is {leave.status}.",
                event="leave_decided", dedupe_key=f"leave-done:{leave.pk}:{leave.status}")


@_never_break
def salary_paid(payroll):
    # No amount in the message: e-mail is not private enough for pay.
    notify_user(payroll.school, payroll.staff.user, "Salary paid", "Your salary has been paid. Please contact the office for your payslip.",
                event="salary_paid", dedupe_key=f"pay:{payroll.pk}")


@_never_break
def notice_published(notice, created_by=None):
    if not notice.is_published or notice.publish_on > timezone.localdate() or not notice.school_id:
        return
    roles = [int(item) for item in (notice.inform_to or []) if str(item).isdigit()]
    users = get_user_model().objects.filter(school_id=notice.school_id, is_active=True)
    if roles:
        users = users.filter(user_roles__role_id__in=roles).distinct()
    ring_many(notice.school, users, notice.notice_title, notice.notice_message, created_by=created_by)


@_never_break
def homework_added(homework):
    from apps.students.models import Student

    students = Student.objects.filter(school_id=homework.school_id, current_class_id=homework.class_id_ref_id, status="active")
    if homework.section_id_ref_id:
        students = students.filter(current_section_id=homework.section_id_ref_id)
    parents = [s.guardian.user for s in students.select_related("guardian__user") if s.guardian_id and s.guardian.user_id]
    ring_many(homework.school, parents, "New homework", f"{homework.subject_id_ref}: due {homework.submission_date}.", link_url="/parent/homework")
