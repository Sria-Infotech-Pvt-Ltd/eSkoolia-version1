"""Sick bay visits: who may see them, the steps, telling the parent, and staff on leave today."""
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academics.models import ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.communication.models import CommunicationNotification
from apps.core.models import Class, Section
from apps.hr.models import LeaveRequest, LeaveType, Staff
from apps.students.models import Guardian, SickBayNote, SickBayVisit, Student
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

    assert move(one, made.data["id"], status="in_care").data["parent_told_at"]  # one step back; the message was sent all the same
    with django_capture_on_commit_callbacks(execute=True):
        assert "parent_messaged" not in move(one, made.data["id"], status="contacted").data  # and is not sent twice
    assert one.api.delete(f"{URL}{made.data['id']}/").status_code == 400  # the parent was told: keep the record
    assert move(one, made.data["id"], status="sent_home").data["closed_at"]
    lists = one.api.get(URL).data
    assert lists["results"] == [] and [v["status"] for v in lists["finished_today"]] == ["sent_home"]
    assert CommunicationNotification.objects.filter(recipient=one.parent).count() == 1
    assert add(one).status_code == 201  # may come again
    assert len(one.api.get(URL, {"student": one.kid.pk}).data["results"]) == 2


def test_every_step_can_be_undone_on_the_same_day(one):
    pk = add(one).data["id"]
    for state in ("sent_home", "in_care", "recovered", "sent_home", "en_route", "contacted", "recovered"):
        visit = move(one, pk, status=state)
        assert visit.status_code == 200 and visit.data["status"] == state
        assert bool(visit.data["closed_at"]) == (state in ("sent_home", "recovered"))
    story = [note["text"] for note in visit.data["notes"]]
    assert story[:4] == ["Fever", "Sent home", "Opened again: in care", "Back in class"]
    assert all(note["by_name"] == "admONE" for note in visit.data["notes"])

    # A newer visit is open: the old one stays finished.
    assert add(one).status_code == 201
    again = move(one, pk, status="in_care")
    assert again.status_code == 400 and "newer visit" in str(again.data)

    # Another day: the record is history.
    SickBayVisit.objects.filter(pk=pk).update(closed_at=timezone.now() - timedelta(days=2))
    assert move(one, pk, status="sent_home").status_code == 400
    assert one.api.post(f"{URL}{pk}/notes/", {"text": "x"}, format="json").status_code == 400


def test_class_teacher_hears_of_going_home_and_of_the_mistake(one):
    teacher = get_user_model().objects.create_user("teach", password="x12345678", school=one.school)
    ClassTeacherAssignment.objects.create(school=one.school, school_class=one.kid.current_class, section=one.kid.current_section, teacher=teacher)
    pk = add(one).data["id"]
    move(one, pk, status="sent_home")
    move(one, pk, status="in_care")
    assert list(CommunicationNotification.objects.filter(recipient=teacher).order_by("id").values_list("title", flat=True)) == ["Student sent home", "Student is still at school"]


def test_a_call_is_not_a_message_and_can_be_taken_back(one):
    pk = add(one).data["id"]
    called = move(one, pk, status="contacted", tell="call", note="Mother comes at 12").data
    assert called["parent_told_by"] == "call" and "parent_messaged" not in called
    assert called["notes"][-1]["text"] == "Parent told by phone. Mother comes at 12"
    assert not CommunicationNotification.objects.filter(recipient=one.parent).exists()
    assert move(one, pk, status="in_care").data["parent_told_at"] is None
    assert move(one, pk, status="contacted", tell="fax").status_code == 400


def test_care_temperature_and_a_message_in_own_words(one):
    Student.objects.filter(pk=one.kid.pk).update(allergies=["Peanuts", "None"], current_medications="Inhaler")
    made = add(one, temperature="101.2", care_given="Cold compress")
    pk = made.data["id"]
    assert made.data["temperature"] == "101.2" and made.data["health"] == {"allergies": ["Peanuts"], "conditions": [], "medicines": "Inhaler"}
    note = lambda **data: one.api.post(f"{URL}{pk}/notes/", data, format="json")
    after = note(temperature="99.4").data
    assert after["temperature"] == "99.4" and after["care_given"] == "Cold compress"
    assert note(text="Slept for an hour").data["care_given"] == "Slept for an hour"
    assert note().status_code == 400 and note(temperature="37").status_code == 400 and note(temperature="hot").status_code == 400
    assert SickBayNote.objects.filter(visit_id=pk).count() == 4

    sent = one.api.post(f"{URL}{pk}/message/", {"text": "Asha feels better."}, format="json").data
    assert sent["status"] == "contacted" and sent["parent_told_by"] == "message"
    bell = CommunicationNotification.objects.get(recipient=one.parent)
    assert (bell.body, bell.link_url) == ("Asha feels better.", "/parent/health")
    Guardian.objects.filter(pk=one.kid.guardian_id).update(user=None)
    assert one.api.post(f"{URL}{pk}/message/", {"text": "Again"}, format="json").status_code == 400


def test_history_search_and_totals(one):
    two = Place("TWO")
    add(two)
    first = add(one).data["id"]
    move(one, first, status="recovered")
    add(one, complaint=" fever ")
    history = lambda **q: one.api.get(f"{URL}history/", q).data
    everything = history()
    assert everything["count"] == 2 and everything["results"][0]["visits_lately"] == 2
    assert everything["summary"] == {"students": 1, "sent_home": 0, "recovered": 1, "common": [{"reason": "Fever", "count": 2}]}
    assert history(outcome="open")["count"] == 1 and history(outcome="recovered")["count"] == 1 and history(q="asha rao")["count"] == 2 and history(q="zz")["count"] == 0
    tomorrow = str(timezone.localdate() + timedelta(days=1))
    assert history(**{"from": tomorrow})["count"] == 0
    assert one.api.get(f"{URL}history/", {"from": "2026-13-45"}).status_code == 400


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
    assert two.api.delete(f"{URL}{pk}/").status_code == 404 and two.api.get(f"{URL}{pk}/").status_code == 404
    assert two.api.post(f"{URL}{pk}/notes/", {"text": "x"}, format="json").status_code == 404
    assert two.api.post(f"{URL}{pk}/message/", {"text": "x"}, format="json").status_code == 404
    assert two.api.post(URL, {"student": one.kid.pk, "complaint": "x"}, format="json").status_code == 400
    assert [s["id"] for s in two.api.get(f"{URL}students/", {"q": "asha rao"}).data["results"]] == [two.kid.pk]


def test_each_right_is_needed(one):
    pk = add(one).data["id"]
    outsider = one.person("clerk", "student_info.student_list.view")
    assert outsider.get(URL).status_code == 403 and outsider.get(f"{URL}students/", {"q": "as"}).status_code == 403
    viewer = one.person("viewer", "student_info.sick_bay.view")
    assert viewer.get(URL).status_code == 200
    assert viewer.patch(f"{URL}{pk}/", {"status": "recovered"}, format="json").status_code == 403
    assert viewer.post(f"{URL}{pk}/notes/", {"text": "x"}, format="json").status_code == 403 and viewer.get(f"{URL}history/").status_code == 200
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


def test_front_desk_finds_a_student_by_parent_or_phone(one):
    from apps.students.models import StudentGuardian

    two = Place("TWO")
    Guardian.objects.filter(pk=one.kid.guardian_id).update(full_name="Ravi Rao", phone="+91 98480 00001".replace(" ", ""), relation="Father")
    mother = Guardian.objects.create(school=one.school, full_name="Sita Devi", relation="Mother", phone="9848000002")
    StudentGuardian.objects.create(student=one.kid, guardian=mother)
    Student.objects.filter(pk=one.kid.pk).update(emergency_contact_name="Ravi", emergency_contact_phone="9848000001", allergies=["Dust"])
    calls = "/api/ai/calls-queue/"
    for text in ("asha", "sita devi", "98480 00002", "+919848000001", one.kid.admission_no):
        for url, key in ((f"{URL}students/", "results"), (f"{calls}people/", "students")):
            found = one.api.get(url, {"q": text}).data[key]
            assert [f["id"] for f in found] == [one.kid.pk], (text, url)
            assert [(c["name"], c["relation"]) for c in found[0]["contacts"]] == [("Ravi Rao", "Father"), ("Sita Devi", "Mother")]
    assert one.api.get(f"{URL}students/", {"q": "asha"}).data["results"][0]["health"]["allergies"] == ["Dust"]

    made = one.api.post(calls, {"name": "Sita Devi", "role": "Mother", "phone": "9848000002", "reason": "Fee", "student": one.kid.pk}, format="json")
    assert made.status_code == 201 and made.data["student_name"].startswith("Asha")
    assert one.api.post(calls, {"name": "x", "reason": "y", "student": two.kid.pk}, format="json").status_code == 400
    # Whoever may not see the student list gets no names or numbers here.
    nobody = get_user_model().objects.create_user("plain", password="x12345678", school=one.school)
    api = APIClient()
    api.force_authenticate(nobody)
    assert api.get(f"{calls}people/", {"q": "asha"}).data == {"may_search": False, "students": [], "staff": []}
