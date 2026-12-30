"""Approved leave, staff attendance and the home page agree on who is away, and staff are counted by position."""
from datetime import date, timedelta

import pytest
from rest_framework.test import APIClient

from apps.academics.models import ClassTeacherAssignment
from apps.attendance.models import StudentAttendance
from apps.communication.models import CommunicationNotification
from apps.core.models import AcademicYear, Class, Holiday, Section
from apps.hr.models import Department, Designation, LeaveRequest, LeaveType, Staff, StaffAttendance
from apps.hr.on_leave import approved
from apps.hr.substitutes import substitute_options
from apps.settings.models import SchoolAttendancePolicy
from apps.students.models import Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
DAY = date(2026, 12, 16)  # a Wednesday
SUMMARY = "/api/v1/hr/staff-attendance/daily-summary/"


class Place:
    def __init__(self, users, code):
        self.users, self.code = users, code
        self.school = School.objects.create(name=f"School {code}", code=code)
        self.admin = users.objects.create_user(username=f"{code}_admin", password="x12345678", school=self.school, is_school_admin=True)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.kind = LeaveType.objects.create(school=self.school, name="Casual Leave")
        self.posts = {}

    def post(self, name, department="Office"):
        part, _ = Department.objects.get_or_create(school=self.school, name=department)
        return Designation.objects.create(school=self.school, department=part, name=name)

    def person(self, first, post):
        if post and post not in self.posts:
            self.posts[post] = self.post(post)
        user = self.users.objects.create_user(username=f"{self.code}_{first}", password="x12345678", school=self.school)
        return Staff.objects.create(school=self.school, staff_no=f"{self.code}{first}", first_name=first, last_name="X", user=user,
                                    designation=self.posts.get(post), join_date=date(2020, 6, 1), status="active")

    def leave(self, staff, start=DAY, days=1, **more):
        return LeaveRequest.objects.create(school=self.school, staff=staff, leave_type=self.kind, from_date=start,
                                           to_date=start + timedelta(days=days - 1), reason="x", **{"status": "approved", **more})

    def mark(self, staff, mark, day=DAY, note="Fever"):
        answer = self.client.post("/api/v1/hr/staff-attendance/bulk-store/", {"rows": [
            {"staff": staff.pk, "attendance_date": str(day), "attendance_type": mark, "note": note}]}, format="json")
        assert answer.status_code == 200, answer.data
        return StaffAttendance.objects.get(staff=staff, attendance_date=day)

    def summary(self, day=DAY):
        return self.client.get(SUMMARY, {"date": str(day)}).json()


@pytest.fixture
def place(django_user_model):
    return Place(django_user_model, "ONE")


def test_absent_on_approved_leave_is_saved_as_leave(place):
    asha, bala, chitra = (place.person(n, "PRT Teacher") for n in ("asha", "bala", "chitra"))
    place.leave(asha)
    place.leave(bala, status="pending")
    place.leave(chitra, half_day_type="AM")
    saved = place.mark(asha, "A", note="")
    assert (saved.attendance_type, saved.note) == ("L", "Casual Leave")
    assert place.mark(bala, "A").attendance_type == "A"  # not approved
    assert place.mark(chitra, "A").attendance_type == "A"  # only half the day
    assert place.mark(asha, "P").attendance_type == "P"  # came to work after all


def test_leave_approved_later_turns_the_absence_into_leave(place):
    asha = place.person("asha", "PRT Teacher")
    place.mark(asha, "A")
    place.mark(asha, "P", DAY + timedelta(days=1))
    approved(place.leave(asha, days=2))
    marks = StaffAttendance.objects.filter(staff=asha).order_by("attendance_date").values_list("attendance_type", flat=True)
    assert list(marks) == ["L", "P"]


def test_counts_are_kept_by_position(place):
    asha, bala, chitra = place.person("asha", "PRT Teacher"), place.person("bala", "PGT Teacher"), place.person("chitra", "PRT Teacher")
    driver = place.person("dev", "Bus Driver")
    place.person("esha", "Attender"), place.person("farah", None)
    place.leave(bala)  # nobody has marked bala yet
    place.mark(asha, "P"), place.mark(chitra, "A"), place.mark(driver, "P")
    found = place.summary()
    rows = {r["name"]: (r["total"], r["present"], r["absent"], r["leave"], r["unmarked"]) for r in found["positions"]}
    assert rows == {"Teachers": (3, 1, 1, 1, 0), "Bus Driver": (1, 1, 0, 0, 0), "Attender": (1, 0, 0, 0, 1), "No position set": (1, 0, 0, 0, 1)}
    extra = place.person("gita", "Bus Driver")  # the same post in another department joins the same group
    Staff.objects.filter(pk=extra.pk).update(designation=place.post("bus driver", "Transport"))
    assert [r["total"] for r in place.summary()["positions"] if r["name"].lower() == "bus driver"] == [2]
    assert found["positions"][0]["name"] == "Teachers"
    assert (found["total_staff"], found["present"], found["absent"], found["leave"], found["marked"]) == (6, 2, 1, 1, 3)
    assert found["on_leave"] == {str(bala.pk): "Casual Leave"}
    teachers = place.client.get("/api/v1/hr/staff/", {"position": "teachers"}).json()["results"]
    assert {s["first_name"] for s in teachers} == {"asha", "bala", "chitra"}
    key = next(r["key"] for r in found["positions"] if r["name"] == "Bus Driver")
    marks = place.client.get("/api/v1/hr/staff-attendance/", {"position": key, "attendance_date": str(DAY)}).json()["results"]
    assert [m["staff"] for m in marks] == [driver.pk]


def test_nobody_is_on_leave_on_a_holiday_or_weekly_off(place):
    place.leave(place.person("asha", "PRT Teacher"), days=6)  # Wednesday to Monday
    Holiday.objects.create(school=place.school, name="Founders Day", date=DAY + timedelta(days=1))
    SchoolAttendancePolicy.objects.create(school=place.school, name="All staff", is_default=True, weekly_off_sat=False)
    assert [place.summary(DAY + timedelta(days=n))["leave"] for n in (0, 1, 2, 4)] == [1, 0, 1, 0]


def test_another_schools_staff_are_never_counted(place, django_user_model):
    other = Place(django_user_model, "TWO")
    other.leave(other.person("zara", "Bus Driver"))
    key = other.summary()["positions"][0]["key"]
    assert place.summary()["positions"] == [] and place.summary()["on_leave"] == {}
    assert place.client.get("/api/v1/hr/staff/", {"position": key}).json()["results"] == []


def test_a_wrong_date_is_explained(place):
    assert place.client.get(SUMMARY, {"date": "2026-02-30"}).status_code == 400


def test_someone_already_standing_in_is_offered_last(place):
    asha, bala, chitra, dev = (place.person(n, "PRT Teacher") for n in ("asha", "bala", "chitra", "dev"))
    place.leave(asha, substitute_staff=chitra)
    rows = substitute_options(bala, DAY, DAY)
    assert [(r["name"], r["covering"]) for r in rows] == [("dev X", []), ("chitra X", ["asha"]), ("asha X", [])]
    assert rows[-1]["on_leave"] and dev.pk == rows[0]["staff_id"]


@pytest.fixture
def two_sections(place, monkeypatch):
    monkeypatch.setattr("apps.attendance.to_mark.timezone.localdate", lambda *a: DAY)
    year = AcademicYear.objects.create(school=place.school, name="2026-27", start_date=date(2026, 4, 1), end_date=date(2027, 3, 31), is_current=True)
    grade = Class.objects.create(school=place.school, name="Grade 5", numeric_order=8)
    made = []
    for name in "ABC":  # section C has no students
        section = Section.objects.create(school_class=grade, name=name)
        if name != "C":
            pupil = Student.objects.create(school=place.school, first_name=f"Pupil {name}", admission_no=f"P{name}", current_class=grade, current_section=section,
                                           date_of_birth=date(2016, 1, 1), gender="female", status="active")
            made.append((section, pupil))
    return year, grade, made


def test_home_card_counts_sections_and_reminds_their_class_teacher_once(place, two_sections):
    year, grade, ((a, pupil), (b, _)) = two_sections
    asha = place.person("asha", "PRT Teacher")
    ClassTeacherAssignment.objects.create(school=place.school, academic_year=year, school_class=grade, section=b, teacher=asha.user)
    StudentAttendance.objects.create(school=place.school, student=pupil, class_id=grade.pk, section_id=a.pk, attendance_date=DAY, attendance_type="F")
    card = place.client.get("/api/v1/attendance/dashboard/today/", {"date": str(DAY)}).json()
    assert (card["marked_sections"], card["total_sections"], card["half_day"]) == (1, 2, 1)
    assert [c["name"] for c in card["pending_classes"]] == ["Grade 5 B"]
    remind = lambda: place.client.post("/api/v1/attendance/dashboard/remind/").json()  # noqa: E731
    assert remind() == {"reminded": 1, "already_told": 0, "without_class_teacher": []}
    assert remind() == {"reminded": 0, "already_told": 1, "without_class_teacher": []}
    assert CommunicationNotification.objects.get(recipient=asha.user).body == "Please mark today's attendance for Grade 5 B."


def test_home_card_asks_for_nothing_on_a_day_off(place, two_sections):
    for day in (DAY + timedelta(days=4), DAY + timedelta(days=1)):  # a Sunday, a holiday
        Holiday.objects.get_or_create(school=place.school, name="Founders Day", date=DAY + timedelta(days=1))
        assert place.client.get("/api/v1/attendance/dashboard/today/", {"date": str(day)}).json()["pending_classes"] == []


def test_the_department_view_lists_each_departments_own_staff(place):
    asha, dev = place.person("asha", "PRT Teacher"), place.person("dev", "Bus Driver")
    place.person("farah", None)  # nobody's department
    for staff, name in ((asha, "Academic"), (dev, "Transport")):
        Staff.objects.filter(pk=staff.pk).update(department=place.post(name, name).department)
    place.mark(dev, "P")
    groups = place.summary()["departments"]
    assert [(g["name"], g["total"], g["present"]) for g in groups][:2] == [("Academic", 1, 0), ("Transport", 1, 1)]
    assert sum(g["total"] for g in groups) == 3
    for group in groups:
        listed = place.client.get("/api/v1/hr/staff/", {"status": "active", "in_department": group["key"]}).json()["results"]
        assert len(listed) == group["total"]
    marks = place.client.get("/api/v1/hr/staff-attendance/", {"in_department": groups[1]["key"], "attendance_date": str(DAY)}).json()["results"]
    assert [m["staff"] for m in marks] == [dev.pk]


def test_the_staff_report_does_not_count_leave_as_a_missed_day(place):
    asha = place.person("asha", "PRT Teacher")
    place.leave(asha)
    place.mark(asha, "A"), place.mark(asha, "P", DAY + timedelta(days=1)), place.mark(asha, "A", DAY + timedelta(days=2), "Fever|||Will call|||")
    report = place.client.get("/api/v1/reports/hr/staff-attendance/", {"group": "position"}).data
    row = report["results"][0]
    assert (row["group_name"], row["present"], row["late"], row["absent"], float(row["rate"])) == ("PRT Teacher", 1, 1, 1, 50.0)
    assert report["cards"][0]["value"] == "50.0%"
    notes = [r["note"] for r in place.client.get("/api/v1/reports/hr/staff-attendance/").data["results"]]
    assert "Fever; Will call" in notes and not any("|||" in note for note in notes)
