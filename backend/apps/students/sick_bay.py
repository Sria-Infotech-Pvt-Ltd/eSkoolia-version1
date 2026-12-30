"""The school's sick bay: who is there now, what was done, and telling the parent.

Staff may set any status at any time, so a wrong click is put right with another one. A visit that is
finished can be opened again on the same day. The parent gets the first message once, whatever is clicked
later. Every step is kept as a line in SickBayNote, with the person and the time.
"""
from collections import Counter
from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Count, Prefetch, Q
from django.db.models.functions import Lower, Trim
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import permissions, serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import user_may
from apps.communication import events
from apps.core.name_search import full_name_q

from .health import health_brief, medical_card
from .lookup import class_of, contacts_of, find_students, student_line
from .models import SickBayNote, SickBayVisit, Student

CODE = "student_info.sick_bay.view"
OFTEN_DAYS = 30
PAGE = 25
MESSAGE, CALL = "message", "call"


def _name(person):
    return f"{person.first_name} {person.last_name}".strip()


def _has_login(student):
    guardian = student.guardian
    return bool(guardian and guardian.user_id and guardian.user.is_active)


class NoteSerializer(serializers.ModelSerializer):
    by_name = serializers.SerializerMethodField()
    temperature = serializers.DecimalField(max_digits=4, decimal_places=1, required=False, allow_null=True, min_value=Decimal(90), max_value=Decimal(110),
                                           error_messages=dict.fromkeys(("invalid", "min_value", "max_value", "max_digits", "max_whole_digits", "max_decimal_places"),
                                                                        "Write the temperature in °F, between 90 and 110."))

    class Meta:
        model = SickBayNote
        fields = ["id", "kind", "text", "temperature", "at", "by_name"]
        read_only_fields = ["kind", "at"]
        extra_kwargs = {"text": {"max_length": 300}}

    def get_by_name(self, note):
        return (_name(note.by) or note.by.username) if note.by_id else ""


class VisitSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    class_name = serializers.SerializerMethodField()
    admission_no = serializers.CharField(source="student.admission_no", read_only=True)
    parent_name = serializers.SerializerMethodField()
    parent_phone = serializers.SerializerMethodField()
    parent_has_login = serializers.SerializerMethodField()
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    temperature = serializers.SerializerMethodField()
    can_change = serializers.SerializerMethodField()

    class Meta:
        model = SickBayVisit
        fields = ["id", "student", "student_name", "class_name", "admission_no", "parent_name", "parent_phone", "parent_has_login", "complaint",
                  "care_given", "status", "status_label", "arrived_at", "parent_told_at", "parent_told_by", "closed_at", "temperature", "can_change"]
        read_only_fields = ["arrived_at", "parent_told_at", "parent_told_by", "closed_at"]

    def get_student_name(self, visit):
        return _name(visit.student)

    def get_class_name(self, visit):
        return class_of(visit.student)

    def get_parent_name(self, visit):
        return visit.student.guardian.full_name if visit.student.guardian_id else ""

    def get_parent_phone(self, visit):
        return visit.student.guardian.phone if visit.student.guardian_id else ""

    def get_parent_has_login(self, visit):
        return _has_login(visit.student)

    def get_temperature(self, visit):
        """The newest reading."""
        return next((str(note.temperature) for note in reversed(visit.notes.all()) if note.temperature is not None), None)

    def get_can_change(self, visit):
        return _may_change(visit)

    def validate_student(self, student):
        if self.instance and student.pk != self.instance.student_id:
            raise ValidationError("The student of a visit cannot be changed. Remove it and add a new one.")
        if student.school_id != self.context["request"].user.school_id or student.is_deleted or student.status != "active":
            raise ValidationError("Student not found.")
        return student


def _may_change(visit):
    return visit.closed_at is None or timezone.localdate(visit.closed_at) == timezone.localdate()


class _SickBayView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not request.user.school_id or not user_may(request, CODE):
            raise PermissionDenied("You do not have permission to do this.")

    def visits(self):
        return SickBayVisit.objects.filter(school_id=self.request.user.school_id).select_related(
            "student__current_class", "student__current_section", "student__guardian__user",
        ).prefetch_related(Prefetch("notes", SickBayNote.objects.select_related("by")))

    def note(self, visit, kind, text="", temperature=None):
        return SickBayNote.objects.create(visit=visit, kind=kind, text=text, temperature=temperature, by=self.request.user)

    def answer(self, pk, code=status.HTTP_200_OK, **extra):
        """The visit as it is now, with its story and what the nurse has to know about the student."""
        visit = self.visits().get(pk=pk)
        recent = SickBayVisit.objects.filter(student_id=visit.student_id, arrived_at__gte=visit.arrived_at - timedelta(days=OFTEN_DAYS), arrived_at__lte=visit.arrived_at)
        return Response({
            **VisitSerializer(visit).data, "notes": NoteSerializer(visit.notes.all(), many=True).data,
            "health": health_brief(visit.student), "medical": medical_card(visit.student), "contacts": contacts_of(visit.student),
            "visits_lately": recent.count(), **extra}, status=code)

    def locked(self, pk):
        return get_object_or_404(self.visits().select_for_update(of=("self",)), pk=pk)

    def data(self, visits):
        """A list of visits. `visits_lately`: how often the student came in the 30 days up to today."""
        visits = list(visits)
        often = Counter(SickBayVisit.objects.filter(
            student_id__in={v.student_id for v in visits}, arrived_at__gte=timezone.now() - timedelta(days=OFTEN_DAYS),
        ).order_by().values_list("student_id", flat=True))
        return [{**row, "visits_lately": often[visit.student_id], "health": health_brief(visit.student)}
                for visit, row in zip(visits, VisitSerializer(visits, many=True).data)]


class SickBayList(_SickBayView):
    """GET: students in care now, then those who left today. GET ?student=ID: that student's past visits."""

    def get(self, request):
        rows = self.visits()
        if (student := request.query_params.get("student")):
            if not student.isdigit():
                raise ValidationError({"student": "Student not found."})
            return Response({"results": VisitSerializer(rows.filter(student_id=student)[:100], many=True).data})
        today = Q(closed_at__date=timezone.localdate())
        return Response({
            "results": self.data(rows.filter(closed_at__isnull=True).order_by("arrived_at")),
            "finished_today": self.data(rows.filter(today).order_by("-closed_at")),
        })

    def post(self, request):
        form = VisitSerializer(data=request.data, context={"request": request})
        form.is_valid(raise_exception=True)
        first = NoteSerializer(data={"temperature": request.data.get("temperature") or None})
        first.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                visit = form.save(school_id=request.user.school_id, status=SickBayVisit.IN_CARE, recorded_by=request.user)
                self.note(visit, SickBayNote.ARRIVED, visit.complaint, first.validated_data.get("temperature"))
                if visit.care_given:
                    self.note(visit, SickBayNote.CARE, visit.care_given)
        except IntegrityError:
            raise ValidationError({"student": "This student is already in the sick bay."})
        return self.answer(visit.pk, status.HTTP_201_CREATED)


class SickBayDetail(_SickBayView):
    def get(self, request, pk):
        get_object_or_404(self.visits(), pk=pk)
        return self.answer(pk)

    def patch(self, request, pk):
        """
        `status`: any status, forwards or back. `note`: said with it, such as who collected the child.
        `tell`: "message" (the usual) or "call", for the first time the parent is told.
        """
        tell = request.data.get("tell") or MESSAGE
        if tell not in (MESSAGE, CALL):
            raise ValidationError({"tell": "Choose a message or a phone call."})
        words = str(request.data.get("note") or "").strip()[:300]
        told = None
        try:
            with transaction.atomic():
                visit = self.locked(pk)
                old, was_care, was_complaint = visit.status, visit.care_given, visit.complaint
                if not _may_change(visit):
                    raise ValidationError({"status": "This visit was finished on an earlier day and can no longer be changed."})
                form = VisitSerializer(visit, data=request.data, partial=True, context={"request": request})
                form.is_valid(raise_exception=True)
                new = form.validated_data.get("status", old)
                extra = {}
                if new in SickBayVisit.CLOSED:
                    extra["closed_at"] = visit.closed_at or timezone.now()
                else:
                    extra["closed_at"] = None
                if new == SickBayVisit.CONTACTED and visit.parent_told_at is None:
                    told = tell == MESSAGE and _has_login(visit.student)
                    extra |= {"parent_told_at": timezone.now(), "parent_told_by": MESSAGE if told else CALL}
                elif new == SickBayVisit.IN_CARE and old != new and visit.parent_told_by == CALL:
                    extra |= {"parent_told_at": None, "parent_told_by": ""}  # nobody was called after all; a sent message stays sent
                visit = form.save(**extra)
                if visit.complaint != was_complaint:
                    self.note(visit, SickBayNote.CARE, f"Reason changed to: {visit.complaint}")
                if visit.care_given and visit.care_given != was_care:
                    self.note(visit, SickBayNote.CARE, visit.care_given)
                if new != old:
                    label = visit.get_status_display()
                    if old in SickBayVisit.CLOSED and new not in SickBayVisit.CLOSED:
                        label = f"Opened again: {label.lower()}"
                    elif told is not None:
                        label = "Parent told by message" if told else "Parent told by phone" if tell == CALL else "Parent to be called: no login for messages"
                    self.note(visit, SickBayNote.PARENT if told is not None else SickBayNote.STATUS, f"{label}. {words}" if words else label)
        except IntegrityError:
            raise ValidationError({"status": "This student came back later and is in the sick bay with a newer visit."})
        if told:
            events.sick_bay_parent(visit)
        if new != old and SickBayVisit.SENT_HOME in (new, old):
            events.sick_bay_class_teacher(visit, request.user, still_here=old == SickBayVisit.SENT_HOME)
        # The screen asks staff to phone when the parent has no login to receive a message.
        return self.answer(pk, **({} if told is None or tell == CALL else {"parent_messaged": told}))

    def delete(self, request, pk):
        visit = get_object_or_404(self.visits(), pk=pk)
        if visit.closed_at or visit.parent_told_at:
            raise ValidationError({"detail": "The parent was already told or the visit is finished, so the record is kept."})
        visit.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SickBayNotes(_SickBayView):
    """POST: what was done for the student, a temperature, or both."""

    def post(self, request, pk):
        form = NoteSerializer(data={"text": request.data.get("text") or "", "temperature": request.data.get("temperature") or None})
        form.is_valid(raise_exception=True)
        text, temperature = form.validated_data["text"].strip(), form.validated_data.get("temperature")
        if not text and temperature is None:
            raise ValidationError({"text": "Write what was done, or a temperature."})
        with transaction.atomic():
            visit = self.locked(pk)
            if not _may_change(visit):
                raise ValidationError({"text": "This visit was finished on an earlier day and can no longer be changed."})
            self.note(visit, SickBayNote.CARE, text, temperature)
            if text:
                visit.care_given = text
                visit.save(update_fields=["care_given", "updated_at"])
        return self.answer(pk)


class SickBayMessage(_SickBayView):
    """POST: a further message to the parent, in the sick bay's own words."""

    def post(self, request, pk):
        text = str(request.data.get("text") or "").strip()
        if not text:
            raise ValidationError({"text": "Write the message."})
        if len(text) > 300:
            raise ValidationError({"text": "Keep the message under 300 letters."})
        with transaction.atomic():
            visit = self.locked(pk)
            if not _may_change(visit):
                raise ValidationError({"text": "This visit was finished on an earlier day."})
            if not _has_login(visit.student):
                raise ValidationError({"text": "This parent has no login, so a message cannot reach them. Please call."})
            fields = {"parent_told_by": MESSAGE} | ({} if visit.parent_told_at else {"parent_told_at": timezone.now()})
            if visit.status == SickBayVisit.IN_CARE:
                fields["status"] = SickBayVisit.CONTACTED
            for name, value in fields.items():
                setattr(visit, name, value)
            visit.save(update_fields=[*fields, "updated_at"])
            self.note(visit, SickBayNote.PARENT, f"Message sent: {text}")
        events.sick_bay_parent(visit, text)
        return self.answer(pk, parent_messaged=True)


class SickBayHistory(_SickBayView):
    """GET ?q= &from= &to= &outcome= &page=: every visit, newest first, with the totals of the same choice."""

    def get(self, request):
        asked = request.query_params
        rows = SickBayVisit.objects.filter(school_id=request.user.school_id)
        for name, lookup in (("from", "arrived_at__date__gte"), ("to", "arrived_at__date__lte")):
            if asked.get(name):
                try:
                    day = parse_date(asked[name])
                except ValueError:
                    day = None
                if not day:
                    raise ValidationError({name: "Enter a valid date."})
                rows = rows.filter(**{lookup: day})
        if (text := (asked.get("q") or "").strip()):
            rows = rows.filter(full_name_q(text, "student__") | Q(student__admission_no__icontains=text) | Q(complaint__icontains=text))
        if (outcome := asked.get("outcome")):
            rows = rows.filter(closed_at__isnull=True) if outcome == "open" else rows.filter(status=outcome)
        page = int(asked["page"]) if (asked.get("page") or "").isdigit() and int(asked["page"]) > 0 else 1
        count = rows.count()
        chosen = self.visits().filter(pk__in=list(rows.order_by("-arrived_at", "-id").values_list("pk", flat=True)[(page - 1) * PAGE:page * PAGE]))
        common = rows.order_by().annotate(reason=Lower(Trim("complaint"))).values("reason").annotate(n=Count("id")).order_by("-n", "reason")[:3]
        return Response({
            "count": count, "page": page, "page_size": PAGE, "results": self.data(chosen.order_by("-arrived_at", "-id")),
            "summary": {
                "students": rows.order_by().values("student_id").distinct().count(),
                "sent_home": rows.filter(status=SickBayVisit.SENT_HOME).count(),
                "recovered": rows.filter(status=SickBayVisit.RECOVERED).count(),
                "common": [{"reason": row["reason"].capitalize(), "count": row["n"]} for row in common],
            }})


class SickBayStudentSearch(_SickBayView):
    """GET ?q=: a few matching students with their parents' numbers and health, for the box that adds a visit."""

    def get(self, request):
        found = find_students(request.user.school_id, request.query_params.get("q"))
        here = set(SickBayVisit.objects.filter(student__in=found, closed_at__isnull=True).values_list("student_id", flat=True))
        return Response({"results": [{**student_line(s), "here": s.pk in here, "health": health_brief(s)} for s in found]})


def recent_visits(student):
    """A student's visits in short, for the parent's Health page and the teacher's view of the student."""
    return [{
        "id": visit.pk, "arrived_at": visit.arrived_at, "closed_at": visit.closed_at, "complaint": visit.complaint, "care_given": visit.care_given,
        "status": visit.status, "status_label": visit.get_status_display(),
    } for visit in SickBayVisit.objects.filter(student=student)[:20]]
