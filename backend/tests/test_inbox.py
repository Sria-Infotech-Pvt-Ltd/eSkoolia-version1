"""One inbox for everything people ask the school for: who may ask, who decides, and what a yes changes."""
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from apps.academics.models import ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.admissions.models import ComplaintEntry
from apps.attendance import absence
from apps.attendance.models import StudentAttendance
from apps.communication.models import CommunicationNotification
from apps.hr.models import LeaveRequest, LeaveType, Staff, StaffAttendance, StaffDocumentRequest
from apps.inbox.models import Request
from apps.students.models import StudentDocument
from apps.tenancy.models import School

from .test_exam_marks import World, signed_in

pytestmark = pytest.mark.django_db
INBOX, ASK, CONCERNS = "/api/v1/inbox/", "/api/v1/inbox/requests/", "/api/v1/inbox/concerns/"
PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"


@pytest.fixture
def world(school, monkeypatch, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    one = World(school)
    monkeypatch.setattr(absence, "school_day", lambda school_id, day: True)
    ClassTeacherAssignment.objects.create(school=school, academic_year=one.year, school_class=one.grade, section=one.a, teacher=one.teacher)
    one.staff = Staff.objects.get(user=one.teacher)
    one.day = timezone.localdate() - timedelta(days=1)
    return one


def clerk(world, name, *codes):
    user = world.person(name)
    role = Role.objects.create(school=world.school, name=name, portal_type="admin")
    for code in codes:
        RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": code.split(".")[0]})[0])
    UserRole.objects.create(user=user, role=role)
    return user


def ask(user, kind, **body):
    return signed_in(user).post(ASK, {"kind": kind, "reason": "Please", **body}, format="json")


def titles(user, box="", part="results"):
    answer = signed_in(user).get(INBOX, {"box": box} if box else {})
    assert answer.status_code == 200, answer.data
    return [row["title"] for row in answer.data[part] if not row["key"].startswith("heap")]


def press(user, label, note="", pick=None):
    """Press a button of the first row in the inbox, just as the page does."""
    row = signed_in(user).get(INBOX).data["results"][0]
    button = next(one for one in row["actions"] if one["label"] == label)
    body = {**button["body"], button["note_field"]: note, **({"to": pick} if pick else {})}
    return signed_in(user).post(button["url"], body, format="json")


# ── staff ────────────────────────────────────────────────────────────────────

def test_a_missed_attendance_is_corrected_on_request(world):
    hr = clerk(world, "hr", "human_resource.staff_attendance.edit")
    assert ask(world.teacher, "staff_attendance", for_date=str(world.day), changes={"attendance": "P"}).status_code == 201
    assert len(titles(hr)) == 1 and CommunicationNotification.objects.filter(recipient=hr, link_url="/inbox").count() == 1
    assert ask(world.teacher, "staff_attendance", for_date=str(world.day), changes={"attendance": "P"}).status_code == 400  # the same one twice
    done = press(hr, "Approve")
    assert done.status_code == 200, done.data
    assert StaffAttendance.objects.get(staff=world.staff, attendance_date=world.day).attendance_type == "P"
    assert titles(hr) == [] and len(titles(hr, "done")) == 1


def test_a_day_of_leave_or_a_day_to_come_is_not_corrected_here(world):
    StaffAttendance.objects.create(school=world.school, staff=world.staff, attendance_date=world.day, attendance_type="L")
    for day in (world.day, timezone.localdate() + timedelta(days=1), timezone.localdate() - timedelta(days=100)):
        assert ask(world.teacher, "staff_attendance", for_date=str(day), changes={"attendance": "P"}).status_code == 400
    assert not Request.objects.exists()


def test_new_details_show_old_beside_new_and_need_the_right_to_see_them(world):
    half = clerk(world, "half", "human_resource.staff.edit")
    hr = clerk(world, "hr", "human_resource.staff.edit", "human_resource.private_details.view")
    assert ask(world.teacher, "staff_details", changes={"phone": "12", "email": "a@b.in"}).status_code == 400
    assert ask(world.teacher, "staff_details", changes={"basic_salary": "900000"}).status_code == 400
    assert ask(world.teacher, "staff_details", changes={"email": "new@school.example.com", "current_address": "12 Lake Road"}).status_code == 201
    assert titles(half) == []
    row = signed_in(hr).get(INBOX).data["results"][0]
    assert {one["label"]: (one["before"], one["after"]) for one in row["changes"]}["Current address"] == ("—", "12 Lake Road")
    assert press(hr, "Approve").status_code == 200
    world.staff.refresh_from_db(), world.teacher.refresh_from_db()
    assert (world.staff.email, world.staff.current_address, world.teacher.email) == ("new@school.example.com", "12 Lake Road", "new@school.example.com")


def test_nobody_settles_their_own_request(world):
    hr = clerk(world, "hr", "human_resource.staff_attendance.edit")
    Staff.objects.create(school=world.school, user=hr, staff_no="H1", first_name="H", join_date="2020-01-01", status="active")
    assert ask(hr, "staff_attendance", for_date=str(world.day), changes={"attendance": "P"}).status_code == 201
    row = Request.objects.get()
    assert titles(hr) == []
    assert signed_in(hr).post(f"{ASK}{row.pk}/decide/", {"action": "approve"}, format="json").status_code == 404
    assert len(titles(world.admin)) == 1


# ── parents ──────────────────────────────────────────────────────────────────

def test_a_parents_correction_goes_to_the_class_teacher_first(world):
    StudentAttendance.objects.create(school=world.school, academic_year=world.year, student=world.asha, class_id=world.grade.pk, section_id=world.a.pk, attendance_date=world.day, attendance_type="A")
    office = clerk(world, "office", "student_info.student_attendance.edit")
    assert ask(world.parent, "student_attendance", student=world.asha.pk, for_date=str(world.day), changes={"attendance": "P"}).status_code == 201
    assert len(titles(world.teacher)) == 1 and titles(office) == [] and len(titles(world.admin, part="others")) == 1
    assert press(world.teacher, "Approve", "She was here.").status_code == 200
    assert StudentAttendance.objects.get(student=world.asha, attendance_date=world.day).attendance_type == "P"
    count = signed_in(world.parent).get(f"{INBOX}count/").data
    assert count["answers"] == 1
    sent = signed_in(world.parent).get(INBOX, {"box": "sent"}).data["results"][0]
    assert (sent["state"], sent["answer"]) == ("Approved", "She was here.")
    assert signed_in(world.parent).get(f"{INBOX}count/").data["answers"] == 0  # read now


def test_the_class_teacher_can_pass_it_on_and_a_late_one_reaches_the_office(world):
    office = clerk(world, "office", "student_info.student_attendance.edit")
    ask(world.parent, "student_attendance", student=world.asha.pk, for_date=str(world.day), changes={"attendance": "L"})
    assert press(world.teacher, "Pass to the office", "I was away that day.").status_code == 200
    assert titles(world.teacher) == [] and len(titles(office)) == 1
    Request.objects.all().delete()
    ask(world.parent, "student_attendance", student=world.asha.pk, for_date=str(world.day), changes={"attendance": "L"})
    assert titles(office) == []
    Request.objects.update(created_at=timezone.now() - timedelta(days=3))
    assert len(titles(office)) == 1 and len(titles(world.teacher)) == 1


def test_a_new_address_and_number_reach_the_students_record(world):
    blind = clerk(world, "blind", "student_info.add_student.edit")
    office = clerk(world, "office", "student_info.add_student.edit", "student_info.private_details.view")
    now = signed_in(world.parent).get(ASK).data["students"][0]["now"]
    assert now["guardian_phone"] == "9876500000"
    assert ask(world.parent, "student_details", student=world.asha.pk, changes={"guardian_phone": "9876500000"}).status_code == 400  # nothing new
    assert ask(world.parent, "student_details", student=world.asha.pk, changes={"pincode": "12"}).status_code == 400
    assert ask(world.parent, "student_details", student=world.asha.pk, changes={"address_line": "4 Hill Street", "pincode": "500001", "guardian_phone": "9876511111"}).status_code == 201
    assert titles(blind) == [] and press(office, "Approve").status_code == 200
    world.asha.refresh_from_db()
    assert (world.asha.address_line, world.asha.pincode, world.asha.guardian.phone) == ("4 Hill Street", "500001", "9876511111")


def test_a_document_joins_the_childs_file_only_when_it_is_approved(world):
    office = clerk(world, "office", "student_info.add_student.edit", "student_info.private_details.view")
    send = lambda name, data: signed_in(world.parent).post(ASK, {  # noqa: E731
        "kind": "student_document", "student": world.asha.pk, "changes": '{"document_type": "birth_certificate"}', "file": SimpleUploadedFile(name, data, content_type="application/pdf")}, format="multipart")
    assert send("x.exe", b"MZ").status_code == 400
    done = send("birth.pdf", PDF)
    assert done.status_code == 201, done.data
    assert not StudentDocument.objects.exists()
    url = signed_in(office).get(INBOX).data["results"][0]["file_url"]
    opens = lambda who: APIClient().get(url[url.index("/media/"):], HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(who)}").status_code  # noqa: E731
    assert (opens(office), opens(world.parent)) == (200, 200)
    stranger = world.person("stranger")
    UserRole.objects.create(user=stranger, role=Role.objects.get(school=world.school, portal_type="parent"))
    assert opens(stranger) in (403, 404) and opens(world.teacher) in (403, 404)
    assert press(office, "Approve").status_code == 200
    paper = StudentDocument.objects.get(student=world.asha)
    assert (paper.document_type, paper.is_verified, paper.original_name) == ("birth_certificate", True, "birth.pdf")
    assert b"".join(paper.file.open("rb").chunks()) == PDF


def test_a_certificate_and_a_question_are_answered_in_words(world):
    office = clerk(world, "office", "admin_section.certificate.edit")
    assert ask(world.parent, "certificate", student=world.asha.pk, subject="Bonafide certificate").status_code == 201
    assert press(office, "Done", "Ready at the front desk.").status_code == 200
    assert ask(world.parent, "student_other", student=world.asha.pk, subject="Early pick-up").status_code == 201
    assert press(world.teacher, "Done").status_code == 400  # an answer is needed
    assert press(world.teacher, "Done", "Fine, please sign at the gate.").status_code == 200


def test_a_request_can_be_taken_back_while_it_waits(world):
    ask(world.parent, "certificate", student=world.asha.pk, subject="Fee certificate")
    row = Request.objects.get()
    assert signed_in(world.teacher).delete(f"{ASK}{row.pk}/").status_code == 404
    assert signed_in(world.parent).delete(f"{ASK}{row.pk}/").status_code == 204
    assert titles(world.admin) == [] and titles(world.parent, "sent") == []
    assert signed_in(world.admin).post(f"{ASK}{row.pk}/decide/", {"action": "approve"}, format="json").status_code == 400


def test_people_ask_only_for_their_own(world):
    for child in (world.ravi, world.ben):  # another family's
        assert ask(world.parent, "certificate", student=child.pk, subject="Fee certificate").status_code == 400
    assert ask(world.parent, "staff_details", changes={"phone": "9876522222"}).status_code == 403
    assert ask(world.teacher, "certificate", student=world.asha.pk, subject="Fee certificate").status_code == 403
    assert ask(world.teacher, "student_attendance", student=world.ben.pk, for_date=str(world.day), changes={"attendance": "P"}).status_code == 400  # not their class
    assert ask(world.teacher, "student_attendance", student=world.asha.pk, for_date=str(world.day), changes={"attendance": "P"}).status_code == 201


def test_another_school_sees_and_decides_nothing(world):
    other = School.objects.create(name="Other")
    head = get_user_model().objects.create_user(username="other-head", password="TestPass@123", school=other, is_school_admin=True)
    ask(world.parent, "certificate", student=world.asha.pk, subject="Fee certificate")
    row = Request.objects.get()
    assert titles(head) == [] and titles(head, part="others") == []
    assert signed_in(head).post(f"{ASK}{row.pk}/decide/", {"action": "approve"}, format="json").status_code == 404
    signed_in(world.parent).post(CONCERNS, {"student": world.asha.pk, "description": "The bus was late on three days."}, format="json")
    assert signed_in(head).post(f"{CONCERNS}{ComplaintEntry.objects.get().pk}/", {"action": "answer", "note": "x"}, format="json").status_code == 404


# ── concerns ─────────────────────────────────────────────────────────────────

def test_a_concern_goes_up_from_the_class_teacher_and_the_answer_comes_back(world):
    sent = signed_in(world.parent).post(CONCERNS, {"student": world.asha.pk, "description": "The bus was late on three days.", "to": "class_teacher"}, format="json")
    assert sent.status_code == 201, sent.data
    assert titles(world.teacher) == ["Concern about Asha Rao"] and titles(world.parent, "sent") == ["Concern about Asha Rao"]
    assert press(world.teacher, "Pass on", "About the bus.", pick=world.admin.pk).status_code == 200
    assert titles(world.teacher) == [] and "Concern about Asha Rao" in titles(world.admin)
    assert press(world.admin, "Send answer", "The driver has been changed.").status_code == 200
    assert signed_in(world.parent).get(INBOX, {"box": "sent"}).data["results"][0]["answer"] == "The driver has been changed."
    assert CommunicationNotification.objects.filter(recipient=world.parent, link_url="/parent/inbox?box=sent").exists()


def test_a_concern_can_skip_the_class_teacher(world):
    signed_in(world.parent).post(CONCERNS, {"student": world.asha.pk, "description": "I would like to speak to the principal.", "to": "principal"}, format="json")
    assert titles(world.teacher) == [] and titles(world.admin) == ["Concern about Asha Rao"]


# ── what other modules keep ──────────────────────────────────────────────────

def test_staff_papers_and_leave_are_settled_from_the_inbox(world):
    paper = StaffDocumentRequest.objects.create(
        school=world.school, staff=world.staff, document_type="certification", title="B.Ed", file=SimpleUploadedFile("bed.pdf", PDF))
    kind = LeaveType.objects.create(school=world.school, name="Casual", days_allowed=10) if "days_allowed" in {f.name for f in LeaveType._meta.fields} else LeaveType.objects.create(school=world.school, name="Casual")
    leave = LeaveRequest.objects.create(school=world.school, staff=world.staff, leave_type=kind, from_date=timezone.localdate() + timedelta(days=5), to_date=timezone.localdate() + timedelta(days=5), reason="Family")
    assert "B.Ed" in titles(world.admin) and "B.Ed" in titles(world.teacher, "sent")
    assert press(world.admin, "Approve").status_code == 200
    paper.refresh_from_db()
    assert paper.status == "approved" and "B.Ed" not in titles(world.admin)
    assert leave.status == "pending" and any("Casual" in one for one in titles(world.teacher, "sent"))


def test_the_badge_counts_what_the_list_shows(world):
    ask(world.parent, "certificate", student=world.asha.pk, subject="Fee certificate")
    assert signed_in(world.admin).get(f"{INBOX}count/").data["waiting"] == len(signed_in(world.admin).get(INBOX).data["results"]) == 1


def test_a_login_without_a_school_has_no_inbox(world):
    lone = get_user_model().objects.create_user(username="platform", password="TestPass@123", is_superuser=True)
    assert signed_in(lone).get(INBOX).status_code == 403
