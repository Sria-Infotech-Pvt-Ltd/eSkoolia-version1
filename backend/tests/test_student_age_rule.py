from datetime import date, timedelta

import pytest

from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Student
from apps.students.serializers import StudentSerializer
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db


def years_ago(years):
    return date.today() - timedelta(days=round(years * 365.25))


@pytest.fixture
def grade_two(db):
    school = School.objects.create(name="Age School", code="AGE")
    year = AcademicYear.objects.create(school=school, name="Y", start_date=date.today() - timedelta(days=210), end_date=date.today() + timedelta(days=120))
    klass = Class.objects.create(school=school, name="Grade 2")
    section = Section.objects.create(school_class=klass, name="A")
    return {"school": school, "year": year, "klass": klass, "section": section}


def enrol(g, dob):
    return StudentSerializer(data={
        "admission_no": "A1", "first_name": "Meera", "last_name": "Rao", "gender": "female", "phone": "6412777001",
        "date_of_birth": dob.isoformat(), "academic_year": g["year"].id, "current_class": g["klass"].id, "current_section": g["section"].id,
    })


def test_child_who_fitted_when_the_year_began_can_join_later(grade_two):
    serializer = enrol(grade_two, years_ago(8.3))
    assert serializer.is_valid(), serializer.errors


def test_child_who_fits_at_neither_date_is_refused(grade_two):
    serializer = enrol(grade_two, years_ago(10))
    assert not serializer.is_valid()
    assert "required age" in str(serializer.errors)


def test_birthday_does_not_stop_other_details_being_saved(grade_two):
    g = grade_two
    student = Student.objects.create(school=g["school"], admission_no="A1", first_name="Meera", last_name="Rao", gender="female",
                                     phone="6412777001", date_of_birth=years_ago(10), academic_year=g["year"], current_class=g["klass"], current_section=g["section"])
    same = {"date_of_birth": student.date_of_birth.isoformat(), "current_class": g["klass"].id}
    serializer = StudentSerializer(student, data={**same, "phone": "6412777009"}, partial=True)
    assert serializer.is_valid(), serializer.errors
    changed = StudentSerializer(student, data={"date_of_birth": years_ago(11).isoformat()}, partial=True)
    assert not changed.is_valid()


@pytest.fixture
def saved(grade_two, django_user_model):
    from rest_framework.test import APIClient
    g = grade_two
    student = Student.objects.create(school=g["school"], admission_no="A1", first_name="Meera", last_name="Rao", gender="female", roll_no="4",
                                     phone="6412777001", city="Hyderabad", date_of_birth=years_ago(7), academic_year=g["year"], current_class=g["klass"], current_section=g["section"])
    Student.objects.create(school=g["school"], admission_no="A2", first_name="Kabir", last_name="Khan", gender="male", roll_no="5",
                           phone="6412777002", date_of_birth=years_ago(7), academic_year=g["year"], current_class=g["klass"], current_section=g["section"])
    client = APIClient()
    client.force_authenticate(django_user_model.objects.create_superuser(username="age_admin", password="x", school=g["school"]))
    return client, student, f"/api/v1/students/students/{student.pk}/"


def test_changing_one_detail_keeps_all_the_others(saved):
    client, student, url = saved
    response = client.patch(url, {"phone": "6412777009"}, format="json")
    assert response.status_code == 200, response.data
    student.refresh_from_db()
    assert student.phone == "6412777009"
    assert (student.last_name, student.gender, student.roll_no, student.city) == ("Rao", "female", "4", "Hyderabad")
    assert student.current_section_id is not None


@pytest.mark.parametrize("change", [{"date_of_birth": "1990-06-01"}, {"roll_no": "5"}])
def test_edit_through_the_api_is_checked_against_the_saved_student(saved, change):
    client, student, url = saved
    assert client.patch(url, change, format="json").status_code == 400
