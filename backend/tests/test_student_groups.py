"""Houses and clubs: counts, capacity, clubs kept apart from houses, and fair sorting."""
import pytest
from rest_framework.test import APIClient

from apps.students.models import Student, StudentClubMembership, StudentGroup
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
URL = "/api/v1/students/groups/"


@pytest.fixture
def world(django_user_model):
    class W:
        pass

    w = W()
    for key in ("one", "two"):
        school = School.objects.create(name=key, code=key.upper(), subdomain=key)
        admin = django_user_model.objects.create_user(f"adm_{key}", password="x12345678", school=school, is_school_admin=True)
        client = APIClient()
        client.force_authenticate(admin)
        kids = [Student.objects.create(school=school, admission_no=f"{key}{n}", first_name=f"Kid{n}", status="active",
                                       gender="male" if n < 8 else "female") for n in range(16)]
        houses = [StudentGroup.objects.create(school=school, name=f"H{n}", type="HOUSE", capacity=10) for n in range(4)]
        club = StudentGroup.objects.create(school=school, name="Chess", type="CLUB", capacity=3)
        setattr(w, key, type("S", (), dict(school=school, client=client, kids=kids, houses=houses, club=club)))
    return w


def post(client, path, **body):
    return client.post(f"{URL}{path}/", body, format="json")


def test_gender_balanced_houses_get_both_genders(world):
    one = world.one
    assert post(one.client, "sortwell", method="gender", scope="all").data["assigned"] == 16
    for house in one.houses:
        assert sorted(Student.objects.filter(student_group=house).values_list("gender", flat=True)) == ["female"] * 2 + ["male"] * 2


@pytest.mark.parametrize("method", ["random", "alpha", "classwise", "gender"])
def test_sorting_never_overfills(world, method):
    one = world.one
    StudentGroup.objects.filter(pk=one.houses[0].pk).update(capacity=1)
    assert post(one.client, "sortwell", method=method, scope="all").status_code == 200
    assert Student.objects.filter(student_group=one.houses[0]).count() == 1
    assert Student.objects.filter(school=one.school, student_group=None).count() == 0


def test_a_refused_sort_changes_nothing(world):
    one = world.one
    post(one.client, "sortwell", method="alpha", scope="all")
    before = dict(Student.objects.filter(school=one.school).values_list("pk", "student_group"))
    StudentGroup.objects.filter(school=one.school, type="HOUSE").update(capacity=2)
    refused = post(one.client, "sortwell", method="random", scope="all")
    assert refused.status_code == 400 and "Raise their capacity" in str(refused.data)
    assert dict(Student.objects.filter(school=one.school).values_list("pk", "student_group")) == before


def test_a_club_never_takes_the_place_of_the_house(world):
    one, kid = world.one, world.one.kids[0]
    assert post(one.client, "assign", studentId=kid.pk, groupId=one.houses[0].pk).status_code == 200
    assert post(one.client, "bulk-assign", studentIds=[kid.pk, one.kids[1].pk], groupId=one.club.pk).data == {"assigned": 2}
    kid.refresh_from_db()
    assert kid.student_group_id == one.houses[0].pk
    assert StudentClubMembership.objects.filter(club=one.club).count() == 2
    full = post(one.client, "bulk-assign", studentIds=[k.pk for k in one.kids[2:5]], groupId=one.club.pk)
    assert full.status_code == 400 and "1 free places of 3" in str(full.data)
    # Adding a member again is not a new place.
    assert post(one.client, "bulk-assign", studentIds=[k.pk for k in one.kids[:3]], groupId=one.club.pk).status_code == 200


def test_students_who_left_are_not_counted(world):
    one = world.one
    post(one.client, "bulk-assign", studentIds=[k.pk for k in one.kids[:3]], groupId=one.houses[0].pk)
    post(one.client, "bulk-assign", studentIds=[k.pk for k in one.kids[:3]], groupId=one.club.pk)
    Student.objects.filter(pk=one.kids[0].pk).update(is_active=False)
    Student.objects.filter(pk=one.kids[1].pk).update(is_deleted=True)
    rows = {g["name"]: g["students_count"] for g in one.client.get(URL).data["results"]}
    assert rows["H0"] == 1 and rows["Chess"] == 1


def test_other_schools_groups_and_students_are_out_of_reach(world):
    one, two = world.one, world.two
    assert post(one.client, "assign", studentId=one.kids[0].pk, groupId=two.houses[0].pk).status_code == 404
    assert post(one.client, "assign", studentId=two.kids[0].pk, groupId=one.houses[0].pk).status_code == 404
    assert post(one.client, "bulk-assign", studentIds=[two.kids[0].pk], groupId=one.houses[0].pk).data == {"assigned": 0}
    assert post(one.client, "bulk-assign", studentIds=["x"], groupId=one.houses[0].pk).status_code == 400
    assert {s["id"] for s in one.client.get(f"{URL}students/").data} == {k.pk for k in one.kids}


def test_capacity_must_be_a_real_number_of_places(world):
    for wrong in (0, -5, 99999):
        assert world.one.client.patch(f"{URL}{world.one.club.pk}/", {"capacity": wrong}, format="json").status_code == 400
