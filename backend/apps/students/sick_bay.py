"""The school's sick bay: who is there now, what was done, and telling the parent.

A visit moves forward one step at a time. Reaching "contacted" sends the parent a message once;
reaching the last two steps closes the visit, which stays in the student's history.
"""
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import permissions, serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import user_may
from apps.communication import events
from apps.core.name_search import full_name_q

from .models import SickBayVisit, Student

CODE = "student_info.sick_bay.view"


def _name(student):
    return f"{student.first_name} {student.last_name}".strip()


def _class(student):
    return " ".join(part.name for part in (student.current_class, student.current_section) if part)


def _phone(student):
    return student.guardian.phone if student.guardian_id else ""


class VisitSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    class_name = serializers.SerializerMethodField()
    parent_phone = serializers.SerializerMethodField()
    status_label = serializers.CharField(source="get_status_display", read_only=True)

    class Meta:
        model = SickBayVisit
        fields = ["id", "student", "student_name", "class_name", "parent_phone", "complaint", "care_given",
                  "status", "status_label", "arrived_at", "parent_told_at", "closed_at"]
        read_only_fields = ["arrived_at", "parent_told_at", "closed_at"]

    def get_student_name(self, visit):
        return _name(visit.student)

    def get_class_name(self, visit):
        return _class(visit.student)

    def get_parent_phone(self, visit):
        return _phone(visit.student)

    def validate_student(self, student):
        if self.instance and student.pk != self.instance.student_id:
            raise ValidationError("The student of a visit cannot be changed. Remove it and add a new one.")
        if student.school_id != self.context["request"].user.school_id or student.is_deleted or student.status != "active":
            raise ValidationError("Student not found.")
        return student


class _SickBayView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not request.user.school_id or not user_may(request, CODE):
            raise PermissionDenied("You do not have permission to do this.")

    def visits(self):
        return SickBayVisit.objects.filter(school_id=self.request.user.school_id).select_related(
            "student__current_class", "student__current_section", "student__guardian__user")

    def answer(self, visit, code=status.HTTP_200_OK, **extra):
        return Response({**VisitSerializer(visit).data, **extra}, status=code)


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
            "results": VisitSerializer(rows.filter(closed_at__isnull=True).order_by("arrived_at"), many=True).data,
            "finished_today": VisitSerializer(rows.filter(today).order_by("-closed_at"), many=True).data,
        })

    def post(self, request):
        form = VisitSerializer(data=request.data, context={"request": request})
        form.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                visit = form.save(school_id=request.user.school_id, status=SickBayVisit.IN_CARE, recorded_by=request.user)
        except IntegrityError:
            raise ValidationError({"student": "This student is already in the sick bay."})
        return self.answer(visit, status.HTTP_201_CREATED)


class SickBayDetail(_SickBayView):
    def patch(self, request, pk):
        told = None
        with transaction.atomic():
            visit = get_object_or_404(self.visits().select_for_update(of=("self",)), pk=pk)
            if visit.closed_at:
                raise ValidationError({"status": "This visit is finished and can no longer be changed."})
            form = VisitSerializer(visit, data=request.data, partial=True, context={"request": request})
            form.is_valid(raise_exception=True)
            new = form.validated_data.get("status", visit.status)
            order = [value for value, _label in SickBayVisit.STATUSES]
            if order.index(new) < order.index(visit.status):
                raise ValidationError({"status": "A visit cannot go back a step."})
            extra = {}
            if new in SickBayVisit.CLOSED:
                extra["closed_at"] = timezone.now()
            if new == SickBayVisit.CONTACTED and visit.parent_told_at is None:
                extra["parent_told_at"] = timezone.now()
                guardian = visit.student.guardian
                told = bool(guardian and guardian.user_id and guardian.user.is_active)
            visit = form.save(**extra)
        if told:
            events.sick_bay_parent(visit)
        if new == SickBayVisit.SENT_HOME and extra:
            events.sick_bay_sent_home(visit)
        # The screen asks staff to phone when the parent has no login to receive a message.
        return self.answer(visit, **({} if told is None else {"parent_messaged": told}))

    def delete(self, request, pk):
        visit = get_object_or_404(self.visits(), pk=pk)
        if visit.closed_at or visit.parent_told_at:
            raise ValidationError({"detail": "The parent was already told or the visit is finished, so the record is kept."})
        visit.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SickBayStudentSearch(_SickBayView):
    """GET ?q=: a few matching students, for the box that adds a visit."""

    def get(self, request):
        text = (request.query_params.get("q") or "").strip()
        if len(text) < 2:
            return Response({"results": []})
        found = Student.objects.filter(
            full_name_q(text) | Q(admission_no__icontains=text), school_id=request.user.school_id, status="active", is_deleted=False,
        ).select_related("current_class", "current_section", "guardian").order_by("first_name", "last_name")[:8]
        return Response({"results": [
            {"id": s.pk, "name": _name(s), "class_name": _class(s), "admission_no": s.admission_no, "parent_phone": _phone(s)}
            for s in found]})
