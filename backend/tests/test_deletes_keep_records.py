"""A delete must not take marks, attendance or salary records with it."""
from datetime import date

import pytest

from apps.core.models import AcademicYear, Class, Section, Subject
from apps.exams.models import ExamGradeScale, ExamGradeScaleGroup, ExamMarkRegister, ExamMarkRegisterPart, ExamRoutine, ExamSetup, ExamType
from apps.hr.models import Staff, StaffAttendance
from apps.students.models import Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db


@pytest.fixture
def one(school, admin_client):
    client = admin_client
    year = AcademicYear.objects.create(school=school, name="2026-27", start_date=date(2026, 6, 1), end_date=date(2027, 4, 30), is_current=True)
    grade = Class.objects.create(school=school, name="Grade 3", numeric_order=3)
    section = Section.objects.create(school_class=grade, name="A")
    return {"school": school, "client": client, "year": year, "grade": grade, "section": section,
            "exam": ExamType.objects.create(school=school, academic_year=year, title="Unit Test 1"),
            "subject": Subject.objects.create(school=school, name="English", code="ENG")}


def slot(one, **more):
    return {"exam_type_id": one["exam"].pk, "class_id": one["grade"].pk, "section_id": one["section"].pk, "subject": one["subject"].pk,
            "exam_date": "2026-12-29", "start_time": "09:00:00", "end_time": "11:00:00", **more}


def test_exam_type_in_use_is_kept(one):
    url = f"/api/v1/exams/types/{one['exam'].pk}/"
    assert one["client"].post("/api/v1/exams/exam-command-center/", slot(one), format="json").status_code == 201
    refused = one["client"].delete(url)
    assert refused.status_code == 400 and "Unit Test 1 cannot be deleted" in str(refused.data)
    assert ExamRoutine.objects.count() == 1
    ExamRoutine.objects.all().delete()
    assert one["client"].delete(url).status_code == 204


def test_same_subject_twice_says_which_slot(one):
    post = lambda **more: one["client"].post("/api/v1/exams/exam-command-center/", slot(one, **more), format="json")
    assert post().status_code == 201
    again = post(exam_date="2026-12-30")
    assert again.status_code == 400 and "already in this exam's timetable, on 29/12/2026" in str(again.data)


def test_class_and_section_with_students_are_kept(one):
    student = Student.objects.create(school=one["school"], first_name="Asha", admission_no="A1", current_class=one["grade"], current_section=one["section"])
    for path in (f"classes/{one['grade'].pk}", f"sections/{one['section'].pk}"):
        refused = one["client"].delete(f"/api/v1/core/{path}/")
        assert refused.status_code == 400 and "1 students" in str(refused.data)
    student.refresh_from_db()
    assert student.current_section_id == one["section"].pk
    student.delete()
    assert one["client"].delete(f"/api/v1/core/classes/{one['grade'].pk}/").status_code == 204
    assert not Section.objects.exists()


def test_staff_with_attendance_are_kept(one):
    staff = Staff.objects.create(school=one["school"], staff_no="S1", first_name="Ravi", join_date=date(2026, 6, 1))
    StaffAttendance.objects.create(school=one["school"], staff=staff, attendance_date=date(2026, 12, 29), attendance_type="P")
    refused = one["client"].delete(f"/api/v1/hr/staff/{staff.pk}/")
    assert refused.status_code == 400 and "1 attendance records" in str(refused.data) and "Offboarding" in str(refused.data)
    assert StaffAttendance.objects.exists()


def test_grade_table_is_saved_whole_or_not_at_all(one):
    group = ExamGradeScaleGroup.objects.create(school=one["school"], name="Grades", style="letter")
    ExamGradeScale.objects.create(school=one["school"], group=group, name="Old", min_percent=0, max_percent=100)
    url = f"/api/v1/exams/grade-scale-groups/{group.pk}/bands/"
    band = lambda name, low, high: {"name": name, "min_percent": low, "max_percent": high}
    assert one["client"].put(url, {"bands": [band("A", 50, 100), band("B", 40, 60)]}, format="json").status_code == 400
    assert one["client"].put(url, {"bands": []}, format="json").status_code == 400
    assert list(group.bands.values_list("name", flat=True)) == ["Old"]
    assert one["client"].put(url, {"bands": [band("A", 50, 100), band("B", 0, 49.99)]}, format="json").status_code == 200
    assert sorted(group.bands.values_list("name", flat=True)) == ["A", "B"]
    foreign = ExamGradeScaleGroup.objects.create(school=School.objects.create(name="Other", code="OTHER"), name="Theirs", style="letter")
    assert one["client"].put(f"/api/v1/exams/grade-scale-groups/{foreign.pk}/bands/", {"bands": [band("A", 0, 100)]}, format="json").status_code == 404


def test_marks_survive_a_changed_exam_setup(one):
    client = one["client"]
    def store(parts):
        total = sum(parts.values())
        return client.post("/api/v1/exams/exam-setup/store/", {
            "class_id": one["grade"].pk, "section": one["section"].pk, "subject": one["subject"].pk, "exam_term_id": one["exam"].pk,
            "total_exam_mark": total, "totalMark": total, "exam_title": list(parts), "exam_mark": [str(v) for v in parts.values()]}, format="json")
    assert store({"Theory": 80, "Practical": 20}).status_code == 201
    student = Student.objects.create(school=one["school"], first_name="Asha", admission_no="A1", current_class=one["grade"], current_section=one["section"])
    register = ExamMarkRegister.objects.create(school=one["school"], exam_term=one["exam"], school_class=one["grade"], section=one["section"], subject=one["subject"], student=student, total_marks=70)
    ExamMarkRegisterPart.objects.create(register=register, exam_setup=ExamSetup.objects.get(exam_title="Theory"), marks=70)

    assert store({"Theory": 80, "Practical": 20}).status_code == 201  # saved again unchanged
    assert store({"Theory": 90, "Oral": 10}).status_code == 201  # a part without marks may go
    for parts, why in (({"Written": 100}, "cannot be removed"), ({"Theory": 60, "Oral": 40}, "a higher mark is already entered")):
        refused = store(parts)
        assert refused.status_code == 400 and why in str(refused.data)
    assert client.delete(f"/api/v1/exams/exam-setup/delete/{one['exam'].pk}/").status_code == 400
    assert list(register.parts.values_list("exam_setup__exam_title", "marks")) == [("Theory", 70)]
    assert dict(ExamSetup.objects.values_list("exam_title", "exam_mark")) == {"Theory": 90, "Oral": 10}


def test_sections_deleted_together(one):
    empty = Section.objects.create(school_class=one["grade"], name="B")
    Student.objects.create(school=one["school"], first_name="Asha", admission_no="A1", current_class=one["grade"], current_section=one["section"])
    url = "/api/v1/core/sections/bulk-delete/"
    assert one["client"].post(url, {"ids": [empty.pk, one["section"].pk]}, format="json").status_code == 400
    assert Section.objects.count() == 2
    assert one["client"].post(url, {"ids": [empty.pk]}, format="json").data["deleted"] == 1


def test_new_exam_type_belongs_to_the_year_and_has_its_own_name(one):
    made = one["client"].post("/api/v1/exams/types/", {"title": "Pre-Board"}, format="json")
    assert made.status_code == 201 and made.data["academic_year"] == one["year"].pk
    assert one["client"].post("/api/v1/exams/types/", {"title": "pre-board "}, format="json").status_code == 400
    assert one["client"].patch(f"/api/v1/exams/types/{made.data['id']}/", {"title": "Pre-Board", "weight_percent": "10"}, format="json").status_code == 200


def test_a_route_is_saved_with_all_its_stops_or_not_at_all(one):
    from apps.transport.models import BusStop, TransportRoute

    post = lambda stops: one["client"].post("/api/v1/core/transport-routes/", {"title": "Gate", "code": "R9", "fare": 0, "stops": stops}, format="json")
    good = {"stop_name": "One", "latitude": 17.44, "longitude": 78.39}
    refused = post([good, {**good, "stop_name": ""}])
    assert refused.status_code == 400 and "Stop 2" in str(refused.data)
    assert not TransportRoute.objects.exists()
    assert post([good, {**good, "stop_name": "Two"}]).status_code == 201
    assert list(BusStop.objects.order_by("stop_order").values_list("stop_name", "stop_order")) == [("One", 1), ("Two", 2)]


def test_a_year_with_exams_is_kept_and_an_empty_one_can_go(one):
    refused = one["client"].delete(f"/api/v1/core/academic-years/{one['year'].pk}/")
    assert refused.status_code == 400 and "2026-27 cannot be deleted because it is in use" in str(refused.data)
    assert ExamType.objects.filter(pk=one["exam"].pk).exists()
    spare = AcademicYear.objects.create(school=one["school"], name="2028-29", start_date=date(2028, 6, 1), end_date=date(2029, 4, 30))
    assert one["client"].delete(f"/api/v1/core/academic-years/{spare.pk}/").status_code == 204


def test_a_period_in_the_exam_timetable_is_kept(one):
    from apps.core.models import ClassPeriod
    period = ClassPeriod.objects.create(school=one["school"], period="Period 1", start_time="09:00", end_time="10:00")
    assert one["client"].post("/api/v1/exams/exam-command-center/", slot(one), format="json").status_code == 201
    ExamRoutine.objects.update(exam_period=period)
    refused = one["client"].delete(f"/api/v1/core/class-periods/{period.pk}/")
    assert refused.status_code == 400 and "1 exam timetable entries" in str(refused.data)
    ExamRoutine.objects.update(exam_period=None)
    assert one["client"].delete(f"/api/v1/core/class-periods/{period.pk}/").status_code == 204
