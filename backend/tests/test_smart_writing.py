"""Ready remarks and event reviews: from the child's own facts, without an outside service."""
import pytest

from apps.competitions.ai import ReviewItem, get_or_generate_review, write_review
from apps.exams.remarks import LIMIT, NEXT_STEPS, OPENINGS, remarks_for


def test_every_band_gives_three_different_remarks_that_fit_the_box():
    for percent in (100, 90, 75, 60, 45, 33, 5, 0):
        found = remarks_for("Venkata Satyanarayana", "Environmental Science", (7, 1, 2), percent=percent, before=percent + 20, attendance=60, homework=20)
        assert len(set(found)) == 3 and all(0 < len(text) <= LIMIT and "{" not in text for text in found)


def test_a_remark_says_what_stands_out_and_only_that():
    texts = " ".join(remarks_for("Asha", "Maths", (1,), percent=80, before=55, attendance=97, homework=95))
    assert "from 55% to 80%" in texts and "Attendance is excellent." in texts and "Homework is always done." in texts
    plain = " ".join(remarks_for("Asha", "Maths", (1,), percent=80))
    assert "Attendance" not in plain and "Homework" not in plain and "%" not in plain


def test_no_mark_no_remark_and_absent_is_not_judged():
    assert remarks_for("Asha", "Maths", (1,)) == []
    assert all("absent" in t.lower() or "missed" in t for t in remarks_for("Asha", "Maths", (1,), absent=True))


def test_a_class_does_not_read_alike():
    texts = {remarks_for("Asha", "Maths", (student,), percent=70)[0] for student in range(40)}
    assert len(texts) >= 8 and set(OPENINGS) == set(NEXT_STEPS)


def item(**more):
    base = dict(student_id=1, student_name="Asha Rao", student_age=None, student_class="Grade 5", competition_id=1, competition_name="Science Fair",
                competition_type="STEM", competition_level="State", position="1st", points=10, personal_contribution="", performance_notes="")
    return ReviewItem(**{**base, **more})


def test_a_review_tells_what_happened_and_can_be_written_again():
    text = write_review(item(personal_contribution="built a rain gauge."))
    assert "first place in Science Fair, a state event" in text and "Built a rain gauge." in text
    assert all(part in text for part in ("Compliment:", "Performance Summary:", "Encouragement:", "Practical Tips:"))
    assert write_review(item()) == write_review(item()) != write_review(item(), turn=1)
    assert len({write_review(item(student_id=n)) for n in range(40)}) > 15


def test_a_review_needs_no_outside_service(settings):
    settings.AI_PROVIDER, settings.AI_API_KEY = "stub", ""
    answer = get_or_generate_review(item(position="not_participated"))
    assert "did not take part" in answer["review"] and answer["fallback"] is False


@pytest.mark.django_db
def test_remarks_use_this_schools_own_records_only(school, django_user_model):
    from datetime import date
    from rest_framework.test import APIClient
    from apps.core.models import AcademicYear, Class, Section, Subject
    from apps.exams.models import ExamMarkRegister, ExamSetup, ExamType
    from apps.students.models import Student
    from apps.tenancy.models import School

    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 5")
    section = Section.objects.create(school_class=grade, name="A")
    maths = Subject.objects.create(school=school, name="Maths", code="MAT5")
    child = Student.objects.create(school=school, admission_no="R1", first_name="Asha", current_class=grade, current_section=section, academic_year=year, date_of_birth=date(2016, 1, 1), gender="female")
    terms = [ExamType.objects.create(school=school, academic_year=year, title=title) for title in ("Unit 1", "Unit 2")]
    setups = [ExamSetup.objects.create(school=school, academic_year=year, exam_term=term, school_class=grade, section=section, subject=maths, exam_title="Theory", exam_mark=50) for term in terms]
    ExamMarkRegister.objects.create(school=school, academic_year=year, exam_term=terms[0], school_class=grade, section=section, subject=maths, student=child, total_marks=20)
    body = {"exam": terms[1].id, "class_id": grade.id, "section": section.id, "subject": maths.id, "students": [{"student": child.id, "marks": {str(setups[1].id): "40"}, "absent": False}]}

    client = APIClient()
    client.force_authenticate(django_user_model.objects.create_superuser("remarker", password="x12345678", school=school))
    answer = client.post("/api/v1/exams/exam-marks/remarks/", body, format="json")
    assert answer.status_code == 200, answer.data
    assert any("from 40% to 80%" in text for text in answer.data["remarks"][child.id])
    assert ExamMarkRegister.objects.count() == 1

    other = School.objects.create(name="Elsewhere", code="ELSE")
    client.force_authenticate(django_user_model.objects.create_superuser("stranger", password="x12345678", school=other))
    assert client.post("/api/v1/exams/exam-marks/remarks/", body, format="json").data["remarks"] == {}
