"""One teacher per subject and section; a subject listed without a teacher waits for one."""
from datetime import date

import pytest

from apps.academics.models import ClassSubjectAssignment
from apps.access_control.models import Role, UserRole
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.users.models import User

pytestmark = pytest.mark.django_db


def test_the_waiting_subject_gets_its_teacher_and_keeps_it(school, admin_client):
    year = AcademicYear.objects.create(school=school, name="2026-2027", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grade = Class.objects.create(school=school, name="Class 5")
    section, english = Section.objects.create(school_class=grade, name="D"), Subject.objects.create(school=school, name="English", code="ENG")
    role = Role.objects.create(school=school, name="Teacher", portal_type="teacher")
    kavya, naveen = (User.objects.create_user(n, password="x12345678", school=school, first_name=n.title()) for n in ("kavya", "naveen"))
    for teacher in (kavya, naveen):
        UserRole.objects.create(user=teacher, role=role)
    waiting = ClassSubjectAssignment.objects.create(school=school, academic_year=year, school_class=grade, section=section, subject=english)

    def assign(teacher):
        return admin_client.post("/api/v1/academics/class-subjects/", {
            "academic_year_id": year.pk, "class_id": grade.pk, "section_id": section.pk, "subject_id": english.pk, "teacher_id": teacher.pk}, format="json")

    assert assign(kavya).status_code == 201
    row = ClassSubjectAssignment.objects.get()
    assert (row.pk, row.teacher) == (waiting.pk, kavya)
    again = assign(naveen)
    assert again.status_code == 400 and "Kavya" in str(again.data)
    row.refresh_from_db()
    assert row.teacher == kavya
