"""A staff member's own profile: approvers and contacts, papers handed in, a parent's grievance passed up."""
from datetime import timedelta

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academics.models import ClassTeacherAssignment
from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.admissions.models import ComplaintEntry
from apps.communication.models import CommunicationNotification
from apps.core.models import AcademicYear, Class, Section
from apps.hr.models import LeaveRequest, LeaveType, Staff, StaffDocument, StaffDocumentRequest
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
PROFILE, HANDED = "/api/v1/hr/staff/profile/", "/api/v1/hr/document-requests/"
GRIEVANCES, LEAVES = "/api/v1/teacher/grievances/", "/api/v1/hr/leave-requests/"


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


def pdf(name="degree.pdf", kind="application/pdf"):
    return SimpleUploadedFile(name, b"%PDF-1.4 test", content_type=kind)


@pytest.fixture
def world(django_user_model, settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path

    def school(key):
        s = School.objects.create(name=key, code=key.upper(), subdomain=key)
        roles = {n: Role.objects.create(school=s, name=n, portal_type="teacher" if n == "Teacher" else "admin") for n in ("Teacher", "Principal", "HR Executive")}
        for role, codes in {"Principal": ["human_resource.staff.view", "human_resource.approval_chain.view", "admin_section.complaint.view", "admin_section.complaint.edit"],
                            "HR Executive": ["human_resource.staff.view", "human_resource.private_details.view", "human_resource.staff.edit", "human_resource.approval_chain.view", "human_resource.approval_chain.edit", "human_resource.approval_chain.delete"]}.items():
            for code in codes:
                RolePermission.objects.create(role=roles[role], permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": code.split(".")[0]})[0])

        def person(name, role=None, **more):
            user = django_user_model.objects.create_user(f"{name}_{key}", password="x12345678", school=s, first_name=name, email=f"{name}@{key}.example.com", **more)
            if role:
                UserRole.objects.create(user=user, role=roles[role])
                Staff.objects.create(school=s, user=user, staff_no=f"{name}-{key}", first_name=name, join_date="2020-01-01", status="active", phone="9876500000", role=roles[role])
            return user

        year = AcademicYear.objects.create(school=s, name="2026-27", start_date="2026-06-01", end_date="2027-05-31", is_current=True)
        grade = Class.objects.create(school=s, name="Grade 1", numeric_order=1)
        a, b = (Section.objects.create(school_class=grade, name=n) for n in "AB")
        w = {"school": s, "admin": person("head", is_school_admin=True), "asha": person("asha", "Teacher"), "ravi": person("ravi", "Teacher"),
             "principal": person("pri", "Principal"), "hr": person("hr", "HR Executive")}
        ClassTeacherAssignment.objects.create(school=s, academic_year=year, school_class=grade, section=a, teacher=w["asha"])
        parent = Guardian.objects.create(school=s, full_name="Mina Rao", relation="Mother", phone="9000000001")
        for name, section in (("child", a), ("stranger", b)):
            w[name] = Student.objects.create(school=s, first_name=name, admission_no=f"{name}{key}", current_class=grade, current_section=section, guardian=parent)
        w["doc"] = StaffDocument.objects.create(school=s, staff=w["asha"].staff_profile, document_type="pan", file_name="pan.pdf", file_path="staff_onboard_docs/pan.pdf")
        w["casual"] = LeaveType.objects.create(school=s, name="Casual", max_days_per_year=12, is_paid=True)
        return w

    return school("one"), school("two")


def approvers_url(user):
    return f"/api/v1/hr/staff/{user.staff_profile.pk}/approvers/"


def test_everyone_sees_whom_to_turn_to(world):
    one, _ = world
    approval = client(one["asha"]).get(PROFILE).data["approval"]
    assert approval["source"] == "general" and approval["own"] is None and approval["levels"][0]["level"] == 1
    assert [c["post"] for c in approval["contacts"]] == ["Principal", "HR Executive", "School admin"]
    assert approval["contacts"][0]["phone"] == "9876500000"


def test_hr_picks_approvers_for_one_teacher(world):
    one, two = world
    api, url = client(one["hr"]), approvers_url(one["asha"])
    names = {p["name"] for p in api.get(url).data["people"]}
    assert {"ravi", "pri", "head"} <= names and "asha" not in names
    body = {"l1_approver": one["ravi"].pk, "l2_approver": one["principal"].pk, "l2_trigger_days": 2, "response_window_days": 1}
    saved = api.put(url, body, format="json")
    assert saved.status_code == 200 and saved.data["source"] == "own", saved.data
    assert [(x["name"], x["when"]) for x in saved.data["levels"]] == [("ravi", "Every leave"), ("pri", "2 days or longer")]
    # only this teacher, and the request really goes there: first ravi, then the principal
    assert client(one["ravi"]).get(PROFILE).data["approval"]["source"] == "general"
    start = timezone.localdate() + timedelta(days=7)
    start += timedelta(days=-start.weekday() + 7)
    sent = client(one["asha"]).post(LEAVES, {"leave_type": one["casual"].pk, "from_date": start, "to_date": start + timedelta(days=2), "reason": "Family"}, format="json")
    assert sent.status_code == 201, sent.data
    leave = LeaveRequest.objects.get(pk=sent.data["id"])
    assert leave.approval_steps.get().approver == one["ravi"]
    assert client(one["principal"]).post(f"{LEAVES}{leave.pk}/approve/", {}, format="json").status_code in (403, 404)  # not yet
    assert client(one["ravi"]).post(f"{LEAVES}{leave.pk}/approve/", {}, format="json").status_code == 200
    leave.refresh_from_db()
    assert leave.status == "pending" and leave.approval_steps.last().approver == one["principal"]
    assert client(one["principal"]).post(f"{LEAVES}{leave.pk}/approve/", {}, format="json").status_code == 200
    leave.refresh_from_db()
    assert leave.status == "approved"
    assert api.delete(url).data["source"] == "general"


def test_own_approvers_end_on_their_day_and_when_the_person_leaves(world):
    one, _ = world
    api, url = client(one["hr"]), approvers_url(one["asha"])
    api.put(url, {"l1_approver": one["ravi"].pk, "valid_until": timezone.localdate()}, format="json")
    policy = one["asha"].staff_profile.own_approvers
    source = lambda: client(one["asha"]).get(PROFILE).data["approval"]["source"]
    assert source() == "own"
    policy.valid_until = timezone.localdate() - timedelta(days=1)
    policy.save()
    assert source() == "general"
    policy.valid_until = None
    policy.save()
    one["ravi"].is_active = False
    one["ravi"].save()
    assert source() == "general"


def test_who_may_pick_approvers_and_whom(world):
    one, two = world
    url = approvers_url(one["asha"])
    good = {"l1_approver": one["ravi"].pk}
    for who in (one["asha"], one["ravi"], one["principal"], two["hr"], two["admin"]):
        assert client(who).put(url, good, format="json").status_code in (403, 404), who.username
    api = client(one["hr"])
    for wrong in ({}, {"l1_approver": one["asha"].pk}, {"l1_approver": two["ravi"].pk}, {**good, "l2_approver": one["ravi"].pk},
                  {**good, "valid_until": timezone.localdate() - timedelta(days=1)}):
        assert api.put(url, wrong, format="json").status_code == 400, wrong
    assert client(one["hr"]).put(approvers_url(one["hr"]), good, format="json").status_code == 403
    # the school's list of rules does not show one person's approvers
    api.put(url, good, format="json")
    listed = api.get("/api/v1/hr/approval-chain-policies/").data
    assert not (listed["results"] if isinstance(listed, dict) else listed)


def test_replacing_a_document_goes_through_hr(world):
    one, two = world
    api = client(one["asha"])
    assert api.post(HANDED, {"file": pdf(), "replaces": one["doc"].pk}).status_code == 400  # no reason
    sent = api.post(HANDED, {"file": pdf("new.pdf"), "replaces": one["doc"].pk, "reason": "Name was misspelt"})
    assert sent.status_code == 201 and sent.data["document_label"] == "PAN Card", sent.data
    assert api.post(HANDED, {"file": pdf(), "replaces": one["doc"].pk, "reason": "again"}).status_code == 400
    one["doc"].refresh_from_db()
    assert one["doc"].file_name == "pan.pdf"  # nothing changes before HR agrees
    assert CommunicationNotification.objects.filter(recipient=one["hr"], title="Staff document to check").exists()
    assert not CommunicationNotification.objects.filter(recipient=one["principal"], title="Staff document to check").exists()
    decide = f"{HANDED}{sent.data['id']}/"
    for who in (one["asha"], one["ravi"], one["principal"], two["hr"]):
        assert client(who).post(decide, {"action": "approve"}, format="json").status_code in (403, 404), who.username
    assert client(one["hr"]).post(decide, {"action": "reject"}, format="json").status_code == 400
    assert client(one["hr"]).post(decide, {"action": "approve"}, format="json").status_code == 200
    one["doc"].refresh_from_db()
    assert one["doc"].file_name == "new.pdf" and one["doc"].file_path.startswith("staff_doc_requests/")
    assert StaffDocument.objects.filter(staff=one["asha"].staff_profile).count() == 1
    assert client(one["hr"]).post(decide, {"action": "approve"}, format="json").status_code == 400
    assert CommunicationNotification.objects.filter(recipient=one["asha"], title="Document approved").exists()


def test_new_certificates_are_added_and_same_names_kept_apart(world):
    one, _ = world
    api = client(one["asha"])
    assert api.post(HANDED, {"file": pdf()}).status_code == 400  # no title
    for _ in range(2):
        row = api.post(HANDED, {"file": pdf(), "title": "First aid"}).data
        client(one["hr"]).post(f"{HANDED}{row['id']}/", {"action": "approve"}, format="json")
    names = StaffDocument.objects.filter(document_type="certification").values_list("file_name", flat=True)
    assert sorted(names) == ["First aid (2).pdf", "First aid.pdf"]
    waiting = api.post(HANDED, {"file": pdf(), "title": "CTET"}).data
    assert client(one["ravi"]).delete(f"{HANDED}{waiting['id']}/").status_code == 404
    assert api.delete(f"{HANDED}{waiting['id']}/").status_code == 204


def test_papers_are_checked_and_private(world):
    one, two = world
    api = client(one["asha"])
    for bad in (pdf("page.html", "image/png"), pdf("page.pdf", "text/html")):
        assert api.post(HANDED, {"file": bad, "title": "X"}).status_code == 400
    assert api.post(HANDED, {"file": pdf(), "replaces": two["doc"].pk, "reason": "x"}).status_code == 400
    assert client(one["child"].guardian.user or one["ravi"]).get(HANDED).status_code == 403
    api.post(HANDED, {"file": pdf(), "title": "CTET"})
    row = StaffDocumentRequest.objects.get()
    from apps.core.media_views import _may_open, _school_owns_path
    may = lambda user: _school_owns_path(user, row.file.name) and _may_open(user, row.file.name)
    assert may(one["asha"]) and may(one["hr"]) and not may(one["ravi"]) and not may(two["hr"])
    assert len(client(one["hr"]).get(HANDED).data["results"]) == 1 and not client(two["hr"]).get(HANDED).data["results"]


def test_grievance_reaches_the_principal_and_the_answer_comes_back(world):
    one, two = world
    api = client(one["asha"])
    people = {p["post"]: p["id"] for p in api.get(GRIEVANCES).data["people"]}
    assert people == {"Principal": one["principal"].pk, "School admin": one["admin"].pk}
    body = {"student_id": one["child"].pk, "assigned_to": people["Principal"], "description": "The mother is unhappy with the bus timing."}
    assert api.post(GRIEVANCES, {**body, "student_id": one["stranger"].pk}, format="json").status_code == 403
    assert api.post(GRIEVANCES, {**body, "student_id": two["child"].pk}, format="json").status_code == 404
    for wrong in (one["ravi"].pk, two["principal"].pk):
        assert api.post(GRIEVANCES, {**body, "assigned_to": wrong}, format="json").status_code == 400
    sent = api.post(GRIEVANCES, body, format="json")
    assert sent.status_code == 201 and sent.data["parent_name"] == "Mina Rao", sent.data
    note = CommunicationNotification.objects.get(recipient=one["principal"], title="Parent's grievance passed to you")
    assert "bus timing" in note.body
    entry = ComplaintEntry.objects.get()
    answered = client(one["principal"]).patch(f"/api/v1/admissions/complaints/{entry.pk}/", {"action_taken": "The bus now comes at 7:40."}, format="json")
    assert answered.status_code == 200, answered.data
    assert api.get(GRIEVANCES).data["results"][0]["answer"] == "The bus now comes at 7:40."
    assert CommunicationNotification.objects.filter(recipient=one["asha"], title="Answer to a parent's grievance").count() == 1
    assert not client(one["ravi"]).get(GRIEVANCES).data["results"]
