"""Messages between a teacher and a parent: who may write, what is unread, and what the other side sees."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
from apps.access_control.models import Role, UserRole
from apps.communication.models import CommunicationNotification, InAppMessage
from apps.core.models import Class, Section, Subject
from apps.hr.models import Staff
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
T, P = "/api/v1/teacher/messages/", "/api/v1/parent/messages/"


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


class Place:
    def __init__(self, code):
        self.school = School.objects.create(name=code, code=code, subdomain=code.lower())
        self.roles = {portal: Role.objects.create(school=self.school, name=portal, portal_type=portal) for portal in ("teacher", "parent")}
        self.room = Class.objects.create(school=self.school, name="Grade 1")
        self.section = Section.objects.create(school_class=self.room, name="A")
        self.teacher, self.maths, self.stranger = (self.person(f"{name}{code}", "teacher") for name in ("teach", "maths", "other"))
        ClassTeacherAssignment.objects.create(school=self.school, school_class=self.room, section=self.section, teacher=self.teacher)
        ClassSubjectAssignment.objects.create(school=self.school, school_class=self.room, section=None, teacher=self.maths,
                                              subject=Subject.objects.create(school=self.school, name="Maths", code="M"))
        self.parent, self.kid = self.family(code, "Asha")
        self.parent2, self.kid2 = self.family(f"{code}x", "Banu")

    def person(self, name, portal):
        user = get_user_model().objects.create_user(name, password="x12345678", school=self.school, first_name=name)
        UserRole.objects.create(user=user, role=self.roles[portal])
        if portal == "teacher":
            Staff.objects.create(school=self.school, user=user, staff_no=name, first_name=name, join_date="2024-01-01")
        return user

    def family(self, code, first):
        parent = self.person(f"par{code}", "parent")
        guardian = Guardian.objects.create(school=self.school, full_name=f"Parent of {first}", relation="Mother", phone="6412000001", user=parent)
        return parent, Student.objects.create(school=self.school, admission_no=f"{code}1", first_name=first, last_name="Rao", status="active", guardian=guardian,
                                              current_class=self.room, current_section=self.section)


@pytest.fixture
def one():
    return Place("ONE")


def test_write_read_and_answer(one):
    teacher, parent = client(one.teacher), client(one.parent)
    sent = teacher.post(f"{T}{one.parent.pk}/", {"body": "Asha did well today.", "student_id": one.kid.pk}, format="json")
    assert sent.status_code == 201, sent.data
    assert sent.data["about"] == "Asha Rao" and not sent.data["is_read"]
    bell = CommunicationNotification.objects.get(recipient=one.parent)
    assert bell.link_url == f"/parent/messages?with={one.teacher.pk}"

    inbox = parent.get(P).data
    assert inbox["unread"] == 1
    row = inbox["results"][0]
    assert (row["role"], row["unread"], row["last"]["body"], row["last"]["from_me"]) == ("Class Teacher", 1, "Asha did well today.", False)
    assert parent.post(f"{P}{one.teacher.pk}/read/").data == {"read": 1}
    assert parent.get(P).data["unread"] == 0
    bell.refresh_from_db()
    assert bell.is_read
    assert teacher.get(f"{T}{one.parent.pk}/").data["messages"][0]["read_at"]  # the teacher sees that it was read

    assert parent.post(f"{P}{one.teacher.pk}/", {"body": "Thank you"}, format="json").status_code == 201
    thread = teacher.get(f"{T}{one.parent.pk}/").data
    assert [m["body"] for m in thread["messages"]] == ["Asha did well today.", "Thank you"] and thread["person"]["name"] == "Parent of Asha"
    assert thread["person"]["students"] == [{"id": one.kid.pk, "name": "Asha Rao", "class_name": "Grade 1 A"}]


def test_who_may_write_to_whom(one):
    two = Place("TWO")
    write = lambda user, start, other, **more: client(user).post(f"{start}{other.pk}/", {"body": "Hello", **more}, format="json").status_code
    assert write(one.maths, T, one.parent) == 201  # teaches the whole class, no section
    assert write(one.stranger, T, one.parent) == 404
    assert write(one.teacher, T, two.parent) == 404
    assert write(one.parent, P, one.parent2) == 404  # parents do not write to each other
    assert write(one.parent, P, one.stranger) == 404 and write(one.parent, P, two.teacher) == 404
    assert write(one.teacher, T, one.parent, student_id=one.kid2.pk) == 400
    assert client(one.parent).get(f"{P}{one.parent2.pk}/").status_code == 404
    assert client(one.parent).get(T).status_code == 403
    # Whoever was written to may answer.
    InAppMessage.objects.create(school=one.school, sender=one.stranger, recipient=one.parent, subject="", body="From last year")
    assert write(one.parent, P, one.stranger) == 201
    one.stranger.is_active = False
    one.stranger.save()
    assert write(one.parent, P, one.stranger) == 400


def test_people_and_bad_messages(one):
    Guardian.objects.filter(user=one.parent2).update(user=None)
    people = client(one.teacher).get(f"{T}people/").data["results"]
    assert [(p["student"]["name"], p["user_id"]) for p in people] == [("Asha Rao", one.parent.pk), ("Banu Rao", None)]
    assert [(p["name"], p["role"]) for p in client(one.parent).get(f"{P}people/").data["results"]] == [("teachONE", "Class Teacher"), ("mathsONE", "Maths")]
    for body in ("", "   ", "x" * 2001):
        assert client(one.teacher).post(f"{T}{one.parent.pk}/", {"body": body}, format="json").status_code == 400
    assert not InAppMessage.objects.exists()


def test_long_conversations_come_in_pages(one):
    InAppMessage.objects.bulk_create([InAppMessage(school=one.school, sender=one.parent, recipient=one.teacher, subject="", body=str(n)) for n in range(95)])
    api, seen, before = client(one.teacher), [], ""
    for _ in range(3):
        page = api.get(f"{T}{one.parent.pk}/", {"before": before}).data
        seen = [m["body"] for m in page["messages"]] + seen
        before = page["messages"][0]["id"]
    assert seen == [str(n) for n in range(95)] and page["has_more"] is False
    assert api.get(T).data["results"][0]["unread"] == 95
