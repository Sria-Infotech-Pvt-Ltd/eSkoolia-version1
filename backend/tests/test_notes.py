import pytest
from rest_framework.test import APIClient

from apps.notes.models import Note
from apps.tenancy.models import School
from apps.users.models import User

pytestmark = pytest.mark.django_db
URL = "/api/notes/"


def person(name, school):
    user = User.objects.create_user(username=name, password="x12345678", school=school)
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.fixture
def school():
    return School.objects.create(name="Notes School", code="NOTES")


def test_a_note_is_kept_with_its_page_and_every_change(school):
    me = person("ann", school)
    made = me.post(URL, {"route": "/exams", "color": "pink", "text": "  Call home\n"}, format="json")
    assert made.status_code == 201, made.data
    note = f"{URL}{made.data['id']}/"
    assert me.patch(note, {"text": "Call again ", "position_x": 40, "width": 300, "pinned": True}, format="json").status_code == 200
    [row] = me.get(URL, {"route": "/exams"}).data
    assert (row["text"], row["position_x"], row["width"], row["pinned"], row["color"]) == ("Call again ", 40, 300, True, "pink")
    assert me.get(URL, {"route": "/fees"}).data == []


def test_a_note_put_away_can_be_found_brought_back_and_deleted(school):
    me = person("ann", school)
    note = f"{URL}{me.post(URL, {'route': '/exams', 'text': 'Later'}, format='json').data['id']}/"
    me.patch(note, {"archived": True}, format="json")
    assert me.get(URL).data == []
    assert len(me.get(URL, {"archived": "true"}).data) == len(me.get(URL, {"archived": "all"}).data) == 1
    assert me.patch(note, {"archived": False}, format="json").status_code == 200
    assert len(me.get(URL).data) == 1
    me.patch(note, {"archived": True}, format="json")
    assert me.delete(note).status_code == 204
    assert not Note.objects.exists()


def test_nobody_else_can_read_or_change_a_note(school):
    note = f"{URL}{person('ann', school).post(URL, {'route': '/exams', 'text': 'Mine'}, format='json').data['id']}/"
    other = School.objects.create(name="Other", code="OTHERN")
    for client in (person("bob", school), person("cat", other)):
        assert client.get(URL, {"archived": "all"}).data == []
        assert client.get(note).status_code == client.patch(note, {"text": "x"}, format="json").status_code == client.delete(note).status_code == 404
    assert Note.objects.get().text == "Mine"


def test_a_note_needs_a_page_of_ours_and_a_school(school):
    me = person("ann", school)
    for route in ("https://bad.example", "//bad.example", "javascript:alert(1)"):
        assert me.post(URL, {"route": route}, format="json").status_code == 400
    assert me.post(URL, {"route": "/a", "text": "x" * 5001}, format="json").status_code == 400
    assert person("nobody", None).post(URL, {"route": "/a"}, format="json").status_code == 400
