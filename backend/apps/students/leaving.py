"""A student leaves the school: passes out, takes a transfer or stops coming.

Staff are walked through what must be settled first. What the ERP can see for itself (dues, library
books, the bus seat) it checks; the rest is ticked. Finishing closes the record, ends transport and
library membership and, when staff agree, switches off the parent's login. Everything can be undone.
"""
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions, serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import ExactCode, user_may
from apps.core.models import Class

from .models import Student, StudentLeaving, StudentRecordAudit, StudentTransferHistory

SEE, CHANGE = ExactCode("student_info.student_list.view"), ExactCode("student_info.add_student.edit")
BOARD_CLASSES = {"Grade 10", "Grade 12"}  # students may pass out here even when the school goes further
STATUS_AFTER = {StudentLeaving.PASSED_OUT: "passed_out", StudentLeaving.TRANSFER: "transferred", StudentLeaving.LEFT: "dropped"}
GONE = tuple(STATUS_AFTER.values())

# key, what to do, who it is for, where it is done
BY_HAND = (
    ("results", "Give the final marksheet or report card", (StudentLeaving.PASSED_OUT,), ""),
    ("certificate", "Make and give the Transfer Certificate", tuple(STATUS_AFTER), "/administration/generate-certificate"),
    ("originals", "Give back original documents the school is keeping", tuple(STATUS_AFTER), ""),
    ("id_card", "Collect the student's ID card", tuple(STATUS_AFTER), ""),
)


def visible_to_parent():
    """Children a parent sees: those studying here, and those who left while the parent's access was kept on."""
    kept = StudentLeaving.objects.filter(student=OuterRef("pk"), status=StudentLeaving.FINISHED, parent_access_kept=True)
    return Q(status="active") | (Q(status__in=GONE) & Q(Exists(kept)))


def can_pass_out(school_class):
    """The school's own last class, or a board class."""
    if school_class is None:
        return False
    if Class.normalize_name(school_class.name) in BOARD_CLASSES:
        return True
    names = Class.objects.filter(school_id=school_class.school_id, is_active=True).values_list("name", flat=True)
    known = [order for order in map(Class.resolve_numeric_order, names) if order < 1000]
    return bool(known) and Class.resolve_numeric_order(school_class.name) == max(known)


def _rupees(amount):
    return f"₹{amount:,.2f}"


def _automatic(student):
    """[(key, label, still open, detail, where to settle it)] for what the ERP knows."""
    from apps.fees.services import FeeService
    from apps.library.models import BookIssue

    owed = FeeService.student_balance(student=student)
    books = list(BookIssue.objects.filter(member__student=student, status=BookIssue.STATUS_ISSUED).select_related("book"))
    return [
        ("dues", "Fees are settled", owed > 0,
         f"{_rupees(owed)} is still owed, counting fees that are not due yet." if owed > 0 else "Nothing is owed.", "/fees/collection"),
        ("books", "Library books are returned", bool(books),
         "Still out: " + ", ".join(loan.book.title for loan in books) if books else "No books are out.", "/library/issue-desk"),
    ]


def checklist(leaving):
    """Every step with its state. An open automatic step can only be passed with a written reason."""
    ticks, rows = leaving.ticks or {}, []
    for key, label, is_open, detail, link in _automatic(leaving.student):
        tick = ticks.get(key)
        rows.append({"key": key, "label": label, "automatic": True, "done": not is_open or bool(tick), "settled": not is_open,
                     "detail": detail, "link": link, "tick": tick if is_open else None})
    for key, label, kinds, link in BY_HAND:
        if leaving.kind in kinds:
            rows.append({"key": key, "label": label, "automatic": False, "done": key in ticks, "settled": key in ticks,
                         "detail": "", "link": link, "tick": ticks.get(key)})
    return rows


def parent_access(student):
    """What happens to the main parent's login when this student leaves."""
    guardian = student.guardian
    user = guardian.user if guardian else None
    if user is None:
        return {"has_login": False, "can_switch_off": False, "note": "The parent has no login.", "name": guardian.full_name if guardian else ""}
    others = list(Student.objects.filter(guardian=guardian, status="active", is_deleted=False).exclude(pk=student.pk).order_by("first_name").values_list("first_name", flat=True))
    answer = {"has_login": True, "name": guardian.full_name, "username": user.username, "can_switch_off": False, "note": ""}
    if others:
        answer["note"] = f"{guardian.full_name} still has {', '.join(others)} in this school, so the login stays on. Only this child is removed from it."
    elif user.resolve_portal_type() != "parent":
        answer["note"] = f"{guardian.full_name} also works here, so the login stays on."
    elif not user.access_status:
        answer["note"] = "This login is already switched off."
    else:
        answer.update(can_switch_off=True, note=f"{guardian.full_name} has no other child in this school.")
    return answer


def _log(request, student, note, **data):
    StudentRecordAudit.objects.create(school_id=student.school_id, student=student, action=StudentRecordAudit.ACTION_UPDATE,
                                      performed_by=request.user, note=note, metadata=data)


def still_open(leaving):
    return [row["label"] for row in checklist(leaving) if not row["done"]]


@transaction.atomic
def finish(leaving, request, *, switch_off_parent):
    """Close the record. Raises ValidationError while a step is open."""
    leaving = StudentLeaving.objects.select_for_update().select_related("student__guardian__user", "student__user").get(pk=leaving.pk)
    student = leaving.student
    if leaving.status != StudentLeaving.OPEN:
        raise ValidationError({"detail": "These leaving steps are already finished."})
    if waiting := still_open(leaving):
        raise ValidationError({"detail": "Still to do: " + "; ".join(waiting) + "."})
    if leaving.leaving_date > timezone.localdate():
        raise ValidationError({"detail": f"The last day is {leaving.leaving_date:%d %b %Y}. Finish on or after that day."})

    access, switched_off = parent_access(student), []
    if switch_off_parent and access["can_switch_off"]:
        switched_off.append(student.guardian.user)
    if student.user_id and student.user.access_status:
        switched_off.append(student.user)
    for user in switched_off:
        user.access_status = False
        user.save(update_fields=["access_status"])

    from apps.library.models import BookIssue, LibraryMember
    from apps.transport.models import StudentTransportAllocation
    from apps.transport.services.allocations import mirror_to_student

    had_seat = False
    for seat in StudentTransportAllocation.objects.filter(student=student):
        had_seat = had_seat or seat.status == "allocated"
        seat.status = "pending"
        mirror_to_student(seat)
        seat.delete()
    # A member who still has a book (allowed with a reason) stays a member, so the book can be returned.
    has_books = Exists(BookIssue.objects.filter(member=OuterRef("pk"), status=BookIssue.STATUS_ISSUED))
    closed = LibraryMember.objects.filter(student=student, is_active=True).exclude(has_books).update(is_active=False)

    student.refresh_from_db(fields=["transport_route", "vehicle"])
    student.status, student.is_active, student.is_disabled = STATUS_AFTER[leaving.kind], False, True
    student.save(update_fields=["status", "is_active", "is_disabled", "updated_at"])
    if leaving.kind == StudentLeaving.TRANSFER:
        StudentTransferHistory.objects.create(student=student, from_school_id=student.school_id, note=leaving.new_school or leaving.reason)

    leaving.status, leaving.finished_by, leaving.finished_at = StudentLeaving.FINISHED, request.user, timezone.now()
    leaving.logins_off = [user.pk for user in switched_off]
    leaving.library_closed, leaving.seat_freed = bool(closed), had_seat
    leaving.parent_access_kept = access["has_login"] and access["can_switch_off"] and not switch_off_parent
    leaving.save(update_fields=["status", "finished_by", "finished_at", "logins_off", "library_closed", "seat_freed", "parent_access_kept", "updated_at"])
    _log(request, student, f"Left the school: {leaving.get_kind_display()}, last day {leaving.leaving_date:%d %b %Y}",
         kind=leaving.kind, logins_off=leaving.logins_off, steps=leaving.ticks)
    return leaving


@transaction.atomic
def come_back(student, request):
    """Undo: the student is studying here again and what finishing switched off works again. Returns what staff must still do."""
    from apps.library.models import LibraryMember
    from apps.users.models import User

    leaving = StudentLeaving.objects.select_for_update().filter(student=student, status=StudentLeaving.FINISHED).order_by("-finished_at").first()
    if leaving:
        User.objects.filter(pk__in=leaving.logins_off or [], school_id=student.school_id).update(access_status=True)
        if leaving.library_closed:
            LibraryMember.objects.filter(student=student).update(is_active=True)
        leaving.status = StudentLeaving.UNDONE
        leaving.save(update_fields=["status", "updated_at"])
    student.status, student.is_active, student.is_disabled = "active", True, False
    student.save(update_fields=["status", "is_active", "is_disabled", "updated_at"])
    _log(request, student, "Student is back in the school")
    return "Give the bus seat again in Transport, it was freed." if leaving and leaving.seat_freed else ""


class LeavingSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    admission_no = serializers.CharField(source="student.admission_no", read_only=True)
    class_name = serializers.SerializerMethodField()
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)
    finished_by_name = serializers.SerializerMethodField()

    class Meta:
        model = StudentLeaving
        fields = ["id", "student", "student_name", "admission_no", "class_name", "kind", "kind_label", "leaving_date", "reason", "new_school",
                  "status", "finished_at", "finished_by_name"]
        read_only_fields = ["id", "student", "status", "finished_at"]

    def get_student_name(self, obj):
        return f"{obj.student.first_name} {obj.student.last_name}".strip()

    def get_class_name(self, obj):
        return " ".join(part.name for part in (obj.student.current_class, obj.student.current_section) if part)

    def get_finished_by_name(self, obj):
        return (obj.finished_by.get_full_name() or obj.finished_by.username) if obj.finished_by else ""

    def validate(self, data):
        kind = data.get("kind", getattr(self.instance, "kind", ""))
        student = self.context["student"]
        if kind == StudentLeaving.PASSED_OUT and not can_pass_out(student.current_class):
            raise ValidationError({"kind": "Only students of the school's last class, Grade 10 or Grade 12 can pass out. Choose Transfer or Left instead."})
        if kind == StudentLeaving.LEFT and not (data.get("reason") or getattr(self.instance, "reason", "")).strip():
            raise ValidationError({"reason": "Please write why the student is leaving."})
        if data.get("leaving_date") and student.created_at and data["leaving_date"].year < 2000:
            raise ValidationError({"leaving_date": "Please check the last day."})
        return data


def full_answer(leaving):
    data = LeavingSerializer(leaving).data
    data["steps"] = checklist(leaving) if leaving.status == StudentLeaving.OPEN else []
    data["parent"] = parent_access(leaving.student)
    return data


class _LeavingView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not request.user.school_id or not user_may(request, SEE if request.method == "GET" else CHANGE):
            raise PermissionDenied("You do not have permission to do this.")

    def leavings(self):
        return StudentLeaving.objects.filter(school_id=self.request.user.school_id).select_related(
            "student__current_class", "student__current_section", "student__guardian__user", "finished_by")

    def student(self, pk):
        return get_object_or_404(Student.objects.select_related("current_class", "current_section", "guardian__user"),
                                 pk=pk, school_id=self.request.user.school_id, is_deleted=False)


class LeavingList(_LeavingView):
    """GET ?status=open|finished: who is leaving or has left. POST: start the steps for many students at once."""

    def get(self, request):
        rows = self.leavings()
        if (state := request.query_params.get("status")) in {StudentLeaving.OPEN, StudentLeaving.FINISHED}:
            rows = rows.filter(status=state)
        rows = rows.order_by("-updated_at")[:500]
        answer = LeavingSerializer(rows, many=True).data
        if state == StudentLeaving.OPEN:
            for row, leaving in zip(answer, rows):
                row["still_open"] = still_open(leaving)
        return Response(answer)

    @transaction.atomic
    def post(self, request):
        ids = request.data.get("students")
        if not isinstance(ids, list) or not ids or len(ids) > 200 or not all(str(i).isdigit() for i in ids):
            raise ValidationError({"detail": "Choose the students first, 200 at most."})
        students = Student.objects.select_for_update(of=("self",)).filter(  # two people starting the same class wait for each other
            pk__in=ids, school_id=request.user.school_id, status="active", is_deleted=False).select_related("current_class")
        started, skipped = 0, []
        for student in students:
            form = LeavingSerializer(data=request.data, context={"student": student})
            if not form.is_valid():
                skipped.append(f"{student.first_name} {student.last_name}: {' '.join(str(m[0]) for m in form.errors.values())}".strip())
                continue
            _, new = StudentLeaving.objects.get_or_create(student=student, status=StudentLeaving.OPEN, defaults={
                **form.validated_data, "school_id": student.school_id, "started_by": request.user})
            started += new
        return Response({"started": started, "skipped": skipped}, status=201)


class LeavingFinishMany(_LeavingView):
    """Finish those with nothing left to do; say what the others still need."""

    def post(self, request):
        ids = request.data.get("ids")
        if not isinstance(ids, list) or not ids or not all(str(i).isdigit() for i in ids):
            raise ValidationError({"detail": "Choose the students first."})
        finished, waiting = 0, []
        for leaving in self.leavings().filter(pk__in=ids, status=StudentLeaving.OPEN):
            try:
                finish(leaving, request, switch_off_parent=request.data.get("switch_off_parent") is not False)
                finished += 1
            except ValidationError as problem:
                waiting.append({"id": leaving.pk, "student": LeavingSerializer(leaving).data["student_name"], "why": str(problem.detail["detail"])})
        return Response({"finished": finished, "waiting": waiting})


class StudentLeavingView(_LeavingView):
    """One student's steps. GET what is open or last finished, POST start or change, DELETE give up the steps."""

    def _open(self, pk):
        return self.leavings().filter(student_id=pk, status=StudentLeaving.OPEN).first()

    def get(self, request, pk):
        student = self.student(pk)
        leaving = self._open(pk) or self.leavings().filter(student=student, status=StudentLeaving.FINISHED).order_by("-finished_at").first()
        return Response({"leaving": full_answer(leaving) if leaving else None, "can_pass_out": can_pass_out(student.current_class),
                         "parent": parent_access(student), "today": timezone.localdate()})

    @transaction.atomic
    def post(self, request, pk):
        student = get_object_or_404(Student.objects.select_for_update(of=("self",)).filter(school_id=request.user.school_id, is_deleted=False), pk=pk)
        if student.status in GONE:
            raise ValidationError({"detail": "This student has already left the school."})
        leaving = self._open(pk)
        form = LeavingSerializer(leaving, data=request.data, partial=leaving is not None, context={"student": student})
        form.is_valid(raise_exception=True)
        if leaving is None:
            leaving = form.save(student=student, school_id=student.school_id, started_by=request.user)
        else:
            leaving = form.save()
        self._tick(leaving, request)
        return Response(full_answer(leaving))

    def _tick(self, leaving, request):
        """{"tick": {"key": "id_card", "done": true, "note": ""}}"""
        tick = request.data.get("tick")
        if not isinstance(tick, dict):
            return
        row = next((r for r in checklist(leaving) if r["key"] == tick.get("key")), None)
        if row is None:
            raise ValidationError({"detail": "There is no such step."})
        ticks, note = dict(leaving.ticks or {}), str(tick.get("note") or "").strip()[:300]
        if not tick.get("done"):
            ticks.pop(row["key"], None)
        elif row["automatic"] and row["settled"]:
            return
        elif row["automatic"] and len(note) < 5:
            raise ValidationError({"detail": f"{row['detail']} Settle it first, or write why the student may leave anyway."})
        else:
            ticks[row["key"]] = {"by": request.user.get_full_name() or request.user.username, "at": timezone.now().isoformat(), "note": note, "seen": row["detail"]}
        leaving.ticks = ticks
        leaving.save(update_fields=["ticks", "updated_at"])

    def delete(self, request, pk):
        leaving = self._open(pk)
        if leaving:
            leaving.delete()
        return Response(status=204)


class StudentLeavingFinish(_LeavingView):
    def post(self, request, pk):
        leaving = get_object_or_404(self.leavings(), student_id=pk, status=StudentLeaving.OPEN)
        finish(leaving, request, switch_off_parent=request.data.get("switch_off_parent") is not False)
        return Response(full_answer(self.leavings().get(pk=leaving.pk)))


class StudentComeBack(_LeavingView):
    def post(self, request, pk):
        student = self.student(pk)
        if student.status not in GONE and not student.is_disabled:
            raise ValidationError({"detail": "This student has not left the school."})
        reminder = come_back(student, request)
        return Response({"message": f"{student.first_name} is back in the school. {reminder}".strip()})
