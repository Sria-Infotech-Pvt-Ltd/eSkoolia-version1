"""BUG-32 (category usage from real students) and BUG-33 (real student growth on the list page)."""
from datetime import timedelta

import pytest
from django.utils import timezone

from apps.access_control.models import Permission, Role, UserRole
from apps.students.models import Student, StudentCategory
from apps.tenancy.models import School

CATEGORIES = "/api/v1/students/categories/"
SUMMARY = "/api/v1/students/students/summary/"


@pytest.fixture
def client(admin_client, admin_user, school):
    role = Role.objects.create(school=school, name="School Admin", portal_type="admin")
    role.permissions.add(Permission.objects.get_or_create(code="*", defaults={"name": "All", "module": "all"})[0])
    UserRole.objects.create(user=admin_user, role=role)
    return admin_client


@pytest.fixture
def other_school(db):
    return School.objects.create(name="Other School", code="OTHR", is_active=True)


def add_students(school, count, days_old=0, **extra):
    for _ in range(count):
        n = Student.objects.count() + 1
        student = Student.objects.create(school=school, admission_no=f"A{n}", first_name=f"S{n}", gender="male", **extra)
        Student.objects.filter(pk=student.pk).update(created_at=timezone.now() - timedelta(days=days_old))


def listed(client, query=""):
    response = client.get(f"{CATEGORIES}?page_size=50{query}")
    assert response.status_code == 200, response.content
    return {r["name"]: (r["students_count"], r["archived_students_count"]) for r in response.json()["results"]}


# --- BUG-32 -----------------------------------------------------------------
def test_new_category_reports_no_students(client):
    response = client.post(CATEGORIES, {"name": "Sports Quota", "code": "SQ"}, format="json")
    assert response.status_code == 201, response.content
    assert response.json()["data"]["students_count"] == 0
    assert listed(client) == {"Sports Quota": (0, 0)}


def test_counts_come_from_this_schools_real_students(client, school, other_school):
    used, archived, unused = (StudentCategory.objects.create(school=school, name=n, description="d") for n in ("Used", "Archived", "Unused"))
    foreign = StudentCategory.objects.create(school=other_school, name="Foreign")
    add_students(school, 3, category=used)
    add_students(school, 1, category=used, is_deleted=True)
    add_students(school, 2, category=archived, is_deleted=True)
    add_students(school, 4)
    add_students(other_school, 5, category=foreign)
    add_students(other_school, 1, category=used)  # bad legacy link must not be counted

    assert listed(client) == {"Used": (3, 1), "Archived": (0, 2), "Unused": (0, 0)}
    assert set(listed(client, "&attention=1")) == {"Archived", "Unused"}
    summary = client.get(f"{CATEGORIES}summary/").json()
    assert summary["top_categories"] == [{"id": used.pk, "name": "Used", "students_count": 3}]
    assert (summary["total_count"], summary["attention_count"], summary["assigned_students_total"]) == (3, 2, 3)


def test_total_covers_more_than_the_top_five(client, school):
    for i in range(1, 8):
        add_students(school, i, category=StudentCategory.objects.create(school=school, name=f"C{i}"))
    summary = client.get(f"{CATEGORIES}summary/").json()
    assert (len(summary["top_categories"]), summary["assigned_students_total"]) == (5, 28)


def test_edit_status_validation_and_delete_still_work(client, school, other_school):
    used, free, bulk = (StudentCategory.objects.create(school=school, name=n) for n in ("Used", "Free", "Bulk"))
    foreign = StudentCategory.objects.create(school=other_school, name="Foreign")
    add_students(school, 2, category=used)

    edited = client.patch(f"{CATEGORIES}{used.pk}/", {"name": "Renamed"}, format="json")
    assert edited.status_code == 200 and edited.json()["data"]["students_count"] == 2
    assert client.post(CATEGORIES, {"name": "renamed"}, format="json").status_code == 400
    assert client.post(CATEGORIES, {"name": "@"}, format="json").status_code == 400
    assert client.patch(f"{CATEGORIES}bulk-status/", {"ids": [free.pk, foreign.pk], "status": "inactive"}, format="json").status_code == 200
    free.refresh_from_db(), foreign.refresh_from_db()
    assert (free.status, foreign.status) == ("inactive", "active")

    assert client.delete(f"{CATEGORIES}{used.pk}/").status_code == 400
    assert client.delete(f"{CATEGORIES}bulk-delete/", {"ids": [used.pk, bulk.pk]}, format="json").status_code == 400
    assert client.delete(f"{CATEGORIES}{foreign.pk}/").status_code == 404
    assert client.delete(f"{CATEGORIES}{free.pk}/").status_code == 200
    assert client.delete(f"{CATEGORIES}bulk-delete/", {"ids": [bulk.pk, foreign.pk]}, format="json").status_code == 200
    assert set(StudentCategory.objects.values_list("name", flat=True)) == {"Renamed", "Foreign"}


# --- BUG-33 -----------------------------------------------------------------
def test_empty_school_has_no_growth_even_when_another_school_grows(client, other_school):
    add_students(other_school, 12)
    data = client.get(SUMMARY).json()["data"]
    assert (data["total_count"], data["new_last_7_days_count"], data["new_count"]) == (0, 0, 0)


def test_growth_counts_only_this_schools_recent_students(client, school, other_school):
    add_students(school, 2)
    add_students(school, 3, days_old=8)
    add_students(school, 1, is_deleted=True)
    add_students(other_school, 5)
    data = client.get(SUMMARY).json()["data"]
    assert (data["total_count"], data["new_last_7_days_count"]) == (6, 2)
