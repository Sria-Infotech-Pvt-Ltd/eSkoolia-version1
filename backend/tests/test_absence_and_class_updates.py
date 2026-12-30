"""Parents report absences that reach the register, the class teacher and the admins; teachers share updates with their class."""
import datetime

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academics.models import ClassTeacherAssignment
from apps.access_control.models import Role, UserRole
from apps.attendance import absence
from apps.attendance.models import AbsenceReport, StudentAttendance
from apps.communication.models import ClassUpdate, CommunicationNotification
from apps.core.models import AcademicYear, Class, Holiday, Section
from apps.hr.models import Staff
from apps.students.models import Guardian, Student

pytestmark = pytest.mark.django_db

ABSENCES = "/api/v1/parent/absences/"


def signed_in(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.fixture(autouse=True)
def every_day_is_a_school_day(request, monkeypatch):
    """So the tests give the same answer on a Sunday."""
    if not request.node.get_closest_marker("real_calendar"):
        # this one first: it imports the module, which must pick up the real function
        monkeypatch.setattr("apps.parent_portal.serializers.school_day", lambda school_id, day: True)
        monkeypatch.setattr(absence, "school_day", lambda school_id, day: True)


@pytest.fixture
def world(school):
    today = timezone.localdate()
    year = AcademicYear.objects.create(school=school, name="This year", start_date=today - datetime.timedelta(days=100),
                                       end_date=today + datetime.timedelta(days=200), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 1")
    a, b = Section.objects.create(school_class=grade, name="A"), Section.objects.create(school_class=grade, name="B")
    roles = {p: Role.objects.create(school=school, name=p.title(), portal_type=p) for p in ("teacher", "parent")}

    def user(name, role):
        person = get_user_model().objects.create_user(username=name, password="TestPass@123", school=school, first_name=name)
        UserRole.objects.create(user=person, role=roles[role])
        return person

    def child(name, section):
        parent = user(f"parent_{name}", "parent")
        guardian = Guardian.objects.create(school=school, user=parent, full_name=f"Parent {name}", phone="9876500000")
        return Student.objects.create(school=school, first_name=name, last_name="Rao", admission_no=f"A-{name}",
                                      guardian=guardian, current_class=grade, current_section=section, status="active")

    teacher, other = user("teacher_a", "teacher"), user("teacher_b", "teacher")
    for person, section in ((teacher, a), (other, b)):
        Staff.objects.create(school=school, user=person, staff_no=person.username, first_name=person.first_name,
                             join_date="2020-01-01", status="active")
        ClassTeacherAssignment.objects.create(school=school, academic_year=year, school_class=grade, section=section, teacher=person)
    admin = get_user_model().objects.create_user(username="head", password="TestPass@123", school=school, is_school_admin=True)
    ravi, sita = child("Ravi", a), child("Sita", b)
    return {"ravi": ravi, "sita": sita, "a": a, "b": b, "grade": grade, "today": today, "teacher": teacher, "other": other,
            "admin": admin, "parent": ravi.guardian.user, "stranger": sita.guardian.user}


def report(world, start=0, days=1, who="parent", child="ravi", **extra):
    first = world["today"] + datetime.timedelta(days=start)
    return signed_in(world[who]).post(f"{ABSENCES}?child_id={world[child].id}", {
        "from_date": first, "to_date": first + datetime.timedelta(days=days - 1), "reason": "sick", **extra}, format="json")


def register(world, child="ravi"):
    return list(StudentAttendance.objects.filter(student=world[child]).order_by("attendance_date").values_list("attendance_date", "attendance_type"))


def test_todays_absence_is_in_the_register_at_once(world):
    response = report(world, note="Fever")
    assert response.status_code == 201, response.data
    row = StudentAttendance.objects.get(student=world["ravi"])
    assert (row.attendance_type, row.attendance_date, row.section_id) == ("A", world["today"], world["a"].id)
    assert row.notes == "Reported by parent: Not well - Fever"


def test_class_teacher_and_admin_are_told_and_nobody_else(world, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        report(world)
    told = set(CommunicationNotification.objects.filter(title="Absence reported").values_list("recipient__username", flat=True))
    assert told == {"teacher_a", "head"}
    assert not CommunicationNotification.objects.filter(title="Absent today").exists()  # the parent already knows


def test_coming_days_wait_until_they_arrive(world, monkeypatch):
    report(world, start=1, days=2)
    assert register(world) == []
    later = world["today"] + datetime.timedelta(days=5)
    monkeypatch.setattr(absence.timezone, "localdate", lambda *a, **k: later)
    absence.mark_reported_absences()
    absence.mark_reported_absences()
    assert register(world) == [(world["today"] + datetime.timedelta(days=n), "A") for n in (1, 2)]


def test_what_the_teacher_marked_is_kept(world):
    StudentAttendance.objects.create(school=world["ravi"].school, student=world["ravi"], attendance_date=world["today"], attendance_type="P")
    assert report(world).status_code == 201
    assert register(world) == [(world["today"], "P")]


def test_the_teacher_is_warned_when_the_register_says_present(world):
    def seen():
        return signed_in(world["teacher"]).get("/api/v1/teacher/absences/").data["results"][0]["marked_present"]

    report(world, days=2)
    assert seen() is False
    StudentAttendance.objects.update(attendance_type="P")
    assert seen() is True


def test_teacher_sees_it_in_the_list_and_in_the_register(world):
    report(world)
    client = signed_in(world["teacher"])
    assert [r["student_name"] for r in client.get("/api/v1/teacher/absences/").data["results"]] == ["Ravi Rao"]
    assert signed_in(world["other"]).get("/api/v1/teacher/absences/").data["results"] == []
    roster = client.post("/api/v1/teacher/attendance/students/", {
        "class_id": world["grade"].id, "section_id": world["a"].id, "date": world["today"]}, format="json").data["students"]
    assert roster[0]["attendance_type"] == "A" and "Reported by parent" in roster[0]["attendance_note"]


def test_admin_sees_the_whole_school_and_others_nothing(world, admin_client):
    report(world)
    report(world, who="stranger", child="sita")
    assert len(signed_in(world["admin"]).get("/api/v1/attendance/absence-reports/").data["results"]) == 2
    for who in ("parent", "teacher"):
        assert signed_in(world[who]).get("/api/v1/attendance/absence-reports/").status_code == 403


def test_a_parent_cannot_report_or_withdraw_for_another_child(world):
    assert report(world, child="sita").status_code == 404
    mine = report(world).data["id"]
    assert signed_in(world["stranger"]).delete(f"{ABSENCES}{mine}/").status_code == 404
    assert signed_in(world["teacher"]).get(f"{ABSENCES}?child_id={world['ravi'].id}").status_code == 403


def test_withdrawing_clears_the_mark(world):
    mine = report(world, days=2).data["id"]
    assert signed_in(world["parent"]).delete(f"{ABSENCES}{mine}/").status_code == 204
    assert register(world) == []
    absence.mark_reported_absences()
    assert register(world) == []
    assert CommunicationNotification.objects.filter(title="Absence withdrawn", recipient=world["teacher"]).exists()
    assert report(world).status_code == 201


@pytest.mark.parametrize("extra, field", [
    ({"start": -1}, "from_date"), ({"days": 0}, "to_date"), ({"start": 80}, "to_date"), ({"reason": "other"}, "note"), ({"reason": "bored"}, "reason"),
])
def test_wrong_reports_are_refused(world, extra, field):
    response = report(world, **extra)
    assert response.status_code == 400 and field in str(response.data)
    assert not AbsenceReport.objects.exists()


def test_the_same_day_twice_is_refused(world):
    assert report(world, days=3).status_code == 201
    assert report(world, start=2).status_code == 400


@pytest.mark.real_calendar
def test_holidays_are_not_marked(world):
    Holiday.objects.create(school=world["ravi"].school, name="Closed", date=world["today"], end_date=world["today"], active_status=True)
    response = report(world)
    assert response.status_code == 400 and "closed" in str(response.data)


def test_teacher_shares_an_update_with_one_section(world):
    body = {"class_id": world["grade"].id, "section_id": world["a"].id, "kind": "announcement", "title": "Colours day", "message": "Wear blue."}
    client = signed_in(world["teacher"])
    made = client.post("/api/v1/teacher/updates/", body, format="json")
    assert made.status_code == 201, made.data
    seen = lambda who, child: [u["title"] for u in signed_in(world[who]).get(f"/api/v1/parent/updates/?child_id={world[child].id}").data]
    assert seen("parent", "ravi") == ["Colours day"] and seen("stranger", "sita") == []
    assert list(CommunicationNotification.objects.filter(title="Colours day").values_list("recipient", flat=True)) == [world["parent"].id]
    # another section, another teacher's update, a parent
    assert client.post("/api/v1/teacher/updates/", {**body, "section_id": world["b"].id}, format="json").status_code == 403
    assert signed_in(world["other"]).delete(f"/api/v1/teacher/updates/{made.data['id']}/").status_code == 404
    assert signed_in(world["parent"]).post("/api/v1/teacher/updates/", body, format="json").status_code == 403
    assert client.post("/api/v1/teacher/updates/", {**body, "title": " "}, format="json").status_code == 400
    assert client.delete(f"/api/v1/teacher/updates/{made.data['id']}/").status_code == 204
    assert not ClassUpdate.objects.exists()


def test_the_class_teacher_is_first_in_the_parents_list(world):
    teachers = signed_in(world["parent"]).get(f"/api/v1/parent/teachers/?child_id={world['ravi'].id}").data
    assert teachers[0] == {"id": world["teacher"].id, "name": "teacher_a", "role": "Class Teacher"}
