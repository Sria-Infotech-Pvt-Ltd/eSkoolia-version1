import json

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.communication import events
from apps.core.uploads import upload_problem
from apps.students.leaving import visible_to_parent
from apps.students.models import Student, StudentDocument
from apps.teacher_portal.utils import get_attendance_scope

from . import kinds, sources
from .models import Request
from .people import is_admin, may_decide

BOXES = {"sent": sources.sent, "done": sources.decided}


class BelongsToASchool(BasePermission):
    message = "This login has no school, so it has no inbox."

    def has_permission(self, request, view):
        return bool(request.user.school_id)


class InboxView(APIView):
    """
    GET /api/v1/inbox/            what waits for me, and (for admins) what waits for others
    GET /api/v1/inbox/?box=sent   what I asked for, with the answers. Opening it marks the answers as seen
    GET /api/v1/inbox/?box=done   what I settled
    """

    permission_classes = [IsAuthenticated, BelongsToASchool]

    def get(self, request):
        box = request.query_params.get("box") or "waiting"
        if box == "waiting":
            mine, others = sources.waiting(request.user)
            return Response({"results": mine, "others": others})
        if box not in BOXES:
            raise ValidationError({"box": "Choose waiting, sent or done."})
        rows = BOXES[box](request.user)
        if box == "sent":
            Request.objects.filter(raised_by=request.user, answer_seen=False).update(answer_seen=True)
        return Response({"results": rows, "others": []})


class InboxCountView(APIView):
    """GET /api/v1/inbox/count/: for the badge. Things to do, and answers not opened yet."""

    permission_classes = [IsAuthenticated, BelongsToASchool]

    def get(self, request):
        waiting = len(sources.waiting(request.user)[0])
        answers = Request.objects.filter(raised_by=request.user, answer_seen=False).count()
        return Response({"waiting": waiting, "answers": answers, "total": waiting + answers})


def _children(user):
    guardian = getattr(user, "guardian_profile", None)
    if user.resolve_portal_type() != "parent" or guardian is None:
        return Student.objects.none()
    return Student.objects.filter(visible_to_parent(), school_id=user.school_id, guardian=guardian)


def _my_class(user):
    found = Student.objects.none()
    for class_id, section_id in get_attendance_scope(user):
        found |= Student.objects.filter(school_id=user.school_id, status="active", current_class_id=class_id, current_section_id=section_id)
    return found


class RequestListView(APIView):
    """
    GET  /api/v1/inbox/requests/   what the form needs: the kinds I may raise, the students, and what the school has now
    POST /api/v1/inbox/requests/   {kind, student?, for_date?, changes?, subject?, reason, file?}
    """

    permission_classes = [IsAuthenticated, BelongsToASchool]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        user, may = request.user, sources.may_raise(request.user)
        parent = user.resolve_portal_type() == "parent"
        students = (_children(user) if parent else _my_class(user)).select_related("current_class", "current_section", "guardian")
        staff = None if parent else user.school.staff_members.filter(user=user).first()
        return Response({
            "kinds": [{"value": kind, "label": label} for kind, label in Request.KIND_CHOICES if kind in may],
            "concern": parent,
            "students": [{
                "id": s.pk, "name": sources.name_of(s), "class_name": sources.class_of(s), **({"now": kinds.student_details(s)} if parent else {}),
            } for s in sorted(students, key=sources.name_of)],
            "now": kinds.staff_details(staff) if staff else {},
            "staff_details": kinds.STAFF_DETAILS, "student_details": {**kinds.STUDENT_ADDRESS, **kinds.GUARDIAN_DETAILS},
            "marks": {"staff_attendance": kinds.STAFF_MARKS, "student_attendance": kinds.STUDENT_MARKS},
            "documents": dict(StudentDocument.DOCUMENT_TYPES), "certificates": kinds.CERTIFICATES, "days_back": kinds.DAYS_BACK,
        })

    def post(self, request):
        user, data = request.user, request.data
        kind = data.get("kind")
        if kind not in sources.may_raise(user):
            raise PermissionDenied("You cannot send this request.")
        student = staff = None
        parent = user.resolve_portal_type() == "parent"
        if kind.startswith("staff_"):
            staff = user.school.staff_members.get(user=user)
        else:
            pk = str(data.get("student") or "")
            student = (_children(user) if parent else _my_class(user)).select_related("guardian", "school").filter(pk=pk).first() if pk.isdigit() else None
            if student is None:
                raise ValidationError({"student": "Pick the student."})
        changes = data.get("changes") or {}
        if isinstance(changes, str):
            try:
                changes = json.loads(changes)
            except ValueError:
                changes = None
        if not isinstance(changes, dict):
            raise ValidationError({"changes": "This could not be read."})
        file, reason = request.FILES.get("file"), str(data.get("reason") or "").strip()[:1000]
        if file and (problem := upload_problem(file)):
            raise ValidationError({"file": problem})
        try:
            for_date = parse_date(str(data.get("for_date") or ""))
        except ValueError:
            for_date = None
        kept = kinds.prepare(kind, student=student, staff=staff, for_date=for_date, changes=changes, subject=str(data.get("subject") or ""), reason=reason, file=file)

        same = Request.objects.filter(school=user.school, kind=kind, student=student, staff=staff, status=Request.PENDING, for_date=kept["for_date"], subject=kept["subject"])
        if same.exists():
            raise ValidationError({"detail": "The same request is already waiting. You can take it back and send it again."})
        from apps.academics.class_teachers import class_teachers_of

        to_teacher = kinds.KINDS[kind].teacher_first and parent and bool(class_teachers_of(student))
        with transaction.atomic():
            row = Request.objects.create(
                school=user.school, kind=kind, raised_by=user, student=student, staff=staff, reason=reason, with_office=not to_teacher,
                file=file or "", file_name=(file.name[:255] if file else ""), **kept)
            events.request_raised(row)
        return Response(sources.request_item(row, user=user), status=status.HTTP_201_CREATED)


class RequestView(APIView):
    """DELETE /api/v1/inbox/requests/<id>/: take back my own while it waits."""

    permission_classes = [IsAuthenticated, BelongsToASchool]

    def delete(self, request, pk):
        with transaction.atomic():
            row = get_object_or_404(Request.objects.select_for_update(), pk=pk, raised_by=request.user, school_id=request.user.school_id)
            if row.status != Request.PENDING:
                raise ValidationError({"detail": "This has been decided already."})
            row.status = Request.WITHDRAWN
            row.save(update_fields=["status", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class RequestDecideView(APIView):
    """POST /api/v1/inbox/requests/<id>/decide/ {action: approve | reject | pass_on, note}"""

    permission_classes = [IsAuthenticated, BelongsToASchool]

    @transaction.atomic
    def post(self, request, pk):
        user, note = request.user, str(request.data.get("note") or "").strip()[:500]
        row = get_object_or_404(
            Request.objects.select_for_update(of=("self",)).select_related("student", "staff", "raised_by", "school"), pk=pk, school_id=user.school_id)
        if row.status != Request.PENDING:
            raise ValidationError({"detail": "This has been decided already."})
        if not may_decide(user, row):
            raise NotFound("Not found.")  # the same answer as for a request that does not exist
        wanted = request.data.get("action")
        if wanted == "pass_on":
            if row.with_office:
                raise ValidationError({"action": "The office has this already."})
            row.with_office, row.passed_on_by, row.passed_on_note = True, user, note
            row.save(update_fields=["with_office", "passed_on_by", "passed_on_note", "updated_at"])
            events.request_raised(row)
            return Response(sources.request_item(row))
        if wanted not in ("approve", "reject"):
            raise ValidationError({"action": "Choose approve, reject or pass on."})
        if not note and (wanted == "reject" or row.kind in ("staff_other", "student_other")):
            raise ValidationError({"note": "Please write a short answer."})
        if wanted == "approve":
            kinds.apply(row, user)
        row.status = Request.APPROVED if wanted == "approve" else Request.REJECTED
        row.answer, row.decided_by, row.decided_at, row.answer_seen = note, user, timezone.now(), False
        row.save(update_fields=["status", "answer", "decided_by", "decided_at", "answer_seen", "updated_at"])
        events.request_decided(row)
        return Response(sources.request_item(row))


class ConcernListView(APIView):
    """POST /api/v1/inbox/concerns/ {student, description, to: class_teacher | principal, file?}: a parent raises a concern.

    It is kept as a complaint of the school, so the office sees it on its Complaints page from the start.
    """

    permission_classes = [IsAuthenticated, BelongsToASchool]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        from apps.academics.class_teachers import class_teachers_of
        from apps.admissions.models import ComplaintEntry, ComplaintSource
        from apps.teacher_portal.grievances import escalation_people

        user, pk = request.user, str(request.data.get("student") or "")
        student = _children(user).select_related("guardian", "school", "current_class", "current_section").filter(pk=pk).first() if pk.isdigit() else None
        if student is None:
            raise ValidationError({"student": "Pick the child."})
        text, file = str(request.data.get("description") or "").strip(), request.FILES.get("file")
        if not 10 <= len(text) <= 2000:
            raise ValidationError({"description": "Please describe it in a sentence or two."})
        if file and (problem := upload_problem(file)):
            raise ValidationError({"file": problem})
        teachers = class_teachers_of(student) if request.data.get("to") != "principal" else []
        head = next(iter(escalation_people(student.school_id)), None)
        entry = ComplaintEntry.objects.create(
            school=student.school, student=student, created_by=user, assigned_to_id=teachers[0].pk if teachers else head and head["id"], date=timezone.localdate(),
            complaint_by=student.guardian.full_name, phone=student.guardian.phone, description=text, file=file,
            complaint_source=ComplaintSource.objects.get_or_create(school=student.school, name="Parent")[0])
        events.concern_waiting(entry, by=user)
        return Response(sources._concern_item(entry), status=status.HTTP_201_CREATED)


class ConcernView(APIView):
    """POST /api/v1/inbox/concerns/<id>/ {action: answer | pass_on, note, to?} by the person it waits for, or the office."""

    permission_classes = [IsAuthenticated, BelongsToASchool]

    @transaction.atomic
    def post(self, request, pk):
        from apps.admissions.models import ComplaintEntry
        from apps.teacher_portal.grievances import escalation_people

        user, note = request.user, str(request.data.get("note") or "").strip()[:500]
        entry = get_object_or_404(ComplaintEntry.objects.select_for_update(of=("self",)).select_related("student", "created_by"), pk=pk, school_id=user.school_id)
        if entry.assigned_to_id != user.pk and not is_admin(user) and not user.has_permission_code("admin_section.complaint.edit"):
            raise NotFound("Not found.")
        if entry.action_taken:
            raise ValidationError({"detail": "This has been answered already."})
        if request.data.get("action") == "answer":
            if not note:
                raise ValidationError({"note": "Please write the answer."})
            entry.action_taken, entry.assigned_to = note, entry.assigned_to or user
            entry.save(update_fields=["action_taken", "assigned_to", "updated_at"])
            if entry.student_id and entry.created_by_id != user.pk:
                events.grievance_answered(entry)
        elif request.data.get("action") == "pass_on":
            to = next((p for p in escalation_people(entry.school_id) if str(p["id"]) == str(request.data.get("to")) and p["id"] != user.pk), None)
            if to is None:
                raise ValidationError({"to": "Pick the principal or an admin of your school."})
            entry.assigned_to_id = to["id"]
            entry.description = f"{entry.description}\n\nPassed on by {sources.name_of(user)} on {sources.day(timezone.localdate())}" + (f": {note}" if note else ".")
            entry.save(update_fields=["assigned_to", "description", "updated_at"])
            entry = ComplaintEntry.objects.select_related("student", "assigned_to", "school").get(pk=entry.pk)
            events.concern_waiting(entry, by=user)
        else:
            raise ValidationError({"action": "Choose answer or pass on."})
        return Response(sources._concern_item(entry))
