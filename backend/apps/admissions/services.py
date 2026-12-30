"""Rules shared by every way an enquiry changes: the forms, a logged contact, a sent message and bulk jobs."""

from django.db import transaction
from django.utils import timezone

from .models import AdmissionFollowUp, AuditLog, ContactLog

# What the counsellor picks in "Log Contact Update": label, contact channel, stage it leads to.
# A stage of None leaves the enquiry where it is, except that a new one is now in conversation.
CONTACT_OUTCOMES = {
    "called_interested": ("Called - Interested", "call", "contacted"),
    "called_no_answer": ("Called - No Answer", "call", None),
    "called_callback": ("Called - Callback Requested", "call", "contacted"),
    "called_not_interested": ("Called - Not Interested", "call", "declined"),
    "whatsapp_sent": ("WhatsApp Sent", "whatsapp", None),
    "visit_scheduled": ("Campus Visit Scheduled", "", "contacted"),
    "visit_done": ("Campus Visit Done", "walk_in", "visited"),
    "documents_collected": ("Documents Collected", "", None),
}

REQUIRED_DOCUMENTS = ("birth_cert", "tc", "aadhar", "photos", "report_card", "address_proof")
CLOSED_STATUSES = ("enrolled", "declined")
# A call or message must not move an enquiry back from these.
_AHEAD_OF_CONTACTED = ("visited", "waitlisted", "enrolled")


def stage_problem(inquiry, status):
    """Why an enquiry may not move to this stage, or "". "enrolled" always means there is a student record."""
    if status == inquiry.status:
        return ""
    is_student = inquiry.students.filter(is_deleted=False).exists()
    if status == "enrolled" and not is_student:
        return "Use Convert to Student. The enquiry is marked as converted when the student is saved."
    if status != "enrolled" and is_student:
        return "This enquiry is already a student, so it stays Converted."
    return ""


def documents_status_for(documents):
    received = sum(1 for key in REQUIRED_DOCUMENTS if documents.get(key) == "received")
    if received == len(REQUIRED_DOCUMENTS):
        return "complete"
    if received:
        return "partial"
    return "requested" if documents else "not_requested"


def note_stage(inquiry, old_status, actor=None):
    """Record a stage change. Keeps the visit date, which Analytics needs after the enquiry moves on."""
    if inquiry.status == old_status:
        return []
    AuditLog.objects.create(
        school_id=inquiry.school_id, actor=actor, action="inquiry.update_status",
        object_type="AdmissionInquiry", object_id=str(inquiry.pk),
        changes={"status": [old_status, inquiry.status]},
    )
    if inquiry.status == "visited" and not inquiry.visited_on:
        inquiry.visited_on = timezone.localdate()
        return ["visited_on"]
    return []


def set_stage(inquiry, status, actor=None):
    """Move an enquiry to a stage and save it. Enrolled and dropped enquiries leave the active list."""
    old = inquiry.status
    inquiry.status = status
    inquiry.active_status = 2 if status in CLOSED_STATUSES else 1
    inquiry.save(update_fields=["status", "active_status", "updated_at", *note_stage(inquiry, old, actor)])


def record_contact(inquiry, channel, actor=None, **log):
    """One call, message or visit: shown under "Contact Channels" in Analytics."""
    ContactLog.objects.create(inquiry=inquiry, channel=channel, performed_by=actor, **log)
    inquiry.last_contacted_at = timezone.now()
    inquiry.save(update_fields=["last_contacted_at", "updated_at"])
    if inquiry.status == "new":
        set_stage(inquiry, "contacted", actor)


def _add_history(inquiry, text):
    line = f"[{timezone.localtime():%d/%m/%y, %I:%M %p}] {text}"
    inquiry.note = f"{inquiry.note}\n{line}" if inquiry.note else line


@transaction.atomic
def mark_converted(inquiry, student, actor=None):
    """The enquiry has become a student: close it, stop its follow-ups and keep a line in its history."""
    if inquiry.status != "enrolled":
        set_stage(inquiry, "enrolled", actor)
    name = f"{student.first_name} {student.last_name}".strip()
    text = f"Converted to student: {name} ({student.admission_no})"
    AdmissionFollowUp.objects.create(inquiry=inquiry, author=actor, response=text, status_after="enrolled")
    _add_history(inquiry, text)
    inquiry.active_status = 2
    inquiry.next_follow_up_date = None
    inquiry.save(update_fields=["note", "active_status", "next_follow_up_date", "updated_at"])


@transaction.atomic
def log_contact(inquiry, *, outcome="", channel="", note="", next_follow_up_date=None, actor=None):
    """Save what happened with a family: history line, follow-up, contact channel, stage and next date together."""
    label, usual_channel, stage = CONTACT_OUTCOMES.get(outcome, ("", "", None))
    channel = channel or usual_channel
    if outcome:
        if stage and stage_problem(inquiry, stage):
            stage = inquiry.status
        if stage is None:
            stage = "contacted" if inquiry.status == "new" else inquiry.status
        elif stage == "contacted" and inquiry.status in _AHEAD_OF_CONTACTED:
            stage = inquiry.status
        if channel:
            record_contact(inquiry, channel, actor, status="logged", body=note or label)
        if stage != inquiry.status:
            set_stage(inquiry, stage, actor)
        AdmissionFollowUp.objects.create(inquiry=inquiry, author=actor, response=label, note=note, status_after=stage)
        inquiry.follow_up_date = timezone.localdate()
        inquiry.next_follow_up_date = None if stage in CLOSED_STATUSES else next_follow_up_date
    _add_history(inquiry, ": ".join(part for part in (label, note) if part))
    inquiry.save(update_fields=["note", "follow_up_date", "next_follow_up_date", "updated_at"])
    return inquiry
