"""The assistant answers from real records, and tells each person only what their own pages show them."""
from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academics.models import ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.assistant.answers import Assistant, rupees
from apps.attendance.models import StudentAttendance
from apps.core.models import AcademicYear, Class, Holiday, Section
from apps.fees.models import FeeAssignment, FeesGroup, FeesType, Payment
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db


def ask(user, question):
    client = APIClient()
    client.force_authenticate(user)
    answer = client.post("/api/v1/assistant/ask/", {"q": question}, format="json")
    assert answer.status_code == 200
    return answer.data["reply"]


def with_role(user, portal, *codes):
    role = Role.objects.create(school=user.school, name=f"{portal} {user.pk}", portal_type=portal)
    for code in codes:
        permission, _ = Permission.objects.get_or_create(code=code, defaults={"name": code, "module": code.split(".")[0]})
        RolePermission.objects.create(role=role, permission=permission)
    UserRole.objects.create(user=user, role=role)
    return user


@pytest.fixture
def world(school, django_user_model):
    today, make = timezone.localdate(), django_user_model.objects.create_user
    office = make(username="office", password="x", school=school, is_school_admin=True)
    year = AcademicYear.objects.create(school=school, name="Now", start_date=today - timedelta(days=60), end_date=today + timedelta(days=200), is_current=True)
    five, nine = (Class.objects.create(school=school, name=name) for name in ("Grade 5", "Grade 9"))
    five_a, nine_b = Section.objects.create(school_class=five, name="A", capacity=9), Section.objects.create(school_class=nine, name="B", capacity=9)
    parent = with_role(make(username="parent", password="x", school=school), "parent")
    guardian = Guardian.objects.create(school=school, full_name="Meera Rao", phone="9000000001", user=parent)

    def child(name, last, grade, section, **more):
        return Student.objects.create(school=school, admission_no=name, first_name=name, last_name=last, current_class=grade, current_section=section, academic_year=year, status="active", **more)

    ravi, asha = child("Ravi", "Rao", five, five_a, guardian=guardian, gender="male"), child("Asha", "Iyer", nine, nine_b, gender="female")
    for student, kind in ((ravi, "A"), (asha, "P")):
        StudentAttendance.objects.create(school=school, student=student, attendance_date=today, attendance_type=kind, academic_year=year)
    group = FeesGroup.objects.create(academic_year=year, name="Tuition", created_by=office)
    tuition = FeesType.objects.create(academic_year=year, fees_group=group, name="Tuition", amount=Decimal("125000.50"), gl_code="4001-TUITION", created_by=office)
    due = FeeAssignment.objects.create(academic_year=year, student=ravi, fees_type=tuition, amount=Decimal("125000.50"), due_date=today - timedelta(days=5), created_by=office)
    Payment.objects.create(assignment=due, student=ravi, amount_paid=Decimal("25000.25"), method="cash", status="posted", paid_at=timezone.now(), transaction_reference="R1", collected_by=office)
    teacher = with_role(make(username="teacher", password="x", school=school, first_name="Nila", last_name="Das"), "teacher")
    ClassTeacherAssignment.objects.create(school=school, academic_year=year, school_class=five, section=five_a, teacher=teacher)
    return {"office": office, "parent": parent, "teacher": teacher, "make": make, "school": school, "today": today}


def test_money_is_written_the_indian_way():
    assert [rupees(a) for a in ("0", "999", "1000", "1234567.5", "100000")] == ["\u20b90", "\u20b9999", "\u20b91,000", "\u20b912,34,567.50", "\u20b91,00,000"]


def test_the_office_gets_exact_figures(world):
    office = world["office"]
    assert "\u20b925,000.25 came in today from 1 payment: cash \u20b925,000.25" in ask(office, "fees collected today")
    assert ask(office, "How much is overdue?") == "\u20b91,00,000.25 is overdue from 1 student."
    assert ask(office, "overdue fees in grade 9") == "No fees are overdue in Grade 9."
    absent = ask(office, "who is absent today")
    assert absent.startswith("1 student absent today:") and "Ravi Rao, Grade 5 A" in absent and "Asha" not in absent
    assert "50.0%" in ask(office, "attendance today")
    assert "absent" in ask(office, "how many students are absent today").lower() or "not marked" in ask(office, "how many students are absent today")
    assert ask(office, "how many students in class 5") == "1 student in Grade 5: 0 girls and 1 boys."
    assert ask(office, "class teacher of 5a") == "Grade 5 A: Nila Das"
    report = ask(office, "report of ravi")
    assert "**Ravi Rao** (Grade 5 A)" in report and "\u20b91,00,000.25 is past its due date" in report


def test_each_person_hears_only_about_their_own_students(world):
    assert ask(world["parent"], "fees due").startswith("**Ravi**: \u20b91,00,000.25 is past its due date.")
    for question in ("report of asha", "who is absent today", "attendance of Asha", "how much is overdue", "fees collected today"):
        assert "Asha" not in ask(world["parent"], question)
        assert "came in" not in ask(world["parent"], question)
    assert "Ravi Rao" in ask(world["teacher"], "who is absent today")
    assert "could not find" in ask(world["teacher"], "report of asha")
    assert "\u20b9" not in ask(world["teacher"], "report of ravi")
    assert ask(world["teacher"], "fees due for ravi") == "Fee details are only for the people who work with fees."


def test_a_role_without_permission_is_told_nothing(world):
    clerk = with_role(world["make"](username="clerk", password="x", school=world["school"]), "custom")
    for question in ("who is absent today", "fees collected today", "report of ravi", "marks of ravi", "how many teachers", "enquiries this month",
                     "staff on leave today", "who is in the sick bay", "birthdays today"):
        answer = ask(clerk, question)
        assert "Ravi" not in answer and "\u20b9" not in answer, question
    assert ask(clerk, "how many students") == "0 students in the school: 0 girls and 0 boys."


def test_another_school_is_never_mentioned(world):
    other = School.objects.create(name="Other", code="OTHER")
    head = world["make"](username="head", password="x", school=other, is_school_admin=True)
    for question in ("who is absent today", "fees collected today", "how much is overdue", "report of ravi", "class teacher of 5a", "how many students"):
        answer = ask(head, question)
        assert "Rao" not in answer and "25,000" not in answer and "Das" not in answer, question


def test_the_calendar_knows_the_next_holiday_and_events_by_name(world):
    day = world["today"] + timedelta(days=3)
    Holiday.objects.create(school=world["school"], name="Founders Day", date=day)
    Holiday.objects.create(school=world["school"], name="Science Fair", date=day + timedelta(days=1), is_day_off=False)
    Holiday.objects.create(school=world["school"], name="Staff Workshop", date=world["today"] + timedelta(days=1), audience=Holiday.AUDIENCE_CHOICES)
    assert "Founders Day" in ask(world["parent"], "next holiday") and "Workshop" not in ask(world["parent"], "next holiday")
    assert "Science Fair" in ask(world["parent"], "when is the science fair")
    assert "could not find" in ask(world["office"], "when is the event sports meet")


@pytest.mark.parametrize("words", [
    "mark ravi absent", "report absence", "ravi is sick today", "ravi absent today", "add monday 10am fees meeting", "write a message about fees",
    "bus late", "open fees", "Ravi Rao", "", "??", "fee structure",
])
def test_instructions_and_page_names_are_not_taken_for_questions(world, words):
    assert Assistant(world["office"], words).answer() is None


def test_signing_in_is_required():
    assert APIClient().post("/api/v1/assistant/ask/", {"q": "fees collected today"}, format="json").status_code == 401
