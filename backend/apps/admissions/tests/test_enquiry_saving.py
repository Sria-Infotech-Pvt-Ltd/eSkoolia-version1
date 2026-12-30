"""What the Admissions screens send must be saved, refused with a reason, and counted correctly."""
from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.admissions.models import (
    AdminSetupEntry, AdmissionFollowUp, AdmissionInquiry, BulkJob, ConsentLog, ContactLog,
)
from apps.admissions.tasks import process_bulk_job
from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Student
from apps.tenancy.models import School
from apps.users.models import User

pytestmark = pytest.mark.django_db
URL = "/api/v1/admissions/inquiries/"


def day(offset):
    return timezone.localdate() + timedelta(days=offset)


@pytest.fixture
def school():
    return School.objects.create(name="Green Field", code="GF1", subdomain="gf1")


@pytest.fixture
def other_school():
    return School.objects.create(name="Hill View", code="HV1", subdomain="hv1")


@pytest.fixture
def client(school):
    user = User.objects.create_user(username="counsellor", password="x", school=school, is_school_admin=True)
    api = APIClient()
    api.force_authenticate(user)
    return api


@pytest.fixture
def enquiry(school):
    return make(school)


def make(school, **fields):
    number = AdmissionInquiry.objects.count()
    return AdmissionInquiry.objects.create(**{
        "school": school, "full_name": "Rahul Sharma", "phone": f"98765{number:05d}", "query_date": day(-9),
        "next_follow_up_date": day(-3), "status": "new", **fields,
    })


def analytics(client, period="all"):
    return client.get("/api/v1/admissions/analytics/overview/", {"period": period}).data["data"]


# ── Saving an enquiry ────────────────────────────────────────────────────────

def test_waitlist_and_overdue_enquiries_can_change_stage(client, enquiry):
    for stage, active in (("waitlisted", 1), ("visited", 1), ("declined", 2)):
        response = client.patch(f"{URL}{enquiry.pk}/", {"status": stage, "active_status": active}, format="json")
        assert response.status_code == 200, response.data
    enquiry.refresh_from_db()
    assert (enquiry.status, enquiry.active_status, enquiry.visited_on) == ("declined", 2, day(0))


def test_sending_an_old_date_back_unchanged_is_accepted(client, enquiry):
    enquiry.follow_up_date = day(-1)
    enquiry.save()
    body = {"next_follow_up_date": str(day(-3)), "assigned": "Priya"}
    assert client.patch(f"{URL}{enquiry.pk}/", body, format="json").status_code == 200
    refused = client.patch(f"{URL}{enquiry.pk}/", {"next_follow_up_date": str(day(-2))}, format="json")
    assert refused.status_code == 400 and "next_follow_up_date" in refused.data["field_errors"]


def test_small_update_changes_nothing_else(client, enquiry):
    AdmissionInquiry.objects.filter(pk=enquiry.pk).update(note="Asked about fees", description="Child: Asha", assigned="Priya")
    client.patch(f"{URL}{enquiry.pk}/", {"status": "contacted"}, format="json")
    enquiry.refresh_from_db()
    assert (enquiry.note, enquiry.description, enquiry.assigned) == ("Asked about fees", "Child: Asha", "Priya")


def test_documents_are_saved_and_summarised(client, enquiry):
    response = client.patch(f"{URL}{enquiry.pk}/", {"documents": {"birth_cert": "received", "tc": "missing", "photos": ""}}, format="json")
    assert response.data["data"]["documents"] == {"birth_cert": "received", "tc": "missing"}
    assert response.data["data"]["documents_status"] == "partial"
    assert client.patch(f"{URL}{enquiry.pk}/", {"documents": {"passport": "received"}}, format="json").status_code == 400


def test_pasted_number_with_country_code_is_accepted(client):
    for name, phone in (("Asha Rao", "+91 98765-43210"), ("Meena Rao", "09876543211")):
        response = client.post(URL, {"full_name": name, "phone": phone}, format="json")
        assert response.status_code == 201, response.data
        assert len(response.data["data"]["phone"]) == 10


def test_class_name_follows_the_class(client, school, enquiry):
    first, second = (Class.objects.create(school=school, name=name, numeric_order=n) for n, name in enumerate(("Grade 1", "Grade 2")))
    for school_class in (first, second):
        client.patch(f"{URL}{enquiry.pk}/", {"school_class": school_class.pk}, format="json")
        enquiry.refresh_from_db()
        assert enquiry.class_name == school_class.name


def test_links_to_another_school_are_refused(client, enquiry, other_school):
    theirs = {
        "school_class": Class.objects.create(school=other_school, name="Grade 1", numeric_order=1).pk,
        "source": AdminSetupEntry.objects.create(school=other_school, type="3", name="Walk-in").pk,
        "reference": AdminSetupEntry.objects.create(school=other_school, type="4", name="Parent").pk,
    }
    for field, pk in theirs.items():
        response = client.patch(f"{URL}{enquiry.pk}/", {field: pk}, format="json")
        assert response.status_code == 400 and field in response.data["field_errors"]
    follow_up = {"inquiry": make(other_school).pk, "response": "Spoke to father"}
    assert client.post("/api/v1/admissions/follow-ups/", follow_up, format="json").status_code == 400
    assert client.post(f"{URL}{follow_up['inquiry']}/log-contact/", {"note": "Hello there"}, format="json").status_code == 403


def test_form_options_are_this_schools_only(client, school, other_school):
    AdminSetupEntry.objects.create(school=school, type="3", name="Google")
    AdminSetupEntry.objects.create(school=school, type="4", name="Existing parent")
    AdminSetupEntry.objects.create(school=other_school, type="3", name="Newspaper")
    data = client.get(f"{URL}form-options/").data["data"]
    assert [row["name"] for row in data["sources"]] == ["Google"]
    assert [row["name"] for row in data["references"]] == ["Existing parent"]


# ── Logging contacts ─────────────────────────────────────────────────────────

def log(client, enquiry, **body):
    response = client.post(f"{URL}{enquiry.pk}/log-contact/", body, format="json")
    enquiry.refresh_from_db()
    return response


def test_logged_call_is_saved_everywhere(client, enquiry):
    response = log(client, enquiry, outcome="called_interested", note="Wants a visit", next_follow_up_date=str(day(2)))
    assert response.status_code == 200, response.data
    assert (enquiry.status, enquiry.next_follow_up_date) == ("contacted", day(2))
    assert enquiry.last_contacted_at and "Called - Interested: Wants a visit" in enquiry.note
    assert ContactLog.objects.get(inquiry=enquiry).channel == "call"
    assert AdmissionFollowUp.objects.get(inquiry=enquiry).note == "Wants a visit"


@pytest.mark.parametrize("before,outcome,after", [
    ("enrolled", "called_interested", "enrolled"), ("visited", "whatsapp_sent", "visited"),
    ("new", "whatsapp_sent", "contacted"), ("new", "visit_scheduled", "contacted"),
    ("contacted", "visit_done", "visited"), ("visited", "called_not_interested", "declined"),
])
def test_stage_after_a_contact(client, school, before, outcome, after):
    enquiry = make(school, status=before, active_status=2 if before == "enrolled" else 1)
    assert log(client, enquiry, outcome=outcome).status_code == 200
    assert enquiry.status == after
    closed = after in ("enrolled", "declined")
    assert enquiry.active_status == (2 if closed else 1)
    if closed:
        assert enquiry.next_follow_up_date is None


def test_note_only_leaves_stage_and_date(client, enquiry):
    log(client, enquiry, note="Father works abroad")
    assert (enquiry.status, enquiry.next_follow_up_date) == ("new", day(-3))
    assert "Father works abroad" in enquiry.note and not ContactLog.objects.exists()


def test_bad_log_saves_nothing(client, enquiry):
    for body in ({}, {"outcome": "teleported"}, {"outcome": "called_interested", "next_follow_up_date": str(day(-1))}):
        assert log(client, enquiry, **body).status_code == 400
    assert not AdmissionFollowUp.objects.exists() and not ContactLog.objects.exists() and enquiry.note == ""


def test_refused_follow_up_is_not_saved(client, enquiry):
    body = {"inquiry": enquiry.pk, "response": "Spoke to father", "follow_up_date": str(day(0))}
    for wrong in ({"next_follow_up_date": str(day(-2))}, {"follow_up_date": str(day(2))}, {"next_follow_up_date": "soon"}, {"active_status": 7}):
        response = client.post("/api/v1/admissions/follow-ups/", {**body, **wrong}, format="json")
        assert response.status_code == 400 and next(iter(wrong)) in response.data["field_errors"]
    assert not AdmissionFollowUp.objects.exists()
    assert client.post("/api/v1/admissions/follow-ups/", {**body, "next_follow_up_date": str(day(4))}, format="json").status_code == 201
    enquiry.refresh_from_db()
    assert enquiry.next_follow_up_date == day(4)


def test_merge_keeps_everything_of_the_duplicate(client, school):
    keep, extra = make(school), make(school, status="visited", visited_on=day(-1), documents={"tc": "received"}, email="p@example.com")
    ContactLog.objects.create(inquiry=extra, channel="call")
    ConsentLog.objects.create(inquiry=extra, channel="whatsapp", consent="opt_in")
    AdmissionFollowUp.objects.create(inquiry=extra, response="Visited campus")
    assert client.post(f"{URL}{keep.pk}/merge/", {"source_id": extra.pk}, format="json").status_code == 200
    keep.refresh_from_db()
    assert (keep.contact_logs.count(), keep.consent_logs.count(), keep.follow_ups.count()) == (1, 1, 1)
    assert (keep.status, keep.email, keep.documents, keep.visited_on) == ("visited", "p@example.com", {"tc": "received"}, day(-1))
    assert not AdmissionInquiry.objects.filter(pk=extra.pk).exists()


# ── An enquiry becomes a student ─────────────────────────────────────────────

STUDENTS = "/api/v1/students/students/"


@pytest.fixture
def new_student(school):
    school_class = Class.objects.create(school=school, name="Grade 1", numeric_order=1)
    section = Section.objects.create(school_class=school_class, name="A")
    year = AcademicYear.objects.create(school=school, name=f"{day(-200).year}-{day(-200).year + 1}", start_date=day(-200), end_date=day(160), is_current=True)
    return {
        "admission_no": "ADM001", "first_name": "Asha", "last_name": "Sharma", "gender": "female",
        "date_of_birth": f"{day(0).year - 6}-01-15", "academic_year": year.pk, "phone": "9876500001", "current_class": school_class.pk,
        "current_section": section.pk, "status": "active",
    }


def test_saving_the_student_converts_the_enquiry(client, enquiry, new_student):
    response = client.post(STUDENTS, {**new_student, "admission_inquiry": enquiry.pk}, format="json")
    assert response.status_code == 201, response.data
    enquiry.refresh_from_db()
    assert (enquiry.status, enquiry.active_status, enquiry.next_follow_up_date) == ("enrolled", 2, None)
    assert "Converted to student: Asha Sharma (ADM001)" in enquiry.note
    assert [row["name"] for row in client.get(f"{URL}{enquiry.pk}/").data["students"]] == ["Asha Sharma"]
    assert analytics(client)["enrolled"] == 1
    # A brother or sister can follow from the same enquiry.
    second = {**new_student, "admission_no": "ADM002", "first_name": "Ravi", "admission_inquiry": enquiry.pk}
    assert client.post(STUDENTS, second, format="json").status_code == 201
    assert enquiry.students.count() == 2 and analytics(client)["enrolled"] == 1


def test_an_unfinished_enrolment_does_not_convert(client, enquiry, new_student):
    draft = client.post(STUDENTS, {**new_student, "is_draft": True}, format="json")
    enquiry.refresh_from_db()
    assert draft.status_code == 201 and enquiry.status == "new"
    pk = Student.objects.get().pk
    finished = client.put(f"{STUDENTS}{pk}/", {**new_student, "is_draft": False, "admission_inquiry": enquiry.pk}, format="json")
    assert finished.status_code == 200, finished.data
    enquiry.refresh_from_db()
    assert enquiry.status == "enrolled"
    # Editing the student later adds nothing to the enquiry again.
    client.patch(f"{STUDENTS}{pk}/", {"blood_group": "O+", "admission_inquiry": enquiry.pk}, format="json")
    assert enquiry.follow_ups.count() == 1


def test_a_refused_student_leaves_the_enquiry_open(client, enquiry, other_school, new_student):
    assert client.post(STUDENTS, {**new_student, "first_name": "", "admission_inquiry": enquiry.pk}, format="json").status_code == 400
    theirs = make(other_school)
    assert client.post(STUDENTS, {**new_student, "admission_inquiry": theirs.pk}, format="json").status_code == 400
    enquiry.refresh_from_db(), theirs.refresh_from_db()
    assert enquiry.status == theirs.status == "new" and not Student.objects.exists()


def test_direct_enrolment_needs_no_enquiry(client, enquiry, new_student):
    assert client.post(STUDENTS, new_student, format="json").status_code == 201
    enquiry.refresh_from_db()
    assert enquiry.status == "new"


def test_converted_always_means_a_student(client, school, enquiry, new_student):
    refused = client.patch(f"{URL}{enquiry.pk}/", {"status": "enrolled"}, format="json")
    assert refused.status_code == 400 and "Convert to Student" in str(refused.data)
    job = BulkJob.objects.create(school=school, action="update_status", lead_ids=[enquiry.pk], payload={"status": "enrolled"})
    process_bulk_job(job.pk)
    job.refresh_from_db()
    assert job.failed == 1 and "Convert to Student" in job.error_detail[0]["error"]

    client.post(STUDENTS, {**new_student, "admission_inquiry": enquiry.pk}, format="json")
    assert client.patch(f"{URL}{enquiry.pk}/", {"status": "declined"}, format="json").status_code == 400
    assert log(client, enquiry, outcome="called_not_interested").status_code == 200
    assert enquiry.status == "enrolled"


# ── Many at once ─────────────────────────────────────────────────────────────

def test_bulk_change_reaches_only_this_school(client, school, other_school):
    ours, theirs = make(school), make(other_school)
    for action, payload in (("update_status", {"status": "declined"}), ("assign", {"assigned": " Priya "})):
        job = BulkJob.objects.create(school=school, action=action, lead_ids=[ours.pk, theirs.pk], payload=payload)
        process_bulk_job(job.pk)
        job.refresh_from_db()
        assert (job.status, job.processed, job.failed) == ("done", 1, 1)
    ours.refresh_from_db(), theirs.refresh_from_db()
    assert (ours.status, ours.active_status, ours.assigned) == ("declined", 2, "Priya")
    assert (theirs.status, theirs.assigned) == ("new", "")


@pytest.mark.parametrize("body", [
    {"action": "update_status", "lead_ids": [1], "payload": {"status": "flying"}},
    {"action": "assign", "lead_ids": [1], "payload": {"assigned": " "}},
    {"action": "assign", "lead_ids": [], "payload": {"assigned": "Priya"}},
    {"action": "assign", "lead_ids": ["x"], "payload": {"assigned": "Priya"}},
])
def test_bad_bulk_request_is_refused(client, body):
    response = client.post("/api/v1/admissions/bulk/", body, format="json")
    assert response.status_code == 400 and response.data["message"]
    assert not BulkJob.objects.exists()


# ── Analytics ────────────────────────────────────────────────────────────────

def test_analytics_counts(client, school, other_school):
    make(school, query_date=day(0))
    make(school, query_date=day(0), status="contacted", assigned="Priya")
    make(school, query_date=day(0), status="declined", assigned="priya ")
    make(school, query_date=day(0), status="declined", visited_on=day(0), assigned="Unassigned")
    make(school, query_date=None, status="enrolled", assigned="PRIYA")
    make(school, query_date=day(-400), status="visited")
    make(other_school, query_date=day(0), status="enrolled")

    data = analytics(client)
    assert [data[key] for key in ("total", "contacted", "visited", "enrolled", "declined")] == [6, 5, 3, 1, 2]
    assert [(row["assigned"].lower(), row["total"], row["enrolled"]) for row in data["counsellor_stats"]] == [("priya", 3, 1)]
    # The enquiry without a query date counts on the day it was entered.
    assert analytics(client, "month")["total"] == 5


def test_trend_always_has_six_months(client, school):
    make(school, query_date=day(0), status="enrolled")
    for period in ("month", "all"):
        trend = analytics(client, period)["monthly_trend"]
        assert len(trend) == 6 and trend[-1]["month"] == f"{day(0):%Y-%m}"
        assert [row["inquiries"] for row in trend] == [0, 0, 0, 0, 0, 1] and trend[-1]["enrolled"] == 1


def test_channels_count_contacts_of_the_period(client, enquiry):
    old = ContactLog.objects.create(inquiry=enquiry, channel="call")
    ContactLog.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(days=200))
    ContactLog.objects.create(inquiry=enquiry, channel="system")
    log(client, enquiry, outcome="whatsapp_sent")
    assert analytics(client, "quarter")["channel_breakdown"] == [{"channel": "whatsapp", "count": 1}]
    assert len(analytics(client)["channel_breakdown"]) == 2
