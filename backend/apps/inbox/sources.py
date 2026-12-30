"""One list out of everything that waits for a person, whichever module keeps it.

Each source gives rows of the same shape. `actions` name the address that already decides that kind of record, so
its own rules and permissions stay in one place; the inbox adds none and can bypass none.
"""
from django.urls import reverse
from django.utils import timezone

from .kinds import KINDS, changes_in_words
from .models import Request
from .people import is_admin, waiting_for

LIMIT = 100


def name_of(person):
    if person is None:
        return ""
    if hasattr(person, "get_full_name"):
        return person.get_full_name() or person.username
    return f"{person.first_name} {person.last_name}".strip()


def class_of(student):
    return " ".join(filter(None, [student.current_class and student.current_class.name, student.current_section and student.current_section.name]))


def day(value):
    return value.strftime("%d/%m/%Y") if value else ""


def span(start, end):
    return day(start) if start == end else f"{day(start)} to {day(end)}"


def item(kind, pk, group, title, *, who="", detail="", since=None, state="", tone="wait", changes=(), file_url="", link="", actions=(), answer="", take_back=""):
    return {
        "key": f"{kind}-{pk}", "group": group, "title": title, "who": who, "detail": detail, "since": since and since.isoformat(),
        "state": state, "tone": tone, "changes": list(changes), "file_url": file_url, "link": link, "actions": list(actions),
        "answer": answer, "take_back": take_back,
    }


def action(label, url, body, note="note", *, needs_note=False, tone="main", people=(), method="POST"):
    return {"label": label, "url": url, "method": method, "body": body, "note_field": note, "needs_note": needs_note, "tone": tone, "people": list(people)}


# ── Requests ─────────────────────────────────────────────────────────────────

TONE = {Request.PENDING: "wait", Request.APPROVED: "yes", Request.REJECTED: "no", Request.WITHDRAWN: "quiet"}
TITLES = {
    "staff_attendance": "Attendance correction", "staff_details": "Change of details", "staff_other": "Request",
    "student_attendance": "Attendance correction", "student_details": "Change of details", "student_document": "Document",
    "certificate": "Certificate", "student_other": "Request",
}


def request_item(row, *, user=None, decide=False):
    about = f"{name_of(row.student)}, {class_of(row.student)}" if row.student_id else ""
    title = ": ".join(filter(None, [TITLES[row.kind], row.subject])) + (f" for {day(row.for_date)}" if row.for_date else "")
    detail = [row.reason, row.passed_on_by_id and f"Passed on by {name_of(row.passed_on_by)}" + (f": {row.passed_on_note}" if row.passed_on_note else "")]
    actions = []
    if decide:
        url = reverse("inbox-request-decide", args=[row.pk])
        actions = [action("Done" if row.kind in ("staff_other", "student_other", "certificate") else "Approve", url, {"action": "approve"},
                          needs_note=row.kind in ("staff_other", "student_other")),
                   action("Decline", url, {"action": "reject"}, needs_note=True, tone="danger")]
        if not row.with_office:
            actions.append(action("Pass to the office", url, {"action": "pass_on"}, tone="plain"))
    where = "with the class teacher" if not row.with_office else "with the office"
    return item(
        "request", row.pk, "Student requests" if row.student_id else "Staff requests", title,
        who=" · ".join(filter(None, [name_of(row.raised_by), about])), detail=" · ".join(filter(None, detail)), since=row.created_at,
        state=f"Waiting, {where}" if row.status == Request.PENDING else row.get_status_display(), tone=TONE[row.status], changes=changes_in_words(row),
        file_url=row.file.url if row.file else "", actions=actions, answer=row.answer,
        take_back=reverse("inbox-request", args=[row.pk]) if user and row.raised_by_id == user.pk and row.status == Request.PENDING else "")


# ── Records of other modules ─────────────────────────────────────────────────

def _leave_item(leave, *, decide=False, link=""):
    url = f"/api/v1/hr/leave-requests/{leave.pk}/"
    return item(
        "leave", leave.pk, "Leave", f"{leave.leave_type.name}: {span(leave.from_date, leave.to_date)}", who=name_of(leave.staff),
        detail=" · ".join(filter(None, [leave.get_half_day_type_display(), leave.reason, leave.substitute_staff_name and f"Substitute: {leave.substitute_staff_name}"])),
        since=leave.created_at, state=leave.get_status_display() if leave.status != "pending" else "Waiting", answer=leave.approval_note, link=link,
        tone={"approved": "yes", "rejected": "no"}.get(leave.status, "wait"),
        actions=[action("Approve", f"{url}approve/", {}, "approval_note"), action("Reject", f"{url}reject/", {}, "approval_note", needs_note=True, tone="danger")] if decide else ())


def _leaves(school_id):
    from apps.hr.models import LeaveRequest

    return LeaveRequest.objects.filter(school_id=school_id).select_related("staff", "leave_type").order_by("from_date", "pk")


def _leave_waiting(user, link):
    """His own to approve; for an admin also those nobody is set to approve, or whose approver is late."""
    from apps.hr.approval_chain import is_stuck

    rows = _leaves(user.school_id).filter(status="pending").prefetch_related("approval_steps__approver")
    if not is_admin(user):
        rows = rows.filter(approval_steps__status="pending", approval_steps__approver=user).distinct()
    mine, others = [], []
    for leave in rows[:LIMIT]:
        step = next((s for s in sorted(leave.approval_steps.all(), key=lambda s: s.sequence) if s.status == "pending"), None)
        if step is None:
            continue
        if step.approver_id == user.pk or is_admin(user) and (not step.approver_id or is_stuck(step)):
            mine.append(_leave_item(leave, decide=True, link=link))
        elif is_admin(user):
            others.append({**_leave_item(leave, decide=True, link=link), "state": f"Waiting for {name_of(step.approver)}"})
    return mine, others


def _paper_item(row, *, decide=False, take_back=""):
    url = f"/api/v1/hr/document-requests/{row.pk}/"
    what = row.title or row.get_document_type_display()
    return item(
        "paper", row.pk, "Staff documents", f"New copy of {what}" if row.replaces_id else what, who=name_of(row.staff), detail=row.reason, since=row.created_at,
        state=row.get_status_display(), tone={"approved": "yes", "rejected": "no"}.get(row.status, "wait"), file_url=row.file.url if row.file else "",
        answer=row.decision_note, take_back=take_back,
        actions=[action("Approve", url, {"action": "approve"}), action("Reject", url, {"action": "reject"}, needs_note=True, tone="danger")] if decide else ())


def _papers(school_id):
    from apps.hr.models import StaffDocumentRequest

    return StaffDocumentRequest.objects.filter(school_id=school_id).select_related("staff")


def _concern_item(entry, *, decide_by=None, state=""):
    from apps.teacher_portal.grievances import escalation_people

    actions = []
    if decide_by:
        url = reverse("inbox-concern", args=[entry.pk])
        actions = [action("Send answer", url, {"action": "answer"}, needs_note=True)]
        people = [p for p in escalation_people(entry.school_id) if p["id"] != decide_by.pk] if entry.student_id else []
        if people:
            actions.append(action("Pass on", url, {"action": "pass_on"}, tone="plain", people=people))
    return item(
        "concern", entry.pk, "Concerns and complaints", f"Concern about {name_of(entry.student)}" if entry.student_id else "Complaint",
        who=" · ".join(filter(None, [entry.complaint_by, entry.student_id and class_of(entry.student)])), detail=entry.description, since=entry.created_at,
        state=state or ("Answered" if entry.action_taken else f"Waiting for {name_of(entry.assigned_to)}" if entry.assigned_to_id else "Waiting"),
        tone="yes" if entry.action_taken else "wait", file_url=entry.file.url if entry.file else "", answer=entry.action_taken, actions=actions)


def _concerns(school_id):
    from apps.admissions.models import ComplaintEntry

    return ComplaintEntry.objects.filter(school_id=school_id).select_related("student__current_class", "student__current_section", "assigned_to", "created_by")


def _book_item(row, *, decide=False):
    url = f"/api/v1/library/book-requests/{row.pk}/review/"
    return item(
        "book", row.pk, "Library", f"Book request: {row.title}", who=name_of(row.requested_by), detail=row.notes, since=row.created_at,
        state=row.get_status_display(), tone={"pending": "wait", "rejected": "no"}.get(row.status, "yes"), answer=row.review_note,
        actions=[action("Approve", url, {"status": "approved"}), action("Reject", url, {"status": "rejected"}, needs_note=True, tone="danger")] if decide else ())


def _plan_item(plan):
    url = f"/api/v1/academics/lesson-planners/{plan.pk}/review/"
    return item(
        "plan", plan.pk, "Lesson plans", f"Lesson plan: {plan.lesson.lesson_title if plan.lesson_id else plan.subject}",
        who=" · ".join(filter(None, [name_of(plan.teacher), str(plan.subject or ""), " ".join(filter(None, [plan.school_class and plan.school_class.name, plan.section and plan.section.name]))])),
        since=plan.submitted_at or plan.created_at, state="Waiting for review", link="/academics/planning-studio",
        actions=[action("Approve", url, {"workflow_status": "approved"}, "notes"), action("Ask for changes", url, {"workflow_status": "revision_requested"}, "notes", needs_note=True, tone="danger")])


def _heaps(user):
    """Work that has its own page and comes in numbers: one line each, with the way there."""
    from apps.communication.models import InAppMessage
    from apps.exams.models import ExamResultModerationFlag
    from apps.fees.models import Payment
    from apps.transport.models import StudentTransportAllocation

    def may(code):
        return is_admin(user) or user.has_permission_code(code)

    school, found = user.school_id, []
    if may("examination.result_publish.edit"):
        found.append((ExamResultModerationFlag.objects.filter(school_id=school, status="pending").count(), "Examination", "mark to check before results go out", "marks to check before results go out", "/exams/result-publish"))
    if may("fees.fees_collection.edit"):
        found.append((Payment.objects.filter(student__school_id=school, status__startswith="pending_").count(), "Fees", "payment to confirm", "payments to confirm", "/fees/collection"))
    if may("transport.allocation.edit"):
        found.append((StudentTransportAllocation.objects.filter(student__school_id=school, status="pending").count(), "Transport", "student waiting for a bus seat", "students waiting for a bus seat", "/transport/allocation"))
    page = {"parent": "/parent/messages", "teacher": "/teacher/messages"}.get(user.resolve_portal_type(), "/utilities/chat")
    found.append((InAppMessage.objects.filter(recipient=user, is_read=False).count(), "Messages", "unread message", "unread messages", page))
    return [item("heap", link, group, f"{count} {one if count == 1 else many}", state="Open the page", link=link) for count, group, one, many, link in found if count]


# ── The three lists ──────────────────────────────────────────────────────────

def waiting(user):
    """(what this person has to do, what waits for somebody else and an admin may settle)."""
    from apps.academics.models import LessonPlanner
    from apps.library.models import BookRequest

    school = user.school_id
    portal = user.resolve_portal_type()
    if portal in ("parent", "student"):
        return _heaps(user), []
    rows, elsewhere = waiting_for(user)
    mine, others = [request_item(r, decide=True) for r in rows], [request_item(r, decide=True) for r in elsewhere]

    leave_mine, leave_others = _leave_waiting(user, "/teacher/leave" if portal == "teacher" else "/hr/leave")
    mine, others = mine + leave_mine, others + leave_others

    concerns = _concerns(school).filter(action_taken="")
    handles = is_admin(user) or user.has_permission_code("admin_section.complaint.edit")
    for entry in (concerns if handles else concerns.filter(assigned_to=user))[:LIMIT]:
        own = entry.assigned_to_id in (user.pk, None)
        if own and entry.created_by_id == user.pk and not is_admin(user) and entry.assigned_to_id is None and entry.student_id:
            continue
        (mine if own else others).append(_concern_item(entry, decide_by=user, state="Waiting for your answer" if own else ""))

    if is_admin(user) or user.has_permission_code("human_resource.staff.edit"):
        papers = _papers(school).filter(status="pending")
        if not is_admin(user):
            papers = papers.exclude(staff__user=user)
        mine += [_paper_item(r, decide=True) for r in papers.order_by("created_at")[:LIMIT]]
    if is_admin(user) or user.has_permission_code("library.book_requests.review"):
        mine += [_book_item(r, decide=True) for r in BookRequest.objects.filter(school_id=school, status="pending").select_related("requested_by").order_by("created_at")[:LIMIT]]
    if is_admin(user) or user.has_permission_code("academics.lesson_planner.edit"):
        plans = LessonPlanner.objects.filter(school_id=school, workflow_status__in=("submitted", "under_review")).exclude(teacher=user)
        mine += [_plan_item(p) for p in plans.select_related("lesson", "subject", "teacher", "school_class", "section").order_by("submitted_at")[:LIMIT]]
    return sorted(mine, key=lambda i: i["since"] or "") + _heaps(user), sorted(others, key=lambda i: i["since"] or "")


def sent(user):
    """What this person asked for, newest first, with the answers."""
    from apps.library.models import BookRequest

    school = user.school_id
    found = [request_item(r, user=user) for r in Request.objects.filter(school_id=school, raised_by=user).exclude(status=Request.WITHDRAWN).select_related(
        "student__current_class", "student__current_section", "staff", "raised_by", "passed_on_by")[:LIMIT]]
    found += [_concern_item(e) for e in _concerns(school).filter(created_by=user, student__isnull=False)[:LIMIT]]
    if user.resolve_portal_type() not in ("parent", "student"):
        found += [_leave_item(r) for r in _leaves(school).filter(staff__user=user).order_by("-created_at")[:LIMIT]]
        found += [_paper_item(r, take_back=f"/api/v1/hr/document-requests/{r.pk}/" if r.status == "pending" else "") for r in _papers(school).filter(staff__user=user)[:LIMIT]]
        found += [_book_item(r) for r in BookRequest.objects.filter(school_id=school, requested_by=user).select_related("requested_by")[:LIMIT]]
    return sorted(found, key=lambda i: i["since"], reverse=True)


def decided(user):
    """What this person settled in the last 90 days, newest first."""
    from datetime import timedelta

    since, school = timezone.now() - timedelta(days=90), user.school_id
    found = [(r.decided_at, request_item(r)) for r in Request.objects.filter(school_id=school, decided_by=user, decided_at__gte=since).select_related(
        "student__current_class", "student__current_section", "staff", "raised_by", "passed_on_by")[:LIMIT]]
    found += [(r.updated_at, _paper_item(r)) for r in _papers(school).filter(decided_by=user, updated_at__gte=since)[:LIMIT]]
    found += [(r.updated_at, _leave_item(r)) for r in _leaves(school).filter(approval_steps__acted_by=user, updated_at__gte=since).distinct()[:LIMIT]]
    found += [(e.updated_at, _concern_item(e)) for e in _concerns(school).filter(assigned_to=user, updated_at__gte=since).exclude(action_taken="")[:LIMIT]]
    return [row for _, row in sorted(found, key=lambda pair: pair[0], reverse=True)]


def may_raise(user):
    """The kinds this person can ask for."""
    from apps.hr.models import Staff
    from apps.teacher_portal.utils import get_attendance_scope

    if user.resolve_portal_type() == "parent":
        are = {"parent"}
    else:
        are = {"staff"} if Staff.objects.filter(user=user, school_id=user.school_id).exists() else set()
        if get_attendance_scope(user):
            are.add("class_teacher")
    return [kind for kind, rule in KINDS.items() if are & set(rule.raised_by)]
