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
    state = {
        "posted": "has been received", "bounced": "did not clear: the cheque bounced", "reversed": "has been reversed by the school",
    }.get(payment.status, "has been recorded and will be confirmed after checking")
    title = "Fee payment not received" if payment.status in ("bounced", "reversed") else "Fee payment received"
    notify_user(student.school, parent, title,
                f"The payment of Rs. {payment.amount_paid} for {student.first_name} {state}. Receipt no. {payment.pk}.",
                event="fee_received", link_url="/parent/fees", dedupe_key=f"fee:{payment.pk}:{payment.status}")


@_never_break
def fee_reminder(student, message=""):
    parent = student.guardian.user if student.guardian_id and student.guardian.user_id else None
    notify_user(student.school, parent, "Fee reminder",
                message or f"School fees are due for {student.first_name}. Please sign in to see the amount and the date.",
                event="fee_reminder", link_url="/parent/fees", dedupe_key=f"due:{student.pk}:{timezone.localdate()}")


def _leave_page(person):
    return "/teacher/leave" if person.resolve_portal_type() == "teacher" else "/hr/leave"


@_never_break
def leave_requested(leave):
    from apps.hr.approval_chain import current_step

    step = current_step(leave)
    if step and step.approver_id:
        people = [step.approver]
    else:  # no approver is set up for this person: the school's admins decide
        people = get_user_model().objects.filter(school=leave.school, is_school_admin=True, is_active=True)
    for person in people:
        notify_user(leave.school, person, "Leave request to approve",
                    f"{leave.staff.first_name} {leave.staff.last_name} asked for leave from {leave.from_date} to {leave.to_date}."
                    + (f" Suggested substitute: {leave.substitute_staff_name}." if leave.substitute_staff_name else ""),
                    event="leave_requested", link_url=_leave_page(person), dedupe_key=f"leave-ask:{leave.pk}:{step.sequence if step else 0}")


@_never_break
def student_absent(attendance):
    """Tell the parent the same day. Marking older days, or marking again, sends nothing."""
    student = attendance.student
    if attendance.attendance_date != timezone.localdate() or not student.guardian_id or not student.guardian.user_id:
        return
    from apps.attendance.absence import reported
    if reported(student.pk, attendance.attendance_date):  # the parent told us
        return
    day = attendance.attendance_date.strftime("%d %b %Y")
    notify_user(student.school, student.guardian.user, "Absent today",
                f"{student.first_name} {student.last_name} was marked absent on {day}. Please contact the school if this is not right.",
                event="student_absent", link_url="/parent/attendance", dedupe_key=f"absent:{student.pk}:{attendance.attendance_date}")


@_never_break
def absence_reported(report, withdrawn=False):
    """The class teacher hears by bell and e-mail, the school's admins by bell."""
    from apps.academics.class_teachers import class_teachers_of

    student = report.student
    name = f"{student.first_name} {student.last_name}".strip()
    place = " ".join(filter(None, [student.current_class and student.current_class.name, student.current_section and student.current_section.name]))
    days = f"on {report.from_date}" if report.from_date == report.to_date else f"from {report.from_date} to {report.to_date}"
    title = "Absence withdrawn" if withdrawn else "Absence reported"
    body = (f"{name} ({place}) will come after all {days}. Please check the attendance." if withdrawn else
            f"{name} ({place}) will be absent {days}. Reason: {report.get_reason_display()}." + (f" {report.note}" if report.note else ""))
    teachers = class_teachers_of(student)
    for teacher in teachers:
        notify_user(report.school, teacher, title, body, event="absence_reported", link_url="/teacher/attendance", created_by=report.reported_by)
    admins = get_user_model().objects.filter(school=report.school, is_school_admin=True, is_active=True).exclude(pk__in=[t.pk for t in teachers])
    ring_many(report.school, admins, title, body, link_url="/attendance/student", created_by=report.reported_by)


@_never_break
def message_received(message):
    """Bell only: the message itself is in the Messages page."""
    sender, person = message.sender, message.recipient
    page = {"parent": "/parent/messages", "teacher": "/teacher/messages", "student": ""}.get(person.resolve_portal_type(), "/utilities/chat")
    name = (sender.get_full_name() or sender.username) if sender else "the school"
    ring_many(person.school, [person], f"New message from {name}", (message.body or "")[:200], link_url=page, created_by=sender)


@_never_break
def leave_decided(leave):
    if leave.staff.user:
        notify_user(leave.school, leave.staff.user, f"Leave {leave.status}",
                    f"Your leave from {leave.from_date} to {leave.to_date} is {leave.status}."
                    + (f" Substitute: {leave.substitute_staff_name}." if leave.status == "approved" and leave.substitute_staff_name else ""),
                    event="leave_decided", link_url=_leave_page(leave.staff.user), dedupe_key=f"leave-done:{leave.pk}:{leave.status}")
    if leave.status == "approved":
        substitute_chosen(leave)


@_never_break
def substitute_chosen(leave):
    """Tell the colleague who stands in, once the leave is approved."""
    person = leave.substitute_staff
    if not person or not person.user:
        return
    notify_user(leave.school, person.user, "You are the substitute",
                f"You will stand in for {leave.staff.first_name} {leave.staff.last_name} from {leave.from_date} to {leave.to_date}.",
                event="leave_substitute", dedupe_key=f"leave-sub:{leave.pk}:{person.pk}")


def _who_hold(school, code):
    """The school's admins and everyone whose role carries this permission."""
    return get_user_model().objects.filter(
        Q(is_school_admin=True) | Q(user_roles__role__is_active=True, user_roles__role__role_permissions__permission__code=code),
        school=school, is_active=True).distinct()


@_never_break
def document_handed_in(row):
    name = f"{row.staff.first_name} {row.staff.last_name}".strip()
    what = f"a new copy of their {row.get_document_type_display()}" if row.replaces_id else f"a new certificate: {row.title}"
    ring_many(row.school, _who_hold(row.school, "human_resource.staff.edit").exclude(pk=row.staff.user_id), "Staff document to check",
              f"{name} handed in {what}.", link_url="/hr/directory", created_by=row.staff.user)


@_never_break
def document_decided(row):
    if row.staff.user:
        notify_user(row.school, row.staff.user, f"Document {row.status}",
                    f"Your document \"{row.title or row.get_document_type_display()}\" was {row.status}."
                    + (f" {row.decision_note}" if row.decision_note else ""),
                    event="document_decided", link_url="/teacher/profile" if row.staff.user.resolve_portal_type() == "teacher" else "/settings")


@_never_break
def grievance_passed_up(entry):
    teacher, child = entry.created_by, entry.student
    notify_user(entry.school, entry.assigned_to, "Parent's grievance passed to you",
                f"{teacher.get_full_name() or teacher.username} passed on a grievance from {entry.complaint_by}, "
                f"parent of {child.first_name} {child.last_name}: {entry.description[:300]}",
                event="grievance", link_url="/administration/communication-hub?tab=complaints", created_by=teacher)


@_never_break
def grievance_answered(entry):
    if entry.created_by:
        notify_user(entry.school, entry.created_by, "Answer to a parent's grievance",
                    f"About {entry.student.first_name} {entry.student.last_name}: {entry.action_taken}",
                    event="grievance_answered", link_url="/teacher/grievances")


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


def _parents_of_class(school_id, class_id, section_id=None):
    from apps.students.models import Student

    students = Student.objects.filter(school_id=school_id, current_class_id=class_id, status="active")
    if section_id:
        students = students.filter(current_section_id=section_id)
    return [s.guardian.user for s in students.select_related("guardian__user") if s.guardian_id and s.guardian.user_id]


@_never_break
def class_update_added(update):
    ring_many(update.school, _parents_of_class(update.school_id, update.school_class_id, update.section_id),
              update.title, update.message, link_url="/parent/updates", created_by=update.created_by)


@_never_break
def homework_added(homework):
    ring_many(homework.school, _parents_of_class(homework.school_id, homework.class_id_ref_id, homework.section_id_ref_id), "New homework", f"{homework.subject_id_ref}: due {homework.submission_date}.", link_url="/parent/homework")
