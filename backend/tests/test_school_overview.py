"""The management figures: exact sums, the right months, and only the parts a role may see."""
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.admissions.models import AdmissionInquiry
from apps.core.models import AcademicYear, Class, Section
from apps.dashboard import overview
from apps.fees.models import FeeAssignment, FeesGroup, FeesType, Payment
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
URL = "/api/v1/dashboard/overview/"
IST = ZoneInfo("Asia/Kolkata")


@pytest.fixture(autouse=True)
def today(monkeypatch):
    monkeypatch.setattr(overview, "school_today", lambda: date(2026, 12, 30))


def build(school, user, *, fee="1000.10"):
    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 1")
    section = Section.objects.create(school_class=grade, name="A", capacity=1)
    group = FeesGroup.objects.create(academic_year=year, name="Tuition", created_by=user)
    kind = FeesType.objects.create(academic_year=year, fees_group=group, name="Tuition", amount=Decimal(fee), gl_code="4001-TUITION", created_by=user)
    children = []
    for n in range(2):
        parent = Guardian.objects.create(school=school, full_name=f"Parent {n}", phone=f"900000000{n}")
        children.append(Student.objects.create(
            school=school, admission_no=f"{school.pk}-{n}", first_name=f"Child{n}", current_class=grade, current_section=section, academic_year=year,
            guardian=parent, gender="female" if n else "male", status="active"))
    dues = [
        FeeAssignment.objects.create(academic_year=year, student=child, fees_type=kind, amount=Decimal(fee), due_date=due,
                                     discount_amount=Decimal("100.05") if n == 0 and due.month == 4 else 0, created_by=user)
        for n, child in enumerate(children) for due in (date(2026, 4, 30), date(2027, 1, 15))
    ]
    return year, children, dues


def pay(due, amount, when, user, status="posted"):
    return Payment.objects.create(assignment=due, student=due.student, amount_paid=Decimal(amount), method="cash", status=status,
                                  paid_at=when, transaction_reference=f"R{Payment.objects.count()}", collected_by=user)


@pytest.fixture
def boss(school, django_user_model):
    return django_user_model.objects.create_superuser("boss", password="x12345678", school=school)


def get(user, **params):
    client = APIClient()
    client.force_authenticate(user)
    return client.get(URL, params)


def test_the_money_is_exact_and_in_the_month_it_came(school, boss):
    _year, _children, dues = build(school, boss)
    pay(dues[0], "900.05", datetime(2026, 5, 1, 0, 30, tzinfo=IST), boss)  # 30 April in UTC, May in India
    pay(dues[2], "400.00", datetime(2026, 4, 20, 11, tzinfo=IST), boss)
    pay(dues[2], "600.10", datetime(2026, 4, 21, 11, tzinfo=IST), boss, status="bounced")

    fees = get(boss).data["fees"]
    assert (fees["billed"], fees["collected"], fees["concession"]) == (Decimal("3900.35"), Decimal("1300.05"), Decimal("100.05"))
    # The January fees are not late yet; only the rest of the second child's April fee is.
    assert (fees["overdue"], fees["overdue_students"], fees["left"]) == (Decimal("600.10"), 1, Decimal("2600.30"))
    months = {m["month"]: (m["due"], m["collected"]) for m in fees["months"]}
    assert len(months) == 12
    assert months[date(2026, 4, 1)] == (Decimal("1900.15"), Decimal("400.00")) and months[date(2026, 5, 1)] == (0, Decimal("900.05"))
    assert sum(c["billed"] for c in fees["classes"]) == fees["billed"] and sum(c["collected"] for c in fees["classes"]) == fees["collected"]


def test_admissions_compare_with_the_same_month_last_year(school, boss):
    build(school, boss)
    for day, status in [(date(2026, 10, 5), "new")] * 10 + [(date(2026, 11, 6), "enrolled")] * 3 + [(date(2025, 11, 6), "declined")] * 4:
        AdmissionInquiry.objects.create(school=school, full_name="Asker", child_name="Child", phone="9000000000", query_date=day, status=status)
    answer = get(boss).data
    admissions = answer["admissions"]
    assert (admissions["enquiries"], admissions["enrolled"], admissions["percent"], admissions["waiting"]) == (13, 3, 23.1, 10)
    november = next(m for m in admissions["months"] if m["month"] == date(2026, 11, 1))
    assert (november["enquiries"], november["enrolled"], november["last_year"]) == (3, 3, 4)
    notes = [n["text"] for n in answer["notes"]]
    assert "Enquiries fell from 10 to 3 in November." in notes and "10 enquiries have not been contacted yet." in notes
    assert "More students than places in Grade 1 A." in notes


def test_each_role_sees_only_its_own_parts(school, boss, django_user_model):
    build(school, boss)
    role = Role.objects.create(school=school, name="Admissions head")
    for code in ("dashboard.view", "admin_section.admission_query.view"):
        RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": code.split(".")[0]})[0])
    user = django_user_model.objects.create_user("head", password="x12345678", school=school)
    UserRole.objects.create(user=user, role=role)
    seen = get(user).data
    assert seen["admissions"] is not None and [seen[k] for k in ("fees", "spending", "people", "attendance")] == [None] * 4
    assert get(django_user_model.objects.create_user("nobody", password="x12345678", school=school)).status_code == 403


def test_another_school_is_never_counted_or_opened(school, boss, django_user_model):
    build(school, boss)
    other = School.objects.create(name="Other", code="OTHER_OV")
    theirs, _children, dues = build(other, django_user_model.objects.create_user("them", password="x12345678", school=other), fee="5000")
    pay(dues[0], "5000", datetime(2026, 6, 1, 11, tzinfo=IST), boss)
    mine = get(boss).data
    assert mine["fees"]["collected"] == 0 and mine["people"]["students"] == 2 and [y["name"] for y in mine["years"]] == ["2026-27"]
    assert get(boss, year=theirs.id).status_code == 404 and get(boss, year="x").status_code == 404


def test_a_new_school_without_a_year_is_told_so(school, boss):
    assert get(boss).data == {"year": None, "years": []}


def test_months_of_a_year_that_starts_mid_month():
    assert overview.months_of(date(2026, 6, 12), date(2026, 8, 2)) == [date(2026, 6, 1), date(2026, 7, 1), date(2026, 8, 1)]
    assert overview.percent(1, 0) is None
