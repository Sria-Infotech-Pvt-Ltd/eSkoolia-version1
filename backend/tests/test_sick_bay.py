"""Sick bay visits: who may see them, the steps, telling the parent, and staff on leave today."""
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.communication.models import CommunicationNotification
from apps.core.models import Class, Section
from apps.hr.models import LeaveRequest, LeaveType, Staff
from apps.students.models import Guardian, SickBayVisit, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
URL = "/api/v1/students/sick-bay/"


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


class Place:
    def __init__(self, code):
        User = get_user_model()
        self.school = School.objects.create(name=code, code=code, subdomain=code.lower())
        self.admin = User.objects.create_user(f"adm{code}", password="x12345678", school=self.school, is_school_admin=True)
        self.api = client(self.admin)
        self.parent = User.objects.create_user(f"par{code}", password="x12345678", school=self.school)
        guardian = Guardian.objects.create(school=self.school, full_name="Ravi", relation="Father", phone="6412000001", user=self.parent)
        room = Class.objects.create(school=self.school, name="Grade 1")
        self.kid = Student.objects.create(school=self.school, admission_no=f"{code}1", first_name="Asha", last_name="Rao", status="active",
                                          guardian=guardian, current_class=room, current_section=Section.objects.create(school_class=room, name="A"))

    def person(self, name, *codes):
        user = get_user_model().objects.create_user(name, password="x12345678", school=self.school)
        role = Role.objects.create(school=self.school, name=name, portal_type="admin")
        for code in codes:
            RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": "x"})[0])
        UserRole.objects.create(user=user, role=role)
        return client(user)


@pytest.fixture
def one():
    return Place("ONE")


def add(place, **more):
    return place.api.post(URL, {"student": place.kid.pk, "complaint": "Fever", **more}, format="json")


def move(place, pk, **data):
    return place.api.patch(f"{URL}{pk}/", data, format="json")


def test_visit_from_arrival_to_home(one, django_capture_on_commit_callbacks):
    made = add(one)
    assert made.status_code == 201, made.data
    assert (made.data["student_name"], made.data["class_name"], made.data["parent_phone"]) == ("Asha Rao", "Grade 1 A", "6412000001")
    assert add(one).status_code == 400  # already there

    with django_capture_on_commit_callbacks(execute=True):
        told = move(one, made.data["id"], status="contacted", care_given="Rest and water")
    assert told.data["parent_messaged"] is True and told.data["parent_told_at"]
    note = CommunicationNotification.objects.get(recipient=one.parent)
    assert "Fever" in note.body and "Rest and water" in note.body

    assert move(one, made.data["id"], status="in_care").status_code == 400  # never backwards
    assert one.api.delete(f"{URL}{made.data['id']}/").status_code == 400  # the parent was told: keep the record
    assert move(one, made.data["id"], status="sent_home").data["closed_at"]
    assert move(one, made.data["id"], complaint="Other").status_code == 400
    lists = one.api.get(URL).data
    assert lists["results"] == [] and [v["status"] for v in lists["finished_today"]] == ["sent_home"]
    assert CommunicationNotification.objects.filter(recipient=one.parent).count() == 1
    assert add(one).status_code == 201  # may come again
    assert len(one.api.get(URL, {"student": one.kid.pk}).data["results"]) == 2


def test_parent_without_login_is_to_be_phoned(one):
    Guardian.objects.filter(pk=one.kid.guardian_id).update(user=None)
    assert move(one, add(one).data["id"], status="contacted").data["parent_messaged"] is False


def test_entry_made_by_mistake_can_be_removed(one):
    assert one.api.delete(f"{URL}{add(one).data['id']}/").status_code == 204
    assert not SickBayVisit.objects.exists()


def test_other_school_sees_and_changes_nothing(one):
    two = Place("TWO")
    pk = add(one).data["id"]
    assert two.api.get(URL).data["results"] == []
    assert two.api.get(URL, {"student": one.kid.pk}).data["results"] == []
    assert move(two, pk, status="recovered").status_code == 404
    assert two.api.delete(f"{URL}{pk}/").status_code == 404
    assert two.api.post(URL, {"student": one.kid.pk, "complaint": "x"}, format="json").status_code == 400
    assert [s["id"] for s in two.api.get(f"{URL}students/", {"q": "asha rao"}).data["results"]] == [two.kid.pk]


def test_each_right_is_needed(one):
    pk = add(one).data["id"]
    outsider = one.person("clerk", "student_info.student_list.view")
    assert outsider.get(URL).status_code == 403 and outsider.get(f"{URL}students/", {"q": "as"}).status_code == 403
    viewer = one.person("viewer", "student_info.sick_bay.view")
    assert viewer.get(URL).status_code == 200
    assert viewer.patch(f"{URL}{pk}/", {"status": "recovered"}, format="json").status_code == 403
    assert client(one.parent).get(URL).status_code == 403


def test_staff_on_leave_today(one):
    today = timezone.localdate()
    kind = LeaveType.objects.create(school=one.school, name="Casual", max_days_per_year=12)
    for n, (state, first, last) in enumerate([("approved", 0, 1), ("pending", 0, 0), ("approved", 2, 3)]):
        person = Staff.objects.create(school=one.school, staff_no=f"S{n}", first_name=f"T{n}", last_name="X", join_date=today)
        LeaveRequest.objects.create(school=one.school, staff=person, leave_type=kind, status=state, substitute_staff_name="Mira",
                                    from_date=today + timedelta(days=first), to_date=today + timedelta(days=last))
    rows = one.api.get("/api/v1/hr/on-leave-today/").data["results"]
    assert [(r["name"], r["substitute"]) for r in rows] == [("T0 X", "Mira")]
    assert Place("TWO").api.get("/api/v1/hr/on-leave-today/").data["results"] == []
    assert one.person("clerk", "fees.fees_group.view").get("/api/v1/hr/on-leave-today/").status_code == 403
