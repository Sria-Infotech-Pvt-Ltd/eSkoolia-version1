"""Addresses, identity numbers, bank details and papers: seen only with the permission, never lost by those without it."""
import pytest
from django.contrib.auth import get_user_model
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.academics.models import Homework
from apps.access_control.private_details import STAFF_PRIVATE, STUDENT_PRIVATE
from apps.chat.models import Conversation
from apps.core.models import AcademicYear, Class, Section, Subject
from apps.hr.models import Department, Designation, Staff
from apps.students.models import Guardian, Student, StudentDocument
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
STUDENTS, STAFF = "/api/v1/students/students/", "/api/v1/hr/staff/"


class Place:
    def __init__(self, key):
        self.school = School.objects.create(name=key, code=key, subdomain=key.lower())
        year = AcademicYear.objects.create(school=self.school, name="2026-27", start_date="2026-06-01", end_date="2027-05-31", is_current=True)
        self.grade = Class.objects.create(school=self.school, name="Grade 4", numeric_order=4)
        self.section, self.other = (Section.objects.create(school_class=self.grade, name=n) for n in "AB")
        self.subject = Subject.objects.create(school=self.school, name="Maths", code="M")
        self.father = get_user_model().objects.create_user(f"father{key}", password="x12345678", school=self.school)
        UserRole.objects.create(user=self.father, role=Role.objects.create(school=self.school, name="Parent", portal_type="parent"))
        guardian = Guardian.objects.create(school=self.school, full_name="Ravi Rao", relation="Father", phone="9000000001", address="12 Lake Road", user=self.father)
        self.student = Student.objects.create(
            school=self.school, academic_year=year, first_name="Asha", last_name="Rao", admission_no="S-1", gender="female",
            date_of_birth="2016-01-01", current_class=self.grade, current_section=self.section, guardian=guardian, status="active",
            address_line="12 Lake Road", city="Hyderabad", phone="9000000009", aadhaar_no="234567890123", pen="12345678901",
        )
        department = Department.objects.create(school=self.school, name="Teaching")
        self.staff = Staff.objects.create(
            role=Role.objects.create(school=self.school, name="Teacher", portal_type="teacher"), department=department,
            designation=Designation.objects.create(school=self.school, department=department, name="Teacher"),
            email="mina@example.com", contract_type="permanent", gender="female", date_of_birth="1990-01-01",
            school=self.school, staff_no="T-1", first_name="Mina", last_name="Das", join_date="2020-01-01", status="active", phone="9876500000",
            current_address="4 Hill Street", permanent_address="4 Hill Street", bank_account_no="112233445566", bank_name="State Bank", bank_account_name="Mina Das", custom_field={"pan": "ABCDE1234F", "nin": "234567890123", "blood_note": "ok"},
        )

    def person(self, name, *codes, portal="admin"):
        user = get_user_model().objects.create_user(name, password="x12345678", school=self.school)
        role = Role.objects.create(school=self.school, name=name, portal_type=portal)
        for code in codes:
            RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": "x"})[0])
        UserRole.objects.create(user=user, role=role)
        return user


def api(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


def opens(user, path):
    return APIClient().get(f"/media/{path}", HTTP_AUTHORIZATION=f"Bearer {AccessToken.for_user(user)}")


@pytest.fixture
def one(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    return Place("ONE")


def test_a_student_opens_without_address_for_a_nurse_and_with_it_for_the_office(one):
    nurse = one.person("nurse", "student_info.student_list.view")
    office = one.person("office", "student_info.student_list.view", STUDENT_PRIVATE)
    seen = api(nurse).get(f"{STUDENTS}{one.student.pk}/").data
    assert seen["first_name"] == "Asha" and seen["guardians"][0]["phone"] == "9000000001" and seen["private_hidden"] is True
    assert not seen["address_line"] and not seen["aadhaar_no"] and not seen["pen"]
    full = api(office).get(f"{STUDENTS}{one.student.pk}/").data
    assert full["address_line"] == "12 Lake Road" and full["aadhaar_no"] == "234567890123" and "private_hidden" not in full


def test_saving_without_seeing_the_private_details_does_not_wipe_them(one):
    clerk = one.person("clerk", "student_info.student_list.view", "student_info.add_student.view", "student_info.add_student.edit")
    shown = api(clerk).get(f"{STUDENTS}{one.student.pk}/").data
    body = {"first_name": "Aasha", "address_line": shown["address_line"], "aadhaar_no": "", "pen": shown["pen"]}
    answer = api(clerk).patch(f"{STUDENTS}{one.student.pk}/", body, format="json")
    assert answer.status_code == 200, answer.data
    one.student.refresh_from_db()
    assert (one.student.first_name, one.student.address_line, one.student.aadhaar_no, one.student.pen) == ("Aasha", "12 Lake Road", "234567890123", "12345678901")


def test_staff_addresses_bank_and_identity_numbers(one):
    viewer = one.person("viewer", "human_resource.staff.view", "human_resource.staff.edit")
    hr = one.person("hr", "human_resource.staff.view", STAFF_PRIVATE)
    for address in (STAFF, f"{STAFF}{one.staff.pk}/"):
        assert "112233445566" not in str(api(viewer).get(address).data) and "ABCDE1234F" not in str(api(viewer).get(address).data)
        assert "4 Hill Street" not in str(api(viewer).get(address).data)
        assert "112233445566" in str(api(hr).get(address).data) and "ABCDE1234F" in str(api(hr).get(address).data)
    answer = api(viewer).patch(f"{STAFF}{one.staff.pk}/", {"first_name": "Meena", "bank_account_no": "", "pan": "", "current_address": ""}, format="json")
    one.staff.refresh_from_db()
    assert answer.status_code == 200, answer.data
    assert one.staff.first_name == "Meena" and one.staff.bank_account_no == "112233445566" and one.staff.current_address == "4 Hill Street"
    assert one.staff.custom_field["pan"] == "ABCDE1234F" and one.staff.custom_field["nin"] == "234567890123"


def test_a_childs_papers_open_for_the_parent_and_the_office_only(one):
    paper = StudentDocument.objects.create(
        school=one.school, student=one.student, document_type="birth_certificate", title="Birth",
        file=SimpleUploadedFile("birth.pdf", b"%PDF-1.4"),
    )
    name = paper.file.name
    office, nurse = one.person("office", STUDENT_PRIVATE), one.person("nurse", "student_info.student_list.view")
    stranger = one.person("stranger", portal="parent")
    assert opens(office, name).status_code == 200 and opens(one.father, name).status_code == 200
    for who in (nurse, stranger, Place("TWO").father):
        assert opens(who, name).status_code == 404
    assert APIClient().get(f"/media/{name}").status_code == 403
    for trick in (f"school_logos/../{name}", f"x/../{name}", name.replace("/", "\\")):
        assert opens(nurse, trick).status_code == 404
    row = api(nurse).get(f"/api/v1/students/documents/?student={one.student.pk}").data["results"][0]
    assert row["title"] == "Birth" and not row["file_url"] and not row["file"]


def test_chat_and_homework_files_reach_the_right_people_and_never_run_as_a_page(one):
    asha, ravi, third = (one.person(n, portal="teacher") for n in ("t1", "t2", "t3"))
    chat = default_storage.save("chat_files/note.html", SimpleUploadedFile("note.html", b"<script>1</script>"))
    Conversation.objects.create(from_user=asha, to_user=ravi, file_name=chat)
    assert opens(asha, chat).status_code == 200 and opens(third, chat).status_code == 404
    answer = opens(ravi, chat)
    assert answer["Content-Disposition"].startswith("attachment") and answer["X-Content-Type-Options"] == "nosniff"

    sheet = default_storage.save("academics/homework/sums.pdf", SimpleUploadedFile("sums.pdf", b"%PDF-1.4"))
    homework = Homework.objects.create(
        school=one.school, class_id_ref=one.grade, section_id_ref=one.section, subject_id_ref=one.subject,
        homework_date="2026-07-01", submission_date="2026-07-02", description="Sums", file=sheet,
    )
    assert opens(one.father, sheet).status_code == 200 and opens(third, sheet).status_code == 200
    Homework.objects.filter(pk=homework.pk).update(section_id_ref=one.other)
    assert opens(one.father, sheet).status_code == 404


def test_a_place_nobody_described_is_refused(one):
    name = default_storage.save("somewhere/new.pdf", SimpleUploadedFile("new.pdf", b"%PDF-1.4"))
    admin = get_user_model().objects.create_user("head", password="x12345678", school=one.school, is_school_admin=True)
    assert opens(admin, name).status_code == 404
