"""Reports: right rows, right sums, right people, and files that open cleanly."""
import csv
import io
from datetime import date, datetime, timezone as tz
from decimal import Decimal

import pytest
from openpyxl import load_workbook

from apps.academics.models import Homework, HomeworkSubmission
from apps.core.models import Subject
from apps.exams.models import ExamMarkRegister, ExamType
from apps.fees.models import FeeAssignment, FeesGroup, FeesType, Payment
from apps.students.models import Student

URL = "/api/v1/reports/"


@pytest.fixture
def student(school, academic_year, school_class):
    return Student.objects.create(
        school=school, admission_no="A1", first_name="Meera", last_name="Rao", date_of_birth="2018-01-01", academic_year=academic_year,
        current_class=school_class)


@pytest.fixture
def paid(admin_user, student, academic_year):
    group = FeesGroup.objects.create(academic_year=academic_year, name="Day Scholar", created_by=admin_user)
    fees_type = FeesType.objects.create(academic_year=academic_year, fees_group=group, gl_code="4001-TUITION", name="Tuition", amount=5000, created_by=admin_user)
    fee = FeeAssignment.objects.create(academic_year=academic_year, student=student, fees_type=fees_type, due_date="2026-07-01", amount=Decimal("5000"), created_by=admin_user)
    def take(amount, status="posted", when=datetime(2026, 7, 1, 19, 30, tzinfo=tz.utc), **more):
        return Payment.objects.create(
            assignment=fee, student=student, amount_paid=Decimal(amount), method="cash", status=status, paid_at=when, collected_by=admin_user, **more)
    return take


def test_fee_total_covers_every_page_and_leaves_reversed_money_out(admin_client, paid):
    for amount in ("100.25", "200.50", "300.00"):
        paid(amount)
    paid("999", status="reversed")
    first = admin_client.get(f"{URL}accounts/fee-collection/", {"page_size": 1}).data
    assert (first["count"], first["total"], len(first["results"])) == (3, "600.75", 1)
    assert admin_client.get(f"{URL}accounts/fee-collection/", {"status": "reversed"}).data["total"] == "999.00"
    assert admin_client.get(f"{URL}accounts/fee-collection/", {"page": 50, "page_size": 1}).data["page"] == 3


def test_files_have_school_time_real_numbers_a_total_and_no_formulas(admin_client, paid):
    paid("1500.50", transaction_reference="=HYPERLINK(1)")
    book = load_workbook(io.BytesIO(admin_client.get(f"{URL}accounts/fee-collection/", {"export": "excel"}).content)).active
    rows = list(book.iter_rows(values_only=True))
    paid_at, amount = rows[0].index("Paid At"), rows[0].index("Amount Paid")
    assert rows[1][paid_at] == datetime(2026, 7, 2, 1, 0)  # 19:30 in London is 01:00 the next day in India
    assert (rows[1][amount], rows[-1][0], rows[-1][amount]) == (1500.5, "Total", 1500.5)
    assert "'=HYPERLINK(1)" in rows[1]
    lines = list(csv.reader(io.StringIO(admin_client.get(f"{URL}accounts/fee-collection/", {"export": "csv"}).content.decode("utf-8-sig"))))
    assert lines[1][paid_at] == "02-07-2026 01:00" and lines[-1][amount] == "1500.50"
    assert admin_client.get(f"{URL}accounts/fee-collection/", {"export": "pdf"}).content.startswith(b"%PDF")


def test_student_list_is_who_studies_here_unless_asked(admin_client, school, student, academic_year):
    for number, state in (("A2", "transferred"), ("A3", "inactive")):
        Student.objects.create(school=school, admission_no=number, first_name=state, date_of_birth="2018-01-01", academic_year=academic_year, status=state)
    count = lambda **filters: admin_client.get(f"{URL}students/list/", filters).data["count"]
    assert (count(), count(status="left"), count(status="inactive"), count(status="all")) == (1, 1, 1, 3)


def test_marks_show_the_grade_and_follow_the_exam(admin_client, school, student, school_class, academic_year):
    subject = Subject.objects.create(school=school, name="English", code="ENG")
    exams = [ExamType.objects.create(school=school, title=title, academic_year=academic_year) for title in ("Term 1", "Term 2")]
    for exam, grade in zip(exams, ("A1", "B2")):
        ExamMarkRegister.objects.create(
            school=school, exam_term=exam, school_class=school_class, subject=subject, student=student, total_marks=80, total_gpa_grade=grade)
    rows = admin_client.get(f"{URL}examination/marks/", {"exam_term_id": exams[1].pk}).data["results"]
    assert [(row["exam_term"], row["grade"]) for row in rows] == [("Term 2", "B2")]


def test_dates_the_wrong_way_round_are_explained(admin_client):
    reply = admin_client.get(f"{URL}students/attendance/", {"start_date": "2026-07-02", "end_date": "2026-07-01"})
    assert reply.status_code == 400 and "before the start date" in str(reply.data)


def test_a_teacher_without_the_permission_sees_no_report(teacher_client):
    assert teacher_client.get(f"{URL}accounts/fee-collection/").status_code == 403


def test_homework_is_evaluated_only_when_everyone_was_looked_at(admin_client, admin_user, school, student, school_class, academic_year):
    subject = Subject.objects.create(school=school, name="English", code="ENG")
    task = Homework.objects.create(
        school=school, class_id_ref=school_class, subject_id_ref=subject, homework_date=date(2026, 6, 1), submission_date=date(2026, 6, 2), marks=10, description="Essay")
    work = HomeworkSubmission.objects.create(homework=task, student=student)
    row = lambda: admin_client.get(f"{URL}academics/homework-evaluation/").data["data"][0]
    assert (row()["status"], row()["avg_score_pct"], row()["submitted_count"]) == ("Pending", None, 1)
    saved = admin_client.patch(f"/api/v1/academics/homework-submissions/{work.pk}/", {"marks": "8", "complete_status": "C"}, format="json")
    assert saved.status_code == 200, saved.data
    assert (row()["status"], row()["avg_score_pct"]) == ("Evaluated", 80)
