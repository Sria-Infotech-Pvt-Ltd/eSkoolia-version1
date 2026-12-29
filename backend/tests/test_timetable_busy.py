"""Choosing a teacher for a period: busy means booked elsewhere at that time, this school year."""
from datetime import time

import pytest
from django.contrib.auth import get_user_model

from apps.academics.models import ClassRoutineSlot, ClassSubjectAssignment
from apps.core.models import AcademicYear, Section, Subject
from apps.hr.models import Department, Staff


@pytest.mark.django_db
def test_a_teacher_is_not_busy_because_of_the_period_being_edited(admin_client, school, academic_year, school_class, section):
    other = Section.objects.create(school_class=school_class, name="B")
    last_year = AcademicYear.objects.create(school=school, name="2024-2025", start_date="2024-06-01", end_date="2025-03-31")
    subject = Subject.objects.create(school=school, name="Maths", code="MAT")
    teacher = get_user_model().objects.create_user(username="t", password="TestPass@123", school=school)
    Staff.objects.create(school=school, user=teacher, staff_no="T1", first_name="T", join_date="2020-01-01", status="active",
                         department=Department.objects.create(school=school, name="Academic"))
    for year, where in ((academic_year, section), (academic_year, other), (last_year, section)):
        ClassSubjectAssignment.objects.create(school=school, academic_year=year, school_class=school_class, section=where, subject=subject, teacher=teacher)

    def book(year, where, start):
        ClassRoutineSlot.objects.create(school=school, academic_year=year, school_class=school_class, section=where, subject=subject,
                                        teacher=teacher, day="monday", start_time=start, end_time=start.replace(minute=45))

    def busy(start, where=section):
        (row,) = admin_client.get("/api/v1/academics/staff/teachers/", {
            "subject": subject.pk, "available_day": "monday", "available_start_time": start, "academic_year_id": academic_year.pk,
            "class_id": school_class.pk, "section_id": where.pk}).data
        return row["is_busy"]

    book(academic_year, section, time(9))
    book(last_year, section, time(11))
    assert (busy("09:00"), busy("09:00", other), busy("11:00"), busy("11:00", other)) == (False, True, False, False)
