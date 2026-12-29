"""Enrolling a child gives the parent one working login that shows all their children."""
from datetime import date

import pytest
from django.contrib.auth import get_user_model
from django.core import mail
from django.core.management import call_command
from rest_framework.test import APIClient

from apps.access_control.models import Role, UserRole
from apps.academics.models import ClassSubjectEntry
from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Guardian, Student, StudentGuardian
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
User = get_user_model()
LOGIN = "/api/v1/access-control/login-permission/"
URL = "/api/v1/students/students/"
RAVI = {"full_name": "Ravi Test", "relation": "Father", "phone": "9848011111", "email": "ravi@family.test"}


@pytest.fixture(autouse=True)
def send_at_once(monkeypatch):
    """Mail normally leaves after the save is committed, which never happens inside a test."""
    monkeypatch.setattr("apps.communication.school_mail.transaction.on_commit", lambda func: func())
    monkeypatch.setattr("apps.communication.school_mail.run_in_background", lambda task, *args: task(*args))


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


class Place:
    def __init__(self, code):
        today = date.today()
        self.school = School.objects.create(name=code, code=code, subdomain=code.lower())
        self.admin = User.objects.create_user(f"boss{code}", password="x12345678", school=self.school, is_school_admin=True)
        self.year = AcademicYear.objects.create(school=self.school, name=f"{today.year}-{today.year + 1}", start_date=today.replace(month=1, day=1),
                                                end_date=today.replace(month=12, day=31), is_current=True)
        self.count = 0

    def body(self, name, grade, guardian, **more):
        self.count += 1
        klass, _ = Class.objects.get_or_create(school=self.school, name=f"Grade {grade}", defaults={"numeric_order": grade})
        section, _ = Section.objects.get_or_create(school_class=klass, name="A")
        return {"admission_no": f"A{self.count}", "first_name": name, "last_name": "Test", "gender": "female", "phone": "9848022222",
                "status": "active", "date_of_birth": f"{date.today().year - 5 - grade}-01-10", "current_class": klass.pk,
                "current_section": section.pk, "academic_year": self.year.pk, "admission_type": "new",
                "guardians": [{"new": guardian, "is_primary": True}], **more}

    def share(self, student):
        return client(self.admin).post(f"{URL}{student.pk}/share-parent-dashboard/")

    def enrol(self, *args, **more):
        return client(self.admin).post(URL, self.body(*args, **more), format="json")


@pytest.fixture
def school():
    return Place("ONE")


@pytest.mark.parametrize("existing", ["none", "office"])
def test_only_the_parent_gets_a_login_and_it_opens_the_parent_portal(school, existing):
    if existing == "office":  # made by the old set-up, which opened the office portal
        Role.objects.create(school=school.school, name="Parent")
    answer = school.enrol("Asha", 5, RAVI, email="asha@family.test")
    assert answer.status_code == 201, answer.data
    student = Student.objects.get(first_name="Asha")
    parent = student.guardian.user
    assert student.user is None and "student" not in answer.data["credentials"]
    assert answer.data["credentials"]["parent"]["username"] == parent.username == "9848011111"
    assert parent.resolve_portal_type() == "parent" and parent.must_change_password
    assert answer.data["credentials"]["parent"]["password"] != parent.username
    assert parent.check_password(answer.data["credentials"]["parent"]["password"])
    assert answer.data["credentials"]["share"] == {
        "parent_name": "Ravi Test", "username": parent.username, "email": "ravi@family.test", "problem": ""}
    assert not mail.outbox  # nothing is sent until staff say yes
    assert school.share(student).status_code == 200
    assert [m.to for m in mail.outbox] == [["ravi@family.test"]]
    assert "Asha Test, Grade 5 A" in mail.outbox[0].body and parent.username in mail.outbox[0].body
    assert answer.data["credentials"]["parent"]["password"] not in mail.outbox[0].body
    assert client(parent).get("/api/v1/parent/me/").status_code == 200
    assert client(parent).get(URL).status_code == 403


def test_brothers_and_sisters_in_other_classes_share_one_login(school):
    school.enrol("Asha", 5, RAVI)
    answer = school.enrol("Vikram", 2, {**RAVI, "full_name": "Mr. Ravi T", "phone": "+91 98480 11111", "occupation": "Farmer"})
    assert answer.status_code == 201, answer.data
    guardian = Guardian.objects.get()  # not entered twice
    assert guardian.occupation == "Farmer" and guardian.full_name == "Ravi Test"
    assert "parent" not in answer.data["credentials"]
    children = client(guardian.user).get("/api/v1/parent/children/").data
    children = children.get("children", children) if isinstance(children, dict) else children
    assert sorted(c["first_name"] if "first_name" in c else c["name"].split()[0] for c in children) == ["Asha", "Vikram"]
    assert answer.data["credentials"]["share"]["username"] == guardian.user.username and not mail.outbox
    school.share(Student.objects.get(first_name="Vikram"))
    assert "Asha Test, Grade 5" in mail.outbox[0].body and "Vikram Test, Grade 2" in mail.outbox[0].body


def test_a_shared_phone_is_not_silently_joined_to_another_person(school):
    school.enrol("Asha", 5, RAVI)
    answer = school.enrol("Vikram", 2, {**RAVI, "full_name": "Lakshmi Test", "relation": "Mother", "email": ""})
    assert answer.status_code == 400 and "Ravi Test" in str(answer.data)
    assert Student.objects.count() == Guardian.objects.count() == 1


def test_another_school_keeps_its_own_parent(school):
    school.enrol("Asha", 5, RAVI)
    other = Place("TWO")
    assert other.enrol("Noor", 3, {**RAVI, "email": ""}).status_code == 201
    noor = Student.objects.get(first_name="Noor")
    assert noor.guardian.school_id == other.school.pk and noor.guardian.user.school_id == other.school.pk
    assert noor.guardian.user != Student.objects.get(first_name="Asha").guardian.user


def test_a_draft_gets_its_login_when_the_enrolment_is_finished(school):
    body = school.body("Asha", 5, RAVI)
    draft = client(school.admin).post(URL, {**{k: v for k, v in body.items() if k != "guardians"}, "is_draft": True}, format="json")
    assert draft.status_code == 201, draft.data
    student = Student.objects.get()
    assert student.guardian is None and not mail.outbox
    done = client(school.admin).put(f"{URL}{student.pk}/", {**body, "is_draft": False}, format="json")
    assert done.status_code == 200, done.data
    student.refresh_from_db()
    assert done.data["credentials"]["parent"]["username"] == student.guardian.user.username
    assert done.data["credentials"]["share"] and not mail.outbox
    again = client(school.admin).put(f"{URL}{student.pk}/", {k: v for k, v in body.items() if k != "guardians"}, format="json")
    assert again.status_code == 200 and again.data["credentials"] == {}  # an ordinary edit asks nothing


def test_share_again_from_login_permission(school):
    answer = school.enrol("Asha", 5, {**RAVI, "email": ""})
    assert "no email" in answer.data["credentials"]["share"]["problem"]
    student = Student.objects.get()
    assert school.share(student).status_code == 400
    guardian = Guardian.objects.get()
    changed = client(school.admin).patch(f"/api/v1/students/guardians/{guardian.pk}/", {"email": "ravi@family.test"}, format="json")
    assert changed.status_code == 200 and not mail.outbox
    boss, body = client(school.admin), {"id": str(guardian.user_id)}
    for n in (1, 2):  # as often as the school wants
        assert boss.post(f"{LOGIN}share/", body, format="json").status_code == 200
        assert len(mail.outbox) == n
    User.objects.filter(pk=guardian.user_id).update(access_status=False)
    assert "switched off" in boss.post(f"{LOGIN}share/", body, format="json").data["detail"]
    assert boss.post(f"{LOGIN}share/", {"id": str(school.admin.pk)}, format="json").status_code == 400
    other = Place("TWO")
    assert client(other.admin).post(f"{LOGIN}share/", body, format="json").status_code == 404
    assert client(other.admin).post(f"{URL}{student.pk}/share-parent-dashboard/").status_code == 404
    User.objects.filter(pk=guardian.user_id).update(access_status=True)
    assert client(User.objects.get(pk=guardian.user_id)).post(f"{LOGIN}share/", body, format="json").status_code == 403
    assert len(mail.outbox) == 2


def test_opening_login_permission_never_creates_student_logins(school):
    school.enrol("Asha", 5, RAVI)
    other = Place("TWO")
    User.objects.create_user("A1", password="x12345678", school=other.school)  # same admission number elsewhere
    Role.objects.create(school=school.school, name="Student", portal_type="student")
    before = User.objects.count()
    body = client(school.admin).get(f"{LOGIN}users/?role=student").data
    assert body["results"] == [] and User.objects.count() == before
    klass = Class.objects.get(school=school.school)
    old = client(school.admin).get(f"/api/v1/access-control/login-access-control/users/?role={Role.objects.get(name='Student').pk}&class={klass.pk}")
    assert old.status_code == 200 and old.data["users"][0]["user_id"] is None and User.objects.count() == before


def test_chosen_subjects_show_in_the_parent_dashboard(school):
    school.enrol("Asha", 5, RAVI)
    student = Student.objects.get()
    ClassSubjectEntry.objects.create(school=school.school, school_class=student.current_class, name="Maths", subject_type="core")
    chosen = [{"category": "second_language", "subject_name": "Hindi"}, {"category": "sport", "subject_name": "Chess"}]
    saved = client(school.admin).post("/api/v1/students/subject-assignments/upsert-optional/", {"student_id": student.pk, "assignments": chosen}, format="json")
    assert saved.status_code == 200, saved.data
    parent = client(student.guardian.user)
    seen = parent.get(f"/api/v1/parent/children/{student.pk}/").data["subjects"]
    assert [(s["name"], s["category"], s["chosen"]) for s in seen] == [
        ("Maths", "Compulsory", False), ("Hindi", "Second Language", True), ("Chess", "Sports", True)]
    Student.objects.update(current_section=None)
    refused = client(school.admin).post("/api/v1/students/subject-assignments/upsert-optional/", {"student_id": student.pk, "assignments": []}, format="json")
    assert refused.status_code == 400  # it used to say "saved" and drop everything


def test_double_parents_are_joined_only_when_asked(school):
    first = Guardian.objects.create(school=school.school, full_name="Ravi Test", relation="Father", phone="+919848011111")
    user = User.objects.create_user("9848011111", password="x12345678", school=school.school)
    second = Guardian.objects.create(school=school.school, full_name="Ravi T", relation="Father", phone="9848011111", user=user)
    Guardian.objects.create(school=school.school, full_name="Lakshmi Test", relation="Mother", phone="9848011111")
    for n, guardian in enumerate((first, second)):
        kid = Student.objects.create(school=school.school, admission_no=f"K{n}", first_name="Kid", gender="male", guardian=guardian)
        StudentGuardian.objects.create(student=kid, guardian=guardian, is_primary=True)
    call_command("merge_parents", school_code="ONE")
    assert Guardian.objects.count() == 3
    for _ in range(2):
        call_command("merge_parents", "--fix", school_code="ONE")
        assert Guardian.objects.count() == 2
        assert set(Student.objects.values_list("guardian", flat=True)) == {second.pk}
        assert StudentGuardian.objects.filter(guardian=second, is_primary=True).count() == 2


def test_older_parent_logins_without_a_role_are_repaired_once(school):
    other = Place("TWO")
    users = {}
    for place in (school, other):
        user = users[place] = User.objects.create_user(f"dad{place.school.pk}", password="x12345678", school=place.school)
        Guardian.objects.create(school=place.school, full_name="Dad", relation="Father", phone="9848011111", user=user)
    call_command("seed_default_roles", school_code="ONE")
    call_command("seed_default_roles", school_code="ONE")
    assert users[school].resolve_portal_type() == "parent" and UserRole.objects.filter(user=users[school]).count() == 1
    assert not UserRole.objects.filter(user=users[other]).exists()
