"""The "Assigned To" box of the complaint form: names to choose from, saved with the complaint."""
import pytest
from rest_framework.test import APIClient

from apps.admissions.models import ComplaintSource, ComplaintType
from apps.hr.models import Staff
from apps.tenancy.models import School
from apps.users.models import User

pytestmark = pytest.mark.django_db
URL = "/api/v1/admissions/complaints/"


def make_staff(school, name):
    user = User.objects.create_user(username=name.lower(), password="x12345678", school=school, first_name=name)
    Staff.objects.create(school=school, user=user, staff_no=f"S-{name}", first_name=name, last_name="Rao", join_date="2025-06-01")
    return user


@pytest.fixture
def office():
    school = School.objects.create(name="One", code="ONE")
    other = School.objects.create(name="Two", code="TWO")
    admin = User.objects.create_user(username="boss", password="x12345678", school=school, is_superuser=True)
    client = APIClient()
    client.force_authenticate(admin)
    body = {
        "complaint_by": "Parent of Rahul",
        "complaint_type": ComplaintType.objects.create(school=school, name="Transport").id,
        "complaint_source": ComplaintSource.objects.create(school=school, name="Phone").id,
        "date": "2026-12-01",
    }
    return client, make_staff(school, "Asha"), make_staff(other, "Ravi"), body


def test_only_the_schools_working_staff_are_offered(office):
    client, asha, _ravi, _body = office
    User.objects.create_user(username="parent", password="x12345678", school=asha.school)
    assert client.get(URL + "assignees/").json() == [{"id": asha.id, "name": asha.get_full_name() or asha.username}]


def test_the_assignee_is_saved_changed_and_cleared(office):
    client, asha, ravi, body = office
    made = client.post(URL, {**body, "assigned_to": asha.id}, format="json")
    assert made.status_code == 201, made.content
    row = made.json()["data"]
    assert row["assigned_to"] == asha.id and row["assigned_to_name"]

    assert client.patch(f"{URL}{row['id']}/", {"assigned_to": ravi.id}, format="json").status_code == 400

    asha.is_active = False
    asha.save()
    assert client.patch(f"{URL}{row['id']}/", {"assigned_to": asha.id, "action_taken": "Called the driver"}, format="json").status_code == 200

    cleared = client.patch(f"{URL}{row['id']}/", {"assigned_to": ""}, format="multipart")
    assert cleared.status_code == 200 and cleared.json()["data"]["assigned_to"] is None
