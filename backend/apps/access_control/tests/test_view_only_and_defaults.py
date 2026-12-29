"""A "view" permission only reads; saving needs Add, Edit or Delete. New schools start with working roles."""
from uuid import uuid4

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from rest_framework.test import APIClient

from apps.access_control.default_roles import DEFAULT_ROLES, fill_empty_roles
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.access_control.permission_classes import ExactCode, write_code_for
from apps.access_control.write_codes import write_permissions
from apps.hr.models import LeaveRequest
from apps.students.models import StudentCategory

User = get_user_model()
URL = "/api/v1/students/categories/"
VIEW = "student_info.student_category.view"


def client_with(school, *codes, **extra):
    user = User.objects.create_user(username=f"u_{uuid4().hex[:8]}", password="TestPass@123", school=school, **extra)
    role = Role.objects.create(school=school, name=f"role_{uuid4().hex[:8]}")
    for code in codes:
        permission, _ = Permission.objects.get_or_create(code=code, defaults={"name": code, "module": code.split(".")[0]})
        RolePermission.objects.create(role=role, permission=permission)
    UserRole.objects.create(user=user, role=role)
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.mark.parametrize(
    "method, path, code, is_detail, expected",
    [
        ("GET", "/x/", "fees.fees_group.view", False, "fees.fees_group.view"),
        ("POST", "/x/", "fees.fees_group.view", False, "fees.fees_group.add"),
        ("PATCH", "/x/1/", "fees.fees_group.view", True, "fees.fees_group.edit"),
        ("DELETE", "/x/1/", "fees.fees_group.view", True, "fees.fees_group.delete"),
        ("POST", "/x/preview/", "fees.fees_group.view", False, "fees.fees_group.view"),
        ("POST", "/x/", ExactCode("human_resource.apply_leave.view"), False, "human_resource.apply_leave.view"),
    ],
)
def test_write_code(method, path, code, is_detail, expected):
    assert write_code_for(method, path, code, is_detail=is_detail) == expected


@pytest.mark.django_db
def test_view_only_can_read_but_not_save(school):
    row = StudentCategory.objects.create(school=school, name="Day scholar")
    client = client_with(school, VIEW)
    assert client.get(URL).status_code == 200
    assert client.post(URL, {"name": "Hostel"}, format="json").status_code == 403
    assert client.patch(f"{URL}{row.pk}/", {"name": "Changed"}, format="json").status_code == 403
    assert client.delete(f"{URL}{row.pk}/").status_code == 403
    row.refresh_from_db()
    assert row.name == "Day scholar"


@pytest.mark.django_db
def test_each_tick_opens_only_its_own_door(school):
    row = StudentCategory.objects.create(school=school, name="Day scholar")
    client = client_with(school, VIEW, "student_info.student_category.edit")
    assert client.patch(f"{URL}{row.pk}/", {"name": "Changed"}, format="json").status_code == 200
    assert client.post(URL, {"name": "Hostel"}, format="json").status_code == 403
    assert client.delete(f"{URL}{row.pk}/").status_code == 403


@pytest.mark.django_db
def test_category_export(school):
    StudentCategory.objects.create(school=school, name="=1+1")
    response = client_with(school, VIEW).get(f"{URL}export/")
    assert response.status_code == 200
    assert "'=1+1" in response.content.decode("utf-8-sig")


@pytest.mark.django_db
def test_empty_roles_are_filled_once_and_chosen_ones_left_alone(school):
    call_command("seed_permissions", verbosity=0)
    Role.objects.filter(school=school).delete()
    empty = Role.objects.create(school=school, name="Accountant")
    chosen = Role.objects.create(school=school, name="Librarian")
    RolePermission.objects.create(role=chosen, permission=Permission.objects.get(code="library.books.view"))
    fill_empty_roles(school)
    codes = set(empty.role_permissions.values_list("permission__code", flat=True))
    assert {"fees.fees_collection.view", "fees.fees_collection.add"} <= codes
    assert not any(code.startswith("access_control.") for code in codes)
    assert chosen.role_permissions.count() == 1
    fill_empty_roles(school)
    assert empty.role_permissions.count() == len(codes)
    assert Role.objects.filter(school=school).count() == 2


@pytest.mark.django_db
def test_every_write_code_is_seeded():
    call_command("seed_permissions", verbosity=0)
    seeded = set(Permission.objects.values_list("code", flat=True))
    assert {code for code, _name, _module in write_permissions()} <= seeded
    assert "Principal" in DEFAULT_ROLES


@pytest.mark.django_db
def test_blocking_a_login_ends_the_open_session(school):
    from rest_framework_simplejwt.tokens import RefreshToken

    user = User.objects.create_user(username="blocked_later", password="TestPass@123", school=school, access_status=True)
    client = APIClient()
    refresh = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {refresh.access_token}")
    assert client.get("/api/v1/auth/me/").status_code == 200
    user.access_status = False
    user.save(update_fields=["access_status"])
    assert client.get("/api/v1/auth/me/").status_code == 401


@pytest.mark.django_db
def test_attendance_rule_editor_gets_role_names_only(school):
    url = "/api/v1/access-control/roles/"
    client = client_with(school, "settings.attendance_rules.view")
    short = client.get(url, {"minimal": "1"})
    assert short.status_code == 200
    assert "permission_ids" not in short.json()["results"][0]
    assert client.get(url).status_code == 403
    assert client.post(f"{url}?minimal=1", {"name": "Sneaky"}, format="json").status_code == 403
    assert client_with(school, VIEW).get(url, {"minimal": "1"}).status_code == 403


@pytest.mark.django_db
def test_apply_leave_permission_is_enough_for_own_leave_only(school):
    url = "/api/v1/hr/leave-requests/"
    client = client_with(school, "human_resource.apply_leave.view")
    assert client.post(url, {}, format="json").status_code == 400  # let in, then asked for the details
    assert client.post(f"{url}1/admin-approve/", {"reason": "x"}, format="json").status_code == 403
    assert client.delete(f"{url}1/").status_code == 403
    # Every staff member may ask for their own leave; someone who is not staff has none to ask for.
    refused = client_with(school, VIEW).post(url, {}, format="json")
    assert refused.status_code == 400 and not LeaveRequest.objects.exists()
