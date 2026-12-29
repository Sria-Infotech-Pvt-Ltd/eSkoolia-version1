"""A parent's grievance a teacher passes up. It is kept as an ordinary complaint, so the office handles it on its Complaints page."""
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication

from apps.admissions.models import ComplaintEntry, ComplaintSource
from apps.hr.approvers import HEAD_POSTS, contact, people_in_post, school_admins
from apps.students.models import Student

from .permissions import IsTeacherPortalUser
from .utils import assert_can_view_class


def escalation_people(school_id):
    found = {}
    for people, post in ((people_in_post(school_id, HEAD_POSTS), ""), (school_admins(school_id), "School admin")):
        for person in people:
            found.setdefault(person.pk, contact(person, post))
    return list(found.values())


class GrievanceSerializer(serializers.Serializer):
    student_id = serializers.IntegerField()
    assigned_to = serializers.IntegerField()
    description = serializers.CharField(min_length=10, max_length=2000)


def as_row(entry):
    person = entry.assigned_to
    return {
        "id": entry.pk,
        "student_name": f"{entry.student.first_name} {entry.student.last_name}".strip(),
        "parent_name": entry.complaint_by,
        "description": entry.description,
        "sent_to": (person.get_full_name() or person.username) if person else "",
        "answer": entry.action_taken,
        "created_at": entry.created_at.isoformat(),
    }


class TeacherGrievancesView(APIView):
    """GET what this teacher passed up and who can take it; POST {student_id, assigned_to, description}."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]

    def get(self, request):
        entries = ComplaintEntry.objects.filter(school_id=request.user.school_id, created_by=request.user, student__isnull=False)
        return Response({
            "people": [p for p in escalation_people(request.user.school_id) if p["id"] != request.user.pk],
            "results": [as_row(e) for e in entries.select_related("student", "assigned_to")[:100]],
        })

    def post(self, request):
        from apps.communication import events

        serializer = GrievanceSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data, school = serializer.validated_data, request.user.school
        student = get_object_or_404(Student.objects.select_related("guardian", "current_class", "current_section"), pk=data["student_id"], school=school)
        assert_can_view_class(request.user, student.current_class_id, student.current_section_id)
        if data["assigned_to"] not in {p["id"] for p in escalation_people(school.pk) if p["id"] != request.user.pk}:
            raise serializers.ValidationError({"assigned_to": "Pick the principal or an admin of your school."})
        guardian = student.guardian
        place = " ".join(filter(None, [student.current_class and student.current_class.name, student.current_section and student.current_section.name]))
        entry = ComplaintEntry.objects.create(
            school=school, student=student, created_by=request.user, assigned_to_id=data["assigned_to"], date=timezone.localdate(),
            complaint_by=(guardian.full_name if guardian else "") or f"Parent of {student.first_name}", phone=guardian.phone if guardian else "",
            complaint_source=ComplaintSource.objects.get_or_create(school=school, name="Teacher")[0], description=f"About {student.first_name} {student.last_name} ({place}): {data['description']}",
        )
        events.grievance_passed_up(entry)
        return Response(as_row(entry), status=status.HTTP_201_CREATED)
