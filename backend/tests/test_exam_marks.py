"""A mark means the same to the office, the teacher, the profile and the parent, and an empty box is never a zero."""
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
from apps.access_control.models import Role, UserRole
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.exams.models import (
    Exam, ExamAttendance, ExamAttendanceChild, ExamGradeScale, ExamMarkRegister, ExamResultModerationFlag, ExamResultPublish,
    ExamSetup, ExamType, ReportCardSetting,
)
from apps.hr.models import Staff
from apps.students.models import Guardian, Student

pytestmark = pytest.mark.django_db
OFFICE, TEACHER, PARENT = "/api/v1/exams/exam-marks/", "/api/v1/teacher/exam-marks/", "/api/v1/parent/results/"


def signed_in(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


class World:
    def __init__(self, school):
        self.school = school
        self.year = AcademicYear.objects.create(school=school, name="2026-2027", start_date="2026-06-01", end_date="2027-03-31", is_current=True)
        self.grade = Class.objects.create(school=school, name="Grade 3")
        self.a, self.b = (Section.objects.create(school_class=self.grade, name=name) for name in "AB")
        self.subject = Subject.objects.create(school=school, name="Telugu", code="TEL")
        self.term = ExamType.objects.create(school=school, title="Unit Test", academic_year=self.year)
        self.exam = Exam.objects.create(school=school, academic_year=self.year, exam_type=self.term, name="Unit Test", start_date="2026-08-01", end_date="2026-08-05")
        self.theory, self.oral = (self.setup(self.a, title, mark) for title, mark in (("Theory", 80), ("Oral", 20)))
        self.theory_b = self.setup(self.b, "Theory", 80)
        for name, low, high in (("A", 90, 100), ("B", 50, 89), ("F", 0, 49)):
            ExamGradeScale.objects.create(school=school, name=name, min_percent=low, max_percent=high, gpa=Decimal(low) / 10)
        self.admin = self.person("head", is_school_admin=True)
        self.teacher = self.person("teacher", "teacher")
        Staff.objects.create(school=school, user=self.teacher, staff_no="T1", first_name="T", join_date="2020-01-01", status="active")
        ClassSubjectAssignment.objects.create(
            school=school, academic_year=self.year, school_class=self.grade, section=self.a, subject=self.subject, teacher=self.teacher)
        self.parent = self.person("parent", "parent")
        guardian = Guardian.objects.create(school=school, user=self.parent, full_name="Parent", phone="9876500000")
        self.asha = self.child("Asha", self.a, guardian=guardian)
        self.ravi, self.noor = self.child("Ravi", self.a), self.child("Noor", self.a)
        self.ben = self.child("Ben", self.b)
        register = ExamAttendance.objects.create(
            school=school, academic_year=self.year, exam_term=self.term, school_class=self.grade, section=self.a, subject=self.subject)
        for child, kind in ((self.asha, "P"), (self.ravi, "P"), (self.noor, "A")):
            ExamAttendanceChild.objects.create(attendance=register, student=child, school_class=self.grade, section=self.a, attendance_type=kind)

    def setup(self, section, title, mark):
        return ExamSetup.objects.create(school=self.school, exam_term=self.term, school_class=self.grade, section=section, subject=self.subject, exam_title=title, exam_mark=mark)

    def person(self, name, portal=None, **more):
        user = get_user_model().objects.create_user(username=name, password="TestPass@123", school=self.school, **more)
        if portal:
            UserRole.objects.create(user=user, role=Role.objects.create(school=self.school, name=portal.title(), portal_type=portal))
        return user

    def child(self, name, section, **more):
        return Student.objects.create(school=self.school, first_name=name, last_name="Rao", admission_no=name, academic_year=self.year,
                                      current_class=self.grade, current_section=section, status="active", **more)

    def office(self, rows, section="a", path="store/"):
        """rows: {student: (theory, oral) or "absent"}"""
        return signed_in(self.admin).post(f"{OFFICE}{path}", {
            "exam_id": self.term.pk, "class_id": self.grade.pk, "subject_id": self.subject.pk,
            "section_id": getattr(self, section).pk if section else None,
            "markStore": {str(child.pk): {"student": child.pk, "marks": {} if typed == "absent" else self.boxes(typed),
                                          "absent_students": [child.pk] if typed == "absent" else []} for child, typed in rows.items()},
        }, format="json")

    def boxes(self, typed):
        return {str(box.pk): mark for box, mark in zip((self.theory, self.oral), typed)}

    def search(self):
        return signed_in(self.admin).post(f"{OFFICE}create-search/", {
            "exam": self.term.pk, "subject": self.subject.pk, "class_id": self.grade.pk, "section": self.a.pk}, format="json")

    def teach(self, path, rows=None):
        body = {"exam_id": self.exam.pk, "class_id": self.grade.pk, "section_id": self.a.pk, "subject_id": self.subject.pk}
        if rows is not None:
            body["students"] = [{"student_record_id": child.pk, "is_absent": typed == "absent", "marks": {} if typed == "absent" else self.boxes(typed)}
                                for child, typed in rows.items()]
        return signed_in(self.teacher).post(f"{TEACHER}{path}/", body, format="json")

    def sheet(self, child):
        return ExamMarkRegister.objects.filter(student=child).values_list("total_marks", "is_absent", "total_gpa_grade").first()


@pytest.fixture
def world(school):
    return World(school)


def test_an_empty_box_is_not_a_zero_but_a_typed_zero_is(world):
    done = world.office({world.asha: ("70", "20"), world.ravi: ("", ""), world.noor: ("0", "0")})
    assert (done.status_code, done.data["saved"], done.data["not_entered"]) == (200, 2, 1), done.data
    assert world.sheet(world.asha) == (Decimal("90"), False, "A")
    assert world.sheet(world.ravi) is None
    assert world.sheet(world.noor) == (Decimal("0"), False, "F")


def test_absent_on_the_exam_day_starts_as_absent_for_office_and_teacher(world):
    for answer in (world.search(), world.teach("students")):
        assert answer.status_code == 200, answer.data
        assert {row["first_name"]: row["is_absent"] for row in answer.data["students"]} == {"Asha": False, "Ravi": False, "Noor": True}


@pytest.mark.parametrize("typed", ["81", "-1", "abc", "NaN"])
def test_one_impossible_mark_names_the_child_and_saves_nothing(world, typed):
    for answer in (world.office({world.asha: ("70", "20"), world.ravi: (typed, "5")}), world.teach("save", {world.asha: ("70", "20"), world.ravi: (typed, "5")})):
        assert answer.status_code == 400 and "Ravi Rao" in str(answer.data) and "80" in str(answer.data)
    assert not ExamMarkRegister.objects.exists()


def test_teacher_and_office_give_the_same_total_and_grade(world):
    # 89.5 lies between the bands 50-89 and 90-100
    assert world.teach("save", {world.asha: ("70", "19.5")}).data["saved"] == 1
    by_teacher = world.sheet(world.asha)
    world.office({world.asha: ("70", "19.5")})
    assert by_teacher == world.sheet(world.asha) == (Decimal("89.50"), False, "B")


def test_a_half_filled_sheet_has_no_grade_and_cannot_be_published(world):
    assert world.office({world.asha: ("70", "")}).data["partly_entered"] == 1
    assert world.sheet(world.asha) == (Decimal("70"), False, "")
    answer = signed_in(world.admin).post("/api/v1/exams/exam-result-publish/store/", {"exam_id": world.term.pk, "class_id": world.grade.pk, "section_id": world.a.pk}, format="json")
    assert answer.status_code == 400 and "Asha Rao (Telugu)" in answer.data["message"]


def test_a_handed_in_sheet_is_complete_closed_to_the_teacher_and_can_be_given_back(world):
    world.teach("save", {world.asha: ("70", "20"), world.noor: "absent"})
    assert "Ravi Rao" in str(world.teach("lock").data)
    world.teach("save", {world.ravi: ("40", "10")})
    assert world.teach("lock").data["locked"] == 3
    assert world.teach("save", {world.asha: ("1", "1")}).status_code == 400
    assert world.search().data["is_locked"] is True
    assert world.office({world.asha: ("75", "20")}).status_code == 200  # the office may correct it, and it stays handed in
    assert world.sheet(world.asha)[0] == 95 and ExamMarkRegister.objects.get(student=world.asha).is_locked
    given_back = signed_in(world.admin).post(f"{OFFICE}unlock/", {"exam": world.term.pk, "subject": world.subject.pk, "class_id": world.grade.pk, "section": world.a.pk}, format="json")
    assert given_back.data == {"unlocked": 3}
    assert world.teach("save", {world.asha: ("70", "20")}).status_code == 200


def test_whole_class_sheet_puts_each_mark_in_the_childs_own_section(world):
    world.office({world.ben: ("60",)}, section=None)
    register = ExamMarkRegister.objects.get(student=world.ben)
    assert (register.section_id, register.parts.get().exam_setup_id, register.total_marks) == (world.b.pk, world.theory_b.pk, 60)


def test_emptied_boxes_go_but_a_total_from_an_older_system_stays(world):
    world.office({world.asha: ("70", "20")})
    ExamMarkRegister.objects.create(school=world.school, exam_term=world.term, school_class=world.grade, section=world.a, subject=world.subject, student=world.ravi, total_marks=55)
    world.office({world.asha: ("", ""), world.ravi: ("", "")})
    assert world.sheet(world.asha) is None and world.sheet(world.ravi)[0] == 55


def test_parents_see_exactly_what_was_saved_once_it_is_published(world):
    world.office({world.asha: ("30", "2")})
    see = lambda: signed_in(world.parent).get(f"{PARENT}?child_id={world.asha.pk}").data["terms"]
    child = lambda: str(signed_in(world.parent).get(f"/api/v1/parent/children/{world.asha.pk}/").json())
    assert see() == [] and "Unit Test" not in child()
    ExamResultPublish.objects.create(school=world.school, exam_term=world.term, school_class=world.grade, section=world.a, is_published=True)
    assert "Unit Test" in child()
    (term,), card = see(), signed_in(world.parent).get(f"{PARENT}report-card/?child_id={world.asha.pk}").data["rows"]
    assert term["term"] == "Unit Test" and term["marks"] == card
    assert {key: card[0][key] for key in ("subject", "obtained", "full_marks", "pass_marks", "grade", "pass_fail")} == {
        "subject": "Telugu", "obtained": 32.0, "full_marks": 100.0, "pass_marks": 33.0, "grade": "F", "pass_fail": "Fail"}
    assert signed_in(world.parent).get(f"{PARENT}?child_id={world.ravi.pk}").status_code in (403, 404)


def test_another_school_cannot_write_or_read_these_marks(world):
    from apps.tenancy.models import School
    stranger = get_user_model().objects.create_user(username="x", password="TestPass@123", school=School.objects.create(name="Other", code="OTH"), is_school_admin=True)
    world.admin = stranger
    assert world.office({world.asha: ("70", "20")}).status_code == 400
    assert world.search().status_code == 400 and not ExamMarkRegister.objects.exists()


def test_students_are_listed_in_the_order_of_their_roll_numbers(world):
    for child, roll in ((world.asha, "10"), (world.ravi, "2"), (world.noor, "")):
        Student.objects.filter(pk=child.pk).update(roll_no=roll)
    for answer in (world.search(), world.teach("students")):
        assert [row["first_name"] for row in answer.data["students"]] == ["Ravi", "Asha", "Noor"]


def test_report_card_follows_the_setup(school):
    w = World(school)
    assert w.office({w.asha: (30, 10)}).status_code in (200, 201)
    ExamMarkRegister.objects.filter(student=w.asha).update(teacher_remarks="Practise reading")
    card = lambda: signed_in(w.parent).get(f"{PARENT}report-card/", {"child_id": w.asha.pk}).data
    assert card()["rows"] == [] and card()["cards"] == {}  # nothing before it is published
    ExamResultPublish.objects.create(school=school, exam_term=w.term, school_class=w.grade, section=w.a, academic_year=w.year, is_published=True)
    first = card()
    extras = first["cards"]["Unit Test"]
    assert first["rows"][0]["remarks"] == "Practise reading"
    assert "40.0% overall" in extras["notes"] and extras["improvement"] == ["Telugu: 40%"] and extras["activities"] == []

    setting = ReportCardSetting.objects.create(
        school=school, academic_year=w.year, include_comments=False, include_overall_notes=False, include_improvement=False,
        include_co_scholastic=False, include_attendance=False, visible_to_class_teacher=False, visible_to_subject_teacher=False)
    second = card()
    extras = second["cards"]["Unit Test"]
    assert second["rows"][0]["remarks"] == "" and extras["notes"] is None and extras["improvement"] is None and extras["activities"] is None

    mine = lambda: signed_in(w.teacher).get(f"/api/v1/teacher/students/{w.asha.pk}/report-card/")
    assert mine().status_code == 403
    setting.visible_to_subject_teacher = True
    setting.save()
    assert mine().status_code == 200 and mine().data["rows"]
    assert signed_in(w.teacher).get(f"/api/v1/teacher/students/{w.ben.pk}/report-card/").status_code == 403  # not a class they teach


PUBLISH = "/api/v1/exams/exam-result-publish/"


def test_an_odd_mark_waits_for_a_decision_and_a_given_back_one_for_the_teacher(world):
    world.office({world.asha: ("70", "20"), world.ravi: ("70", "20")})
    world.term = ExamType.objects.create(school=world.school, title="Half Yearly", academic_year=world.year)
    world.theory, world.oral = (world.setup(world.a, title, mark) for title, mark in (("Theory", 80), ("Oral", 20)))
    head, where = signed_in(world.admin), {"exam_id": world.term.pk, "class_id": world.grade.pk, "section_id": world.a.pk}
    seen = lambda: head.post(f"{PUBLISH}search/", {"exam": world.term.pk, "class_id": world.grade.pk, "section": world.a.pk}, format="json").data
    world.office({world.asha: ("20", "10"), world.ravi: ("65", "20"), world.noor: ("0", "0")})
    flags = {flag.student_id: flag for flag in ExamResultModerationFlag.objects.all()}
    assert set(flags) == {world.asha.pk, world.noor.pk} and "30% now, 90% in Unit Test" in flags[world.asha.pk].detail
    assert seen()["pending_moderation_count"] == 2
    assert "2 flagged" in head.post(f"{PUBLISH}store/", where, format="json").data["message"]

    decide = lambda child, what: head.post(f"/api/v1/exams/result-publish-moderation-flags/{flags[child.pk].pk}/{what}/")
    assert decide(world.noor, "approve").status_code == 200
    assert decide(world.asha, "reject").status_code == 200
    assert (seen()["pending_moderation_count"], seen()["given_back"]) == (0, ["Asha Rao (Telugu)"])
    assert "Asha Rao" in head.post(f"{PUBLISH}store/", where, format="json").data["message"]

    world.office({world.asha: ("68", "20"), world.noor: ("0", "0")})  # corrected; the approved zero is not asked about again
    assert (seen()["pending_moderation_count"], seen()["given_back"]) == (0, [])


def test_flags_follow_the_schools_choice(world):
    setting = ReportCardSetting.objects.create(school=world.school, academic_year=world.year, moderation_workflow="custom")
    world.office({world.asha: ("0", "0")})
    look = lambda: signed_in(world.admin).post(f"{PUBLISH}search/", {"exam": world.term.pk, "class_id": world.grade.pk, "section": None}, format="json").data["pending_moderation_count"]
    assert look() == 0
    ReportCardSetting.objects.filter(pk=setting.pk).update(moderation_workflow="bulk")
    assert look() == 1
    world.office({world.asha: ("40", "10")})
    assert look() == 0


def test_a_teacher_opens_the_students_they_teach(world):
    """No permission has to be ticked: teaching the class is enough, and only for what that teacher teaches."""
    maths = Subject.objects.create(school=world.school, name="Maths", code="MAT")
    ExamSetup.objects.create(school=world.school, exam_term=world.term, school_class=world.grade, section=world.a, subject=maths, exam_title="Theory", exam_mark=50)
    world.office({world.asha: ("70", "20")})
    ExamMarkRegister.objects.create(school=world.school, academic_year=world.year, exam_term=world.term, school_class=world.grade, section=world.a,
                                    subject=maths, student=world.asha, total_marks=25)
    teacher = signed_in(world.teacher)
    page = lambda child: teacher.get(f"/api/v1/teacher/students/{child.pk}/")
    row = lambda: next(s for s in teacher.get("/api/v1/teacher/students/", {"class_id": world.grade.pk, "section_id": world.a.pk}).json() if s["id"] == world.asha.pk)

    seen = page(world.asha).json()
    assert seen["sections_available"] == ["overview", "medical", "academic", "attendance", "homework", "communication", "notes"]
    assert [m["subject"] for m in seen["academic"]["marks"]] == ["Telugu"] and row()["avg_score"] == 90.0
    assert "address" not in str(seen).lower()
    assert page(world.ben).status_code == 403  # section B is not theirs
    assert teacher.get(f"/api/v1/teacher/students/{world.asha.pk}/credentials/").status_code == 403
    assert teacher.post(f"/api/v1/teacher/students/{world.asha.pk}/reset-password/", {"target": "parent"}, format="json").status_code == 403

    ClassTeacherAssignment.objects.create(school=world.school, academic_year=world.year, school_class=world.grade, section=world.a, teacher=world.teacher)
    assert {m["subject"] for m in page(world.asha).json()["academic"]["marks"]} == {"Maths", "Telugu"} and row()["avg_score"] == 70.0
