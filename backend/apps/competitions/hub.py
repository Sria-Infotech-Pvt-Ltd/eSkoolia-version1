"""InspireHub: one whole event (details + results) is read and saved in a single call."""
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from .models import Club, Competition, House, Result

DETAIL_KEYS = ("sport_type", "house_a", "house_b", "classes", "class_name", "sections")
ROW_KEYS = ("team_role", "_team_id", "_team_name", "ai_meta")


class HubResultSerializer(serializers.Serializer):
    student_id = serializers.IntegerField()
    club_id = serializers.IntegerField(required=False, allow_null=True)
    position = serializers.ChoiceField(choices=[c[0] for c in Result.POSITION_CHOICES], allow_blank=True, default="")
    points = serializers.IntegerField(min_value=0, max_value=1000, default=0)
    personal_contribution = serializers.CharField(allow_blank=True, default="")
    ai_response = serializers.CharField(allow_blank=True, default="")
    details = serializers.DictField(required=False, default=dict)


class HubEventSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    seen = serializers.CharField(required=False, allow_blank=True, write_only=True)
    results = HubResultSerializer(many=True, required=False)
    details = serializers.DictField(required=False)

    class Meta:
        model = Competition
        fields = ["id", "seen", "name", "date", "level", "comp_type", "location", "opponent", "notes", "status",
                  "details", "results"]


def _groups(school_id):
    from apps.students.models import StudentGroup

    return {(g.type, g.name): g for g in StudentGroup.objects.filter(school_id=school_id)}


def _row(result, groups):
    student = result.student
    house = result.house.name if result.house else (
        student.student_group.name if student.student_group and student.student_group.type == "HOUSE" else None)
    club = result.club.name if result.club else None
    house_group, club_group = groups.get(("HOUSE", house)), groups.get(("CLUB", club))
    return {
        **{k: v for k, v in (result.details or {}).items() if k in ROW_KEYS},
        "student_id": student.id,
        "position": result.position,
        "points": result.points,
        "personal_contribution": result.personal_contribution,
        "ai_response": result.ai_response,
        "_student": {
            "id": student.id,
            "full_name": f"{student.first_name} {student.last_name or ''}".strip(),
            "admission_no": student.admission_no,
            "class_name": student.current_class.name if student.current_class else "",
            "section": student.current_section.name if student.current_section else "",
            "house_id": str(house_group.id) if house_group else None,
            "house_name": house,
            "club_id": str(club_group.id) if club_group else None,
            "club_name": club,
        },
    }


def _stamp(event):
    """When the event was last saved, written the one way the window sends back to show it saw the latest version."""
    return serializers.DateTimeField().to_representation(event.updated_at)


def events(school_id, student_id=None, event_id=None):
    qs = Competition.objects.filter(school_id=school_id)
    if event_id:
        qs = qs.filter(pk=event_id)
    if student_id:
        qs = qs.filter(results__student_id=student_id).distinct()
    results = Result.objects.filter(student__isnull=False, student__school_id=school_id).select_related(
        "student__current_class", "student__current_section", "student__student_group", "house", "club")
    if student_id:
        results = results.filter(student_id=student_id)
    from django.db.models import Prefetch

    groups = _groups(school_id)
    return [
        {
            **{k: v for k, v in (c.details or {}).items() if k in DETAIL_KEYS},
            "id": c.id, "name": c.name, "date": c.date, "level": c.level, "comp_type": c.comp_type,
            "location": c.location, "opponent": c.opponent, "notes": c.notes, "status": c.status,
            "finalised_at": c.finalised_at, "created_at": c.created_at, "updated_at": _stamp(c),
            "results": [_row(r, groups) for r in c.hub_results],
        }
        for c in qs.prefetch_related(Prefetch("results", queryset=results, to_attr="hub_results"))
    ]


@transaction.atomic
def save_event(user, data):
    """Create or update one event. Returns None when somebody else saved it in the meantime."""
    from apps.students.models import Student, StudentClubMembership

    data = dict(data)
    rows, seen, event_id = data.pop("results", None), data.pop("seen", ""), data.pop("id", None)
    if event_id:
        event = Competition.objects.select_for_update().filter(pk=event_id, school_id=user.school_id).first()
        if event is None:
            raise ValidationError({"id": "Event not found."})
        if seen and _stamp(event) != seen:
            return None
    else:
        event = Competition(school_id=user.school_id, created_by=user)
    if "details" in data:
        data["details"] = {k: v for k, v in data["details"].items() if k in DETAIL_KEYS}
    for key, value in data.items():
        setattr(event, key, value)
    if event.status == Competition.STATUS_FINAL and not event.finalised_at:
        event.finalised_at = timezone.now()
    if event.status == Competition.STATUS_DRAFT:
        event.finalised_at = None
    event.save()
    if rows is None:
        return event

    ids = [r["student_id"] for r in rows]
    if len(ids) != len(set(ids)):
        raise ValidationError({"results": "A student is listed twice."})
    students = {s.id: s for s in Student.objects.filter(pk__in=ids, school_id=user.school_id).select_related("student_group")}
    if len(students) != len(ids):
        raise ValidationError({"results": "Student not found."})
    old = {r.student_id: r for r in event.results.filter(student__isnull=False)}
    event.results.filter(student_id__in=set(old) - set(ids)).delete()
    for row in rows:
        student = students[row["student_id"]]
        result = old.get(student.id)
        if result is None:
            result = Result(competition=event, student=student)
            if student.student_group and student.student_group.type == "HOUSE":
                result.house = House.objects.get_or_create(school_id=user.school_id, name=student.student_group.name)[0]
            joined = StudentClubMembership.objects.filter(
                student=student, club_id=row.get("club_id"), club__school_id=user.school_id).select_related("club").first()
            if joined:
                result.club = Club.objects.get_or_create(school_id=user.school_id, name=joined.club.name)[0]
        if row["ai_response"] != result.ai_response:
            result.ai_generated, result.ai_timestamp = bool(row["ai_response"]), timezone.now()
        result.position, result.points = row["position"], row["points"]
        result.personal_contribution, result.ai_response = row["personal_contribution"], row["ai_response"]
        result.details = {k: v for k, v in row["details"].items() if k in ROW_KEYS}
        result.save()
    return event
