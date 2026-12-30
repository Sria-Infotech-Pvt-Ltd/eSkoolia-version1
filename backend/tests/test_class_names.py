"""A school names its classes itself; ages, streams, levels, order and promotion follow the class's place."""
from datetime import date

import pytest
from rest_framework.test import APIClient

from apps.core.models import AcademicYear, Class, Section
from apps.students.leaving import can_pass_out
from apps.students.models import Student
from apps.students.promotion import _Ladder
from apps.students.serializers import StudentSerializer
from apps.tenancy.models import School
from apps.users.models import User

pytestmark = pytest.mark.django_db
CLASSES = "/api/v1/core/classes/"


@pytest.fixture
def place():
    school = School.objects.create(name="Naming School", code="NAMES")
    api = APIClient()
    api.force_authenticate(User.objects.create_superuser("names", "names@example.com", "x12345678", school=school))
    return school, api


def add(api, name, order=None):
    return api.post(CLASSES, {"name": name, "capacity": 30, **({} if order is None else {"numeric_order": order})}, format="json")


@pytest.mark.parametrize("typed, kept, order", [
    ("Class 5", "Class 5", 8), ("std v", "std v", 8), ("5", "Grade 5", 8), ("GRADE 12", "Grade 12", 15), ("Standard X", "Standard X", 13), ("lkg", "LKG", 2),
])
def test_a_name_that_says_its_year_needs_nothing_more(place, typed, kept, order):
    answer = add(place[1], typed)
    assert answer.status_code == 201, answer.data
    grade = Class.objects.get()
    assert (grade.name, grade.numeric_order) == (kept, order)


def test_any_other_name_needs_its_place_and_keeps_it(place):
    school, api = place
    refused = add(api, "Playgroup")
    assert refused.status_code == 400 and "stands level with" in str(refused.data)
    assert add(api, "Playgroup", 0).status_code == 201 and add(api, "Prep 1", 4).status_code == 201
    assert add(api, "Class 11 Science", 14).status_code == 201 and add(api, "Class 11 Arts", 14).status_code == 201
    prep = Class.objects.get(name="Prep 1")
    assert api.patch(f"{CLASSES}{prep.pk}/", {"name": "Prep One"}, format="json").status_code == 200
    assert api.patch(f"{CLASSES}{prep.pk}/", {"is_active": True}, format="json").status_code == 200
    prep.refresh_from_db()
    assert (prep.name, prep.numeric_order, prep.level) == ("Prep One", 4, "primary")
    assert Class.objects.get(name="Playgroup").level == "pre_primary"


def test_the_same_year_twice_and_a_wrong_place_are_refused(place):
    _, api = place
    assert add(api, "Grade 5").status_code == 201
    for name, order in (("Class 5", None), ("grade 5", None), ("Class 6", 8), ("<b>x</b>", 3), ("Prep", 16)):
        assert add(api, name, order).status_code == 400, name
    five = Class.objects.get()
    assert api.patch(f"{CLASSES}{five.pk}/", {"name": "Class 5"}, format="json").status_code == 200
    five.refresh_from_db()
    assert (five.name, five.numeric_order) == ("Class 5", 8)


def test_ages_follow_the_place_not_the_number_in_the_name(place):
    school, _ = place
    check, year = StudentSerializer()._validate_dob_for_class, AcademicYear.objects.create(
        school=school, name="2026-2027", start_date=date(2026, 6, 1), end_date=date(2027, 4, 30), is_current=True)
    grade = lambda name, order: Class.objects.create(school=school, name=name, numeric_order=order)  # noqa: E731
    born = lambda age: date(2026 - age, 1, 1)  # noqa: E731
    assert check(born(6), grade("Form 1", 9), year) and not check(born(11), Class.objects.get(name="Form 1"), year)
    assert not check(born(2), grade("Playgroup", 0), year) and not check(born(4), grade("PP1", 2), year)


def test_promotion_goes_to_the_next_year_and_stays_in_the_stream(place):
    school, _ = place
    made = {n: Class.objects.create(school=school, name=n, numeric_order=o) for n, o in (
        ("Std X", 0), ("Class 11 Science", 14), ("Class 11 Arts", 14), ("Class 12 Science", 15), ("Class 12 Arts", 15))}
    above = _Ladder(school.pk).above
    assert above[made["Class 11 Science"].pk] == made["Class 12 Science"].pk and above[made["Class 11 Arts"].pk] == made["Class 12 Arts"].pk
    assert above[made["Std X"].pk] is None  # two streams: staff choose
    assert can_pass_out(made["Std X"]) and can_pass_out(made["Class 12 Arts"]) and not can_pass_out(made["Class 11 Arts"])


def test_the_not_promoted_window_lists_what_the_student_studies(place):
    from apps.academics.models import ClassSubjectEntry
    from apps.students.models import PromotionBatch, PromotionRecord

    school, api = place
    year, after = (AcademicYear.objects.create(school=school, name=n, start_date=date(y, 6, 1), end_date=date(y + 1, 4, 30))
                   for n, y in (("2026-2027", 2026), ("2027-2028", 2027)))
    grade = Class.objects.create(school=school, name="Class 5")
    section = Section.objects.create(school_class=grade, name="A")
    student = Student.objects.create(school=school, admission_no="1", first_name="Asha", current_class=grade, current_section=section, academic_year=year)
    ClassSubjectEntry.objects.create(school=school, school_class=grade, name="Kannada", subject_type="core")
    batch = PromotionBatch.objects.create(school=school, academic_year=year, target_year=after)
    record = PromotionRecord.objects.create(batch=batch, student=student, from_class=grade, from_section=section)
    where = f"/api/v1/students/promotion-batches/{batch.pk}/subjects/?record_id={record.pk}"
    assert api.get(where).json() == ["Kannada"]
    other = School.objects.create(name="Other", code="OTHERS")
    stranger = APIClient()
    stranger.force_authenticate(User.objects.create_superuser("else", "else@example.com", "x12345678", school=other))
    assert stranger.get(where).status_code == 404
