"""Medical information: stored whole, seen by those who look after the student, changed only by an admin."""
from datetime import date, timedelta

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.communication.models import CommunicationNotification
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.hr.models import Staff
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
STUDENTS = "/api/v1/students/students/"
FORM = {
    "allergies": ["Peanuts", "Dust"], "medical_conditions": ["Asthma"], "current_medications": "Inhaler, when needed", "treating_doctor": "Dr. Rao",
    "medical_notes": "Sits near the door.\nCall first.", "vaccinations": ["bcg", "hepb"], "vision": "Near-sighted", "height_cm": "140.5", "weight_kg": "35.2",
    "blood_group": "O+", "emergency_contact_name": "Ravi", "emergency_contact_phone": "9848000001",
}


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


@pytest.fixture
def place():
    class P:
        pass

    p, User = P(), get_user_model()
    p.school = School.objects.create(name="One", code="ONE", subdomain="one")
    today = date.today()
    p.year = AcademicYear.objects.create(school=p.school, name=f"{today.year}-{today.year + 1}", start_date=today - timedelta(days=60), end_date=today + timedelta(days=200), is_current=True)
    p.birthday = str(today - timedelta(days=int(6 * 365.25)))
    p.room = Class.objects.create(school=p.school, name="Grade 1")
    p.section = Section.objects.create(school_class=p.room, name="A")
    p.guardian = Guardian.objects.create(school=p.school, full_name="Ravi", relation="Father", phone="9848000001")

    def person(name, portal, *codes, **more):
        user = User.objects.create_user(name, password="x12345678", school=p.school, **more)
        role = Role.objects.create(school=p.school, name=name, portal_type=portal)
        for code in codes:
            RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": "x"})[0])
        UserRole.objects.create(user=user, role=role)
        if portal == "teacher":
            Staff.objects.create(school=p.school, user=user, staff_no=name, first_name=name, join_date="2024-01-01")
        return user

    p.admin = person("adm", "admin", is_school_admin=True)
    p.clerk = person("clerk", "admin", "student_info.student_list.view", "student_info.add_student.view", "student_info.add_student.add", "student_info.add_student.edit")
    p.teacher, p.maths, p.stranger = person("teach", "teacher"), person("maths", "teacher"), person("other", "teacher")
    ClassTeacherAssignment.objects.create(school=p.school, academic_year=p.year, school_class=p.room, section=p.section, teacher=p.teacher)
    ClassSubjectAssignment.objects.create(school=p.school, academic_year=p.year, school_class=p.room, section=None, teacher=p.maths,
                                          subject=Subject.objects.create(school=p.school, name="Maths", code="M"))
    return p


def enrol(p, user, **more):
    answer = client(user).post(STUDENTS, {
        "admission_no": "A1", "first_name": "Asha", "last_name": "Rao", "date_of_birth": p.birthday, "academic_year": p.year.pk, "gender": "female", "phone": "9848000002", "status": "active",
        "guardian": p.guardian.pk, "current_class": p.room.pk, "current_section": p.section.pk, **FORM, **more}, format="json")
    assert answer.status_code == 201, answer.data
    return Student.objects.get(admission_no="A1")


def test_everything_on_the_form_is_stored_and_comes_back(place):
    student = enrol(place, place.clerk)
    for name, value in FORM.items():
        stored = getattr(student, name)
        assert (stored if isinstance(value, list) else str(stored)) == value, name
    back = client(place.admin).get(f"{STUDENTS}{student.pk}/").data
    back = back.get("data", back)
    assert all(back[name] == value for name, value in FORM.items())
    card = client(place.clerk).get(f"{STUDENTS}{student.pk}/medical/").data
    assert (card["allergies"], card["conditions"], card["medicines"]) == (["Peanuts", "Dust"], ["Asthma"], "Inhaler, when needed")
    assert card["vaccinations"] == ["BCG", "Hepatitis B"] and card["can_change"] is False
    assert {line["label"]: line["after"] for line in card["changes"][0]["lines"]}["Allergies"] == "Peanuts, Dust"
    assert card["changes"][0]["by"] == "clerk"


def test_only_an_admin_changes_it_and_the_old_value_is_kept(place):
    student = enrol(place, place.clerk)
    save = lambda user, **data: client(user).patch(f"{STUDENTS}{student.pk}/", data, format="json")
    for change in ({"allergies": ["Dust"]}, {"allergies": []}, {"current_medications": ""}, {"medical_notes": "x"}, {"weight_kg": "50"}, {"allergies": ["Dust"], "is_draft": True}):
        refused = save(place.clerk, **change)
        assert refused.status_code == 400 and "Only the school admin" in str(refused.data), change
    # The office still changes the rest, also when the whole form is sent back as it was.
    whole = save(place.clerk, city="Hyderabad", **{**FORM, "allergies": ["Dust", "Peanuts"]})
    assert whole.status_code == 200, whole.data
    assert save(place.clerk, emergency_contact_phone="9848000009").status_code == 200

    assert save(place.admin, allergies=["Dust", "Milk"], current_medications="").status_code == 200
    student.refresh_from_db()
    assert student.allergies == ["Dust", "Milk"] and student.current_medications == ""
    newest = client(place.admin).get(f"{STUDENTS}{student.pk}/medical/").data["changes"][0]
    assert newest["by"] == "adm" and {(line["label"], line["before"], line["after"]) for line in newest["lines"]} == {
        ("Allergies", "Dust, Peanuts", "Dust, Milk"), ("Medicines", "Inhaler, when needed", "")}


def test_a_form_saved_half_way_can_still_be_finished_by_the_office(place):
    student = enrol(place, place.clerk, is_draft=True, **{name: ([] if isinstance(value, list) else None if name.endswith(("cm", "kg")) else "") for name, value in FORM.items()})
    assert student.user_id is None and not student.medical_changes.exists()
    done = client(place.clerk).patch(f"{STUDENTS}{student.pk}/", {**FORM, "is_draft": False}, format="json")
    assert done.status_code == 200, done.data
    student.refresh_from_db()
    assert student.allergies == FORM["allergies"] and student.medical_changes.count() == 1


def test_the_students_teachers_see_it_and_others_do_not(place):
    student = enrol(place, place.admin)
    for teacher in (place.teacher, place.maths):
        api = client(teacher)
        profile = api.get(f"/api/v1/teacher/students/{student.pk}/").data
        assert "medical" in profile, profile
        assert profile["medical"]["allergies"] == ["Peanuts", "Dust"] and profile["medical"]["notes"].startswith("Sits near") and "medical" in profile["sections_available"]
        rows = api.get("/api/v1/teacher/students/", {"class_id": place.room.pk, "section_id": place.section.pk}).data
        assert (rows if isinstance(rows, list) else rows["results"])[0]["health"]["medicines"] == "Inhaler, when needed"
        assert "Peanuts" in CommunicationNotification.objects.get(recipient=teacher, title="Medical information: Asha Rao").body
        assert api.patch(f"{STUDENTS}{student.pk}/", {"allergies": []}, format="json").status_code == 403
    assert client(place.stranger).get(f"/api/v1/teacher/students/{student.pk}/").status_code == 403
    listed = client(place.admin).get(STUDENTS).data
    assert listed["results"][0]["health"]["conditions"] == ["Asthma"]
    marked = client(place.teacher).post("/api/v1/teacher/attendance/students/", {"class_id": place.room.pk, "section_id": place.section.pk, "date": "2026-01-05"}, format="json").data
    assert marked["students"][0]["health"]["allergies"] == ["Peanuts", "Dust"]


def test_the_report_lists_only_students_with_something(place):
    enrol(place, place.admin)
    Student.objects.create(school=place.school, admission_no="B1", first_name="Well", last_name="Child", status="active", current_class=place.room)
    Student.objects.create(school=place.school, admission_no="B2", first_name="Typed", last_name="None", status="active", current_class=place.room,
                           allergies=["None"], medical_conditions=["no"], current_medications="Nil")
    api = client(place.admin)
    report = api.get("/api/v1/reports/students/medical/").data
    assert report["count"] == 1 and report["results"][0]["allergies"] == "Peanuts, Dust" and report["results"][0]["emergency_phone"] == "9848000001"
    assert api.get("/api/v1/reports/students/medical/", {"keyword": "peanut"}).data["count"] == 1
    assert api.get("/api/v1/reports/students/medical/", {"group": "class"}).data["results"][0]["with_medicines"] == 1
    assert client(place.teacher).get("/api/v1/reports/students/medical/").status_code == 403


def test_admin_changes_medical_information_of_an_incomplete_student(place):
    """A student from an old list has no address, phone or parent yet: that must not stop an allergy from being written down."""
    p = place
    student = Student.objects.create(school=p.school, admission_no="OLD1", first_name="Old", last_name="List", current_class=p.room, current_section=p.section)
    url = f"{STUDENTS}{student.pk}/"
    seen = client(p.admin).get(f"{url}medical/").data
    assert set(seen["form"]) == {"allergies", "medical_conditions", "current_medications", "treating_doctor", "medical_notes", "vaccinations", "vision", "height_cm", "weight_kg"}
    assert seen["vaccines"]["hepb"] == "Hepatitis B"
    new = {**{name: FORM[name] for name in seen["form"]}, "height_cm": None}
    answer = client(p.admin).patch(url, new, format="json")
    assert answer.status_code == 200, answer.data
    student.refresh_from_db()
    assert {name: getattr(student, name) for name in new if not name.endswith(("cm", "kg"))} == {name: value for name, value in new.items() if not name.endswith(("cm", "kg"))}
    assert (student.height_cm, float(student.weight_kg)) == (None, 35.2)
    after = client(p.admin).get(f"{url}medical/").data
    assert {line["label"] for line in after["changes"][0]["lines"]} >= {"Allergies", "Medicines", "Doctor", "Vaccinations", "Vision", "Medical notes"}

    clerk = client(p.clerk)
    assert "form" not in clerk.get(f"{url}medical/").data
    assert clerk.patch(url, {"allergies": []}, format="json").status_code == 400
    student.refresh_from_db()
    assert student.allergies == ["Peanuts", "Dust"]


def test_the_class_teacher_is_reminded_of_attendance_only_until_it_is_marked(place, monkeypatch):
    from apps.attendance.models import StudentAttendance

    day = date.today()
    while day.weekday() > 4:
        day -= timedelta(days=1)
    monkeypatch.setattr("django.utils.timezone.localdate", lambda *_: day)
    child = Student.objects.create(school=place.school, admission_no="C1", first_name="Asha", status="active", current_class=place.room, current_section=place.section)
    waiting = lambda user: client(user).get("/api/v1/teacher/me/").data["pending_items"]["attendance_pending"]  # noqa: E731
    assert (waiting(place.teacher), waiting(place.maths)) == (True, False)  # only the class teacher marks it
    StudentAttendance.objects.create(school=place.school, student=child, class_id=place.room.pk, section_id=place.section.pk, attendance_date=day, attendance_type="P")
    assert waiting(place.teacher) is False


def test_the_teachers_headline_counts_what_the_chips_show(place):
    """Homework still being done, and work already marked Incomplete, wait for nobody."""
    from apps.academics.models import Homework, HomeworkSubmission

    today, subject = date.today(), Subject.objects.get(school=place.school)
    given = lambda due: Homework.objects.create(  # noqa: E731
        school=place.school, academic_year=place.year, class_id_ref=place.room, subject_id_ref=subject, homework_date=today - timedelta(days=3),
        submission_date=due, description="Sums", created_by=place.maths)
    child = lambda n: Student.objects.create(school=place.school, admission_no=f"H{n}", first_name=f"Child{n}", status="active", current_class=place.room)  # noqa: E731
    headline = lambda user: client(user).get("/api/dashboard/attention-count/").data["count"]  # noqa: E731
    chips = lambda: client(place.maths).get("/api/v1/teacher/me/").data["pending_items"]  # noqa: E731

    given(today + timedelta(days=3))
    office = headline(place.admin)
    assert (headline(place.maths), chips()["homework_to_review"]) == (0, 0)

    due = given(today - timedelta(days=1))
    HomeworkSubmission.objects.create(homework=due, student=child(1), complete_status="C")
    HomeworkSubmission.objects.create(homework=due, student=child(2), complete_status="I")
    waiting = HomeworkSubmission.objects.create(homework=due, student=child(3), complete_status="P")
    assert (headline(place.maths), chips()["homework_to_review"]) == (1, 1)
    assert headline(place.admin) == office + 1  # the office sees the homework that was due, not the one still being done
    assert headline(place.stranger) == 0

    assert client(place.maths).patch(f"/api/v1/teacher/homework/submissions/{waiting.pk}/grade/", {"complete_status": "I"}, format="json").status_code == 200
    assert (headline(place.maths), chips()["homework_to_review"], headline(place.admin)) == (0, 0, office)


def test_the_teachers_headline_includes_the_class_still_to_mark(place, monkeypatch):
    day = date.today()
    while day.weekday() > 4:
        day -= timedelta(days=1)
    monkeypatch.setattr("django.utils.timezone.localdate", lambda *_: day)
    Student.objects.create(school=place.school, admission_no="C2", first_name="Asha", status="active", current_class=place.room, current_section=place.section)
    answer = client(place.teacher).get("/api/dashboard/attention-count/").data["count"]
    assert answer == sum(client(place.teacher).get("/api/v1/teacher/me/").data["pending_items"].values()) == 1
