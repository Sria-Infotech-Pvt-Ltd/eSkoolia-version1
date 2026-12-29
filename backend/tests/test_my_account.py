"""Signing in, changing a password, and who may reset whose login."""
import pytest
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, UserRole
from apps.hr.models import Staff

User = get_user_model()
AUTH = "/api/v1/auth"
LOGINS = "/api/v1/access-control/login-permission"


@pytest.fixture(autouse=True)
def fresh_cache():
    cache.clear()


def person(school, username, **more):
    return User.objects.create_user(username, password="Green-tree-41", school=school, **more)


def sign_in(username, password="Green-tree-41"):
    reply = APIClient().post(f"{AUTH}/login/", {"username": username, "password": password}, format="json")
    if reply.status_code != 200:
        return reply, None
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {reply.data['access']}")
    return reply, client


@pytest.fixture
def clerk(school):
    """May manage logins, but is not an admin."""
    role = Role.objects.create(school=school, name="Front office", portal_type="admin")
    role.permissions.add(Permission.objects.get_or_create(code="access_control.user_role.manage", defaults={"name": "Logins", "module": "access_control"})[0])
    user = person(school, "clerk")
    UserRole.objects.create(user=user, role=role)
    client = APIClient()
    client.force_authenticate(user)
    client.user = user
    return client


def test_changing_the_password_ends_other_sessions_and_keeps_this_one(school):
    person(school, "asha")
    phone, phone_client = sign_in("asha")
    _, desk = sign_in("asha")
    change = lambda old, new: desk.post(f"{AUTH}/change-password/", {"old_password": old, "new_password": new}, format="json")
    for old, new in (("wrong", "Blue-river-77"), ("Green-tree-41", "short"), ("Green-tree-41", "12345678901"), ("Green-tree-41", "password123")):
        assert change(old, new).status_code == 400, new
    done = change("Green-tree-41", "Blue-river-77")
    assert done.status_code == 200
    assert phone_client.get(f"{AUTH}/me/").status_code == 401
    renew = lambda token: APIClient().post(f"{AUTH}/refresh/", {"refresh": token}, format="json").status_code
    assert renew(phone.data["refresh"]) == 401
    assert renew(done.data["refresh"]) == 200
    desk.credentials(HTTP_AUTHORIZATION=f"Bearer {done.data['access']}")
    assert desk.get(f"{AUTH}/me/").status_code == 200


def test_my_account_shows_only_my_sign_ins(school):
    person(school, "asha", email="asha@example.com")
    person(school, "ravi")
    sign_in("ravi")
    sign_in("asha", "not it")
    _, client = sign_in("asha")
    data = client.get(f"{AUTH}/account/").data
    assert data["username"] == "asha" and data["kept_by"] == ""
    assert [entry["status"] for entry in data["sign_ins"]] == ["SUCCESS", "FAILED"]


def test_own_contact_details_need_the_password_and_stay_with_the_record(school):
    person(school, "ravi", email="ravi@example.com")
    asha = person(school, "asha")
    _, client = sign_in("asha")
    save = lambda **data: client.patch(f"{AUTH}/account/", data, format="json").status_code
    assert save(email="asha@example.com") == 400
    assert save(email="ravi@example.com", current_password="Green-tree-41") == 400
    assert save(email="asha@example.com", is_school_admin=True, username="boss", current_password="Green-tree-41") == 200
    asha.refresh_from_db()
    assert (asha.email, asha.username, asha.is_school_admin) == ("asha@example.com", "asha", False)
    Staff.objects.create(school=school, user=asha, staff_no="S1", first_name="Asha", join_date="2026-06-01")
    assert save(email="new@example.com", current_password="Green-tree-41") == 400


def test_only_an_admin_may_touch_an_admins_login(school, clerk, admin_user, admin_client):
    other = person(school, "asha")
    for path, data in (("toggle", {"loginAccess": False}), ("reset-password", {})):
        assert clerk.post(f"{LOGINS}/{path}/", {"id": admin_user.pk, **data}, format="json").status_code == 403
        assert clerk.post(f"{LOGINS}/{path}/", {"id": other.pk, **data}, format="json").status_code == 200
    assert admin_client.post(f"{LOGINS}/toggle/", {"id": admin_user.pk, "loginAccess": False}, format="json").status_code == 400
    clerk.post(f"{LOGINS}/bulk-access/", {"ids": [admin_user.pk, clerk.user.pk], "login_access": False}, format="json")
    assert User.objects.filter(pk__in=[admin_user.pk, clerk.user.pk], access_status=True).count() == 2


def test_first_password_is_never_a_known_one(school, admin_client):
    asha = person(school, "asha")
    first = lambda **data: admin_client.post(f"{LOGINS}/set-initial-password/", {"id": asha.pk, **data}, format="json")
    assert first(mode="manual", password="123456").status_code == 400
    password = first(mode="default").data["passwordBackup"]
    assert password != "123456"
    reply, _ = sign_in("asha", password)
    assert reply.status_code == 200 and reply.data["must_change_password"]


def test_bulk_reset_hands_over_the_passwords_and_follows_the_filters(school, admin_client):
    role = Role.objects.create(school=school, name="Teacher", portal_type="teacher")
    active, blocked = person(school, "asha"), person(school, "ravi", access_status=False)
    for user in (active, blocked):
        UserRole.objects.create(user=user, role=role)
    reply = admin_client.post(f"{LOGINS}/bulk-reset/", {"role": "Teacher", "allMatching": True, "status": "active"}, format="json")
    assert reply.data["affected"] == 1
    assert sign_in("asha", reply.data["passwords"][0]["password"])[0].status_code == 200
    blocked.refresh_from_db()
    assert blocked.check_password("Green-tree-41")
    on = admin_client.post(f"{LOGINS}/bulk-access/", {"role": "Teacher", "allMatching": True, "status": "inactive", "login_access": True}, format="json")
    assert on.data["affected"] == 1
