"""Teachers ask for their own leave, suggest a substitute, and the school's rule for teachers decides who approves."""
import datetime

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.access_control.models import Role, UserRole
from apps.communication.models import CommunicationNotification
from apps.hr.models import ApprovalChainPolicy, Department, Designation, LeaveRequest, LeaveType, Staff
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db

URL = "/api/v1/hr/leave-requests/"
RULES = "/api/v1/hr/approval-chain-policies/"


def signed_in(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def person(school, name, role=None, **extra):
    user = get_user_model().objects.create_user(username=f"{name}_{school.id}", password="TestPass@123", school=school, first_name=name)
    if role:
        UserRole.objects.create(user=user, role=role)
    return Staff.objects.create(
        school=school, user=user, staff_no=f"S-{name}", first_name=name, last_name="Rao", role=role,
        join_date="2020-01-01", status="active", **extra,
    )


@pytest.fixture
def roles(school):
    return {
        "teacher": Role.objects.create(school=school, name="Teacher", portal_type="teacher"),
        "head": Role.objects.create(school=school, name="Academic Head"),
        "principal": Role.objects.create(school=school, name="Principal"),
    }


@pytest.fixture
def people(school, roles):
    manager = person(school, "Manager")
    return {
        "manager": manager,
        "head": person(school, "Head", roles["head"]),
        "principal": person(school, "Principal", roles["principal"]),
        "asha": person(school, "Asha", roles["teacher"], reporting_manager=manager),
        "bala": person(school, "Bala", roles["teacher"]),
    }


@pytest.fixture
def casual(school):
    return LeaveType.objects.create(school=school, name="Casual Leave", max_days_per_year=12)


@pytest.fixture
def rule(school, roles):
    return ApprovalChainPolicy.objects.create(
        school=school, for_teachers=True, l1_approver_role=roles["head"], l2_approver_role=roles["principal"], l2_trigger_days=2,
    )


def monday(weeks=2):
    today = timezone.localdate()
    return today + datetime.timedelta(days=7 * weeks - today.weekday())


def ask(person_, leave_type, days=1, **extra):
    start = monday()
    return signed_in(person_.user).post(URL, {
        "leave_type": leave_type.id, "from_date": start, "to_date": start + datetime.timedelta(days=days - 1),
        "reason": "Family function", **extra,
    }, format="json")


def test_teacher_needs_no_hr_permission_for_their_own_leave(people, casual):
    client = signed_in(people["asha"].user)
    balance = client.get(f"{URL}my-balance/").data
    assert "Casual Leave" in [t["name"] for t in balance["leave_types"]]
    assert ask(people["asha"], casual).status_code == 201
    assert [r["staff"] for r in client.get(f"{URL}my-leave/").data["results"]] == [people["asha"].id]
    # but nothing more than their own
    assert client.get(URL).status_code == 403
    assert client.get("/api/v1/hr/leave-types/").status_code == 403
    assert client.get(f"{URL}stats/").status_code == 403
    assert client.get("/api/v1/hr/staff/").status_code == 403


def test_teacher_cannot_ask_for_someone_else(people, casual):
    assert ask(people["asha"], casual, staff=people["bala"].id).status_code == 400
    assert not LeaveRequest.objects.exists()


def test_login_without_a_staff_record_cannot_ask(school, casual):
    user = get_user_model().objects.create_user(username="parent_x", password="TestPass@123", school=school)
    start = monday()
    response = signed_in(user).post(URL, {"leave_type": casual.id, "from_date": start, "to_date": start}, format="json")
    assert response.status_code == 400
    assert signed_in(user).get(f"{URL}substitutes/?from_date={start}").data["results"] == []


def test_without_a_rule_the_reporting_manager_decides(people, casual):
    leave = LeaveRequest.objects.get(pk=ask(people["asha"], casual).data["id"])
    assert leave.approval_steps.get().approver == people["manager"].user


def test_rule_for_teachers_comes_before_the_reporting_manager(people, casual, rule):
    leave = LeaveRequest.objects.get(pk=ask(people["asha"], casual).data["id"])
    assert leave.approval_steps.get().approver == people["head"].user


def test_short_leave_takes_one_level_and_long_leave_two(people, casual, rule):
    head, principal = signed_in(people["head"].user), signed_in(people["principal"].user)

    short = ask(people["bala"], casual).data["id"]
    assert head.post(f"{URL}{short}/approve/").data["status"] == "approved"

    long = ask(people["asha"], casual, days=3).data["id"]
    assert principal.post(f"{URL}{long}/approve/").status_code == 404  # not their turn yet
    assert head.post(f"{URL}{long}/approve/").data["status"] == "pending"
    assert [r["id"] for r in principal.get(f"{URL}to-approve/").data["results"]] == [long]
    assert head.get(f"{URL}to-approve/").data["results"] == []
    assert principal.post(f"{URL}{long}/approve/").data["status"] == "approved"


def test_nobody_else_can_decide(people, casual, rule):
    leave = ask(people["asha"], casual).data["id"]
    for who in ("asha", "bala", "principal", "manager"):
        for action in ("approve", "reject"):
            assert signed_in(people[who].user).post(f"{URL}{leave}/{action}/").status_code in (403, 404)
    assert LeaveRequest.objects.get(pk=leave).status == "pending"


def test_the_rule_is_only_for_teachers(school, people, casual, rule):
    clerk = person(school, "Clerk", reporting_manager=people["manager"])
    leave = LeaveRequest.objects.get(pk=ask(clerk, casual).data["id"])
    assert leave.approval_steps.get().approver == people["manager"].user


def test_a_rule_for_the_designation_beats_the_one_for_teachers(school, roles, people, casual, rule):
    department = Department.objects.create(school=school, name="Teaching")
    pgt = Designation.objects.create(school=school, name="PGT Teacher", department=department)
    ApprovalChainPolicy.objects.create(school=school, designation=pgt, l1_approver_role=roles["principal"])
    people["bala"].designation = pgt
    people["bala"].save()
    leave = LeaveRequest.objects.get(pk=ask(people["bala"], casual).data["id"])
    assert leave.approval_steps.get().approver == people["principal"].user


def test_check_says_who_will_decide(people, casual, rule):
    start = monday()
    body = {"leave_type": casual.id, "from_date": start, "to_date": start + datetime.timedelta(days=2)}
    result = signed_in(people["asha"].user).post(f"{URL}check/", body, format="json").data
    assert [(a["level"], a["role"]) for a in result["approvers"]] == [(1, "Academic Head"), (2, "Principal")]


def test_substitute_is_told_only_after_approval(people, casual, rule):
    leave = ask(people["asha"], casual, substitute_staff=people["bala"].id).data
    assert leave["substitute_staff_name"] == "Bala Rao"
    told = CommunicationNotification.objects.filter(recipient=people["bala"].user, title="You are the substitute")
    assert not told.exists()
    assert "Bala Rao" in CommunicationNotification.objects.get(recipient=people["head"].user).body
    signed_in(people["head"].user).post(f"{URL}{leave['id']}/approve/")
    assert told.count() == 1


def test_approver_can_change_the_substitute_but_the_teacher_cannot(school, roles, people, casual, rule):
    chitra = person(school, "Chitra", roles["teacher"])
    leave = ask(people["asha"], casual, substitute_staff=people["bala"].id).data["id"]
    change = {"substitute_staff": chitra.id}
    assert signed_in(people["asha"].user).post(f"{URL}{leave}/substitute/", change, format="json").status_code == 403
    assert signed_in(people["head"].user).post(f"{URL}{leave}/substitute/", change, format="json").data["substitute_staff"] == chitra.id


def test_substitute_must_be_free_and_from_this_school(people, casual):
    other = School.objects.create(name="Other School", subdomain="other-leave")
    stranger = person(other, "Stranger")
    assert ask(people["asha"], casual, substitute_staff=stranger.id).status_code == 400
    assert ask(people["asha"], casual, substitute_staff=people["asha"].id).status_code == 400
    LeaveRequest.objects.create(
        school=people["bala"].school, staff=people["bala"], leave_type=casual, from_date=monday(), to_date=monday(), status="approved",
    )
    assert ask(people["asha"], casual, substitute_staff=people["bala"].id).status_code == 400
    options = signed_in(people["asha"].user).get(f"{URL}substitutes/?from_date={monday()}").data["results"]
    assert [(o["name"], o["on_leave"]) for o in options] == [("Bala Rao", True)]


def test_one_rule_for_teachers_per_school(admin_client, roles):
    body = {"for_teachers": True, "l1_approver_role": roles["head"].id, "l2_approver_role": roles["principal"].id, "l2_trigger_days": 3}
    first = admin_client.post(RULES, body, format="json")
    assert first.status_code == 201, first.data
    assert first.data["designation_name"] == "All Teachers"
    assert admin_client.post(RULES, body, format="json").status_code == 400
    same = admin_client.patch(f"{RULES}{first.data['id']}/", {"l2_approver_role": roles["head"].id}, format="json")
    assert same.status_code == 400
    never = admin_client.patch(f"{RULES}{first.data['id']}/", {"l2_trigger_days": 0}, format="json")
    assert never.status_code == 400
