"""Documents a student still owes, and the guided steps when a student leaves the school."""
from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.access_control.models import Role, UserRole
from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Guardian, Student, StudentCategory, StudentDocument, StudentLeaving, StudentRecordAudit
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
User = get_user_model()
STUDENTS = "/api/v1/students/students/"
TODAY = date.today()


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


class Place:
    def __init__(self, code):
        self.school = School.objects.create(name=code, code=code, subdomain=code.lower())
        self.admin = User.objects.create_user(f"boss{code}", password="x12345678", school=self.school, is_school_admin=True)
        self.year = AcademicYear.objects.create(school=self.school, name="Y", start_date=TODAY - timedelta(days=100), end_date=TODAY + timedelta(days=200), is_current=True)
        self.role = Role.objects.create(school=self.school, name="Parent", portal_type="parent")
        self.classes = {}

    def parent(self, name):
        user = User.objects.create_user(f"{name}{self.school.code}", password="x12345678", school=self.school)
        UserRole.objects.create(user=user, role=self.role)
        return Guardian.objects.create(school=self.school, full_name=name, relation="Mother", phone="9000000001", user=user)

    def student(self, name, grade, parent=None, **more):
        klass = self.classes.get(grade) or self.classes.setdefault(grade, Class.objects.create(school=self.school, name=f"Grade {grade}", numeric_order=grade + 3))
        section, _ = Section.objects.get_or_create(school_class=klass, name="A")
        return Student.objects.create(school=self.school, first_name=name, last_name="T", admission_no=f"{name}{self.school.code}", academic_year=self.year,
                                      current_class=klass, current_section=section, guardian=parent, gender="female", phone="9000000009", **more)

    def api(self):
        return client(self.admin)

    def start(self, student, **more):
        return self.api().post(f"{STUDENTS}{student.pk}/leaving/", {"kind": "transfer", "leaving_date": str(TODAY), "new_school": "Other", **more}, format="json")

    def tick(self, student, **tick):
        return self.api().post(f"{STUDENTS}{student.pk}/leaving/", {"tick": {"done": True, **tick}}, format="json")

    def tick_all(self, student):
        for row in self.api().get(f"{STUDENTS}{student.pk}/leaving/").data["leaving"]["steps"]:
            if not row["done"]:
                answer = self.tick(student, key=row["key"], note="Agreed with the principal")
                assert answer.status_code == 200, answer.data

    def finish(self, student, **body):
        return self.api().post(f"{STUDENTS}{student.pk}/leaving/finish/", body, format="json")


@pytest.fixture
def one(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    return Place("ONE")


def upload(place, student, kind, name="paper.pdf", content_type="application/pdf", **more):
    return place.api().post("/api/v1/students/documents/upload_document/", {
        "student_id": student.pk, "document_type": kind, "file": SimpleUploadedFile(name, b"%PDF-1.4", content_type=content_type), **more})


def test_docs_pending_counts_studying_children_with_missing_papers(one):
    general = StudentCategory.objects.create(school=one.school, name="General")
    obc = StudentCategory.objects.create(school=one.school, name="OBC")
    done, needs_caste, needs_udid = one.student("Done", 1, category=general), one.student("Caste", 1, category=obc), one.student("Pwd", 1, is_pwd=True)
    one.student("Gone", 1, is_active=False, is_disabled=True, status="transferred")
    for student in (done, needs_caste, needs_udid):
        assert upload(one, student, "birth_certificate").status_code == 201
    needs_caste.documents_due = {"caste_certificate": "2027-01-15"}
    needs_caste.save()
    summary = one.api().get(f"{STUDENTS}summary/").data["data"]
    assert summary["docs_pending_count"] == 2
    rows = one.api().get(f"{STUDENTS}?docs_pending=true").data["results"]
    assert {r["first_name"]: [(m["type"], m["due"]) for m in r["missing_documents"]] for r in rows} == {
        "Caste": [("caste_certificate", "2027-01-15")], "Pwd": [("udid_card", None)]}
    assert upload(one, needs_udid, "udid_card").status_code == 201
    assert one.api().get(f"{STUDENTS}summary/").data["data"]["docs_pending_count"] == 1


def test_every_kind_of_paper_is_kept_and_bad_files_are_refused(one):
    student = one.student("Asha", 1)
    assert upload(one, student, "transfer_certificate").status_code == 201
    assert "name" in upload(one, student, "marksheet").data["error"]
    kept = upload(one, student, "marksheet", title="Class 5 report card")
    assert kept.data["title"] == "Class 5 report card"
    assert upload(one, student, "nonsense").status_code == 400
    assert upload(one, student, "aadhaar_card", name="card.webp", content_type="image/webp").status_code == 400
    papers = one.api().get(f"{STUDENTS}{student.pk}/").data["documents"]
    assert {p["document_type"] for p in papers} == {"transfer_certificate", "marksheet"}
    first = StudentDocument.objects.get(document_type="transfer_certificate").file
    assert upload(one, student, "transfer_certificate", name="better.pdf").status_code == 201
    assert StudentDocument.objects.get(document_type="transfer_certificate").original_name == "better.pdf"
    assert first.storage.exists(first.name)  # removed only once the change is saved, which a test never does
    assert one.api().get(f"{STUDENTS}{student.pk}/").data["missing_documents"][0]["type"] == "birth_certificate"
    assert one.api().delete(f"/api/v1/students/documents/{kept.data['id']}/").status_code == 204
    assert StudentDocument.objects.count() == 1
    other = Place("TWO")
    assert upload(other, student, "aadhaar_card").status_code in (403, 404)


def test_a_promised_date_is_kept_and_checked(one):
    student = one.student("Asha", 1)
    url = f"{STUDENTS}{student.pk}/"
    assert one.api().patch(url, {"documents_due": {"birth_certificate": "2027-01-15"}}, format="json").status_code == 200
    student.refresh_from_db()
    assert student.documents_due == {"birth_certificate": "2027-01-15"}
    for bad in ({"passport": "2027-01-15"}, {"birth_certificate": "soon"}, ["x"]):
        assert one.api().patch(url, {"documents_due": bad}, format="json").status_code == 400


def test_transfer_from_start_to_finish_and_back(one):
    mother = one.parent("Mina")
    child = one.student("Asha", 3, mother)
    assert one.start(child).status_code == 200
    refused = one.finish(child)
    assert refused.status_code == 400 and "Collect the student's ID card" in str(refused.data)
    one.tick_all(child)
    done = one.finish(child)
    assert done.status_code == 200, done.data
    child.refresh_from_db(); mother.user.refresh_from_db()
    assert (child.status, child.is_active, child.is_disabled) == ("transferred", False, True)
    assert mother.user.access_status is False and StudentLeaving.objects.get().logins_off == [mother.user_id]
    assert child.transfer_history.get().note == "Other"
    assert StudentRecordAudit.objects.filter(student=child, note__startswith="Left the school").exists()
    assert one.api().get(f"{STUDENTS}?is_disabled=true").data["results"][0]["first_name"] == "Asha"
    assert one.api().patch(f"{STUDENTS}{child.pk}/", {"status": "active"}, format="json").status_code == 400
    assert one.api().post(f"{STUDENTS}{child.pk}/come-back/").status_code == 200
    child.refresh_from_db(); mother.user.refresh_from_db()
    assert child.status == "active" and child.is_active and not child.is_disabled and mother.user.access_status
    assert one.start(child).status_code == 200  # may leave again later


def test_a_parent_with_another_child_here_keeps_the_login(one):
    mother = one.parent("Mina")
    leaver, sister = one.student("Asha", 10, mother), one.student("Vani", 4, mother)
    assert one.start(leaver, kind="passed_out").status_code == 200
    one.tick_all(leaver)
    assert one.finish(leaver).data["parent"]["can_switch_off"] is False
    mother.user.refresh_from_db()
    assert mother.user.access_status is True
    kids = client(mother.user).get("/api/v1/parent/children/").data
    kids = kids.get("children", kids) if isinstance(kids, dict) else kids
    assert [k["id"] for k in kids] == [sister.pk]


def test_access_may_be_kept_so_the_parent_still_sees_the_records(one):
    mother = one.parent("Mina")
    child = one.student("Asha", 10, mother)
    one.start(child, kind="passed_out")
    one.tick_all(child)
    assert one.finish(child, switch_off_parent=False).status_code == 200
    kids = client(mother.user).get("/api/v1/parent/children/").data
    kids = kids.get("children", kids) if isinstance(kids, dict) else kids
    assert [k["id"] for k in kids] == [child.pk]
    said = client(mother.user).post(f"/api/v1/parent/absences/?child_id={child.pk}", {"from_date": str(TODAY), "to_date": str(TODAY), "reason": "Fever"}, format="json")
    assert said.status_code == 400


@pytest.mark.parametrize("top", [10, 12, 8])
def test_only_the_last_class_or_a_board_class_passes_out(one, top):
    last, below = one.student("Last", top), one.student("Below", 7)
    assert one.start(last, kind="passed_out").status_code == 200
    assert "kind" in one.start(below, kind="passed_out").data["field_errors"]


def test_dues_and_books_stop_the_steps_until_settled_or_explained(one, monkeypatch):
    child = one.student("Asha", 3, one.parent("Mina"))
    from apps.fees.services import FeeService
    monkeypatch.setattr(FeeService, "student_balance", staticmethod(lambda *, student: Decimal("1500.00")))
    steps = {s["key"]: s for s in one.start(child).data["steps"]}
    assert "₹1,500.00" in steps["dues"]["detail"] and not steps["dues"]["done"] and steps["books"]["done"]
    bare = one.tick(child, key="dues")
    assert bare.status_code == 400 and "₹1,500.00" in str(bare.data)
    ok = one.tick(child, key="dues", note="Father pays on Monday")
    row = next(s for s in ok.data["steps"] if s["key"] == "dues")
    assert row["done"] and not row["settled"] and row["tick"]["by"]
    assert "₹1,500.00" in StudentLeaving.objects.get().ticks["dues"]["seen"]


def test_a_book_that_is_still_out(one):
    from apps.library.models import Book, BookCopy, BookIssue, LibraryMember

    child = one.student("Asha", 3)
    member = LibraryMember.objects.create(school=one.school, member_type="student", student=child, card_no="L1")
    book = Book.objects.create(school=one.school, title="Malgudi Days", author="R K Narayan")
    copy = BookCopy.objects.create(school=one.school, book=book, code="A1")
    loan = BookIssue.objects.create(school=one.school, book=book, copy=copy, member=member, issue_date=TODAY, due_date=TODAY)
    steps = {s["key"]: s for s in one.start(child).data["steps"]}
    assert not steps["books"]["done"] and "Malgudi Days" in steps["books"]["detail"]
    BookIssue.objects.filter(pk=loan.pk).update(status="returned", return_date=TODAY)
    one.tick_all(child)
    assert one.finish(child).status_code == 200
    member.refresh_from_db()
    assert member.is_active is False
    one.api().post(f"{STUDENTS}{child.pk}/come-back/")
    member.refresh_from_db()
    assert member.is_active is True


def test_the_bus_seat_is_freed_and_staff_are_reminded(one):
    from apps.transport.models import StudentTransportAllocation, TransportRoute

    child = one.student("Asha", 3)
    route = TransportRoute.objects.create(school=one.school, academic_year=one.year, title="Route 1", code="R1", fare=100)
    StudentTransportAllocation.objects.create(school=one.school, student=child, route=route, status="allocated")
    Student.objects.filter(pk=child.pk).update(transport_route=route)
    one.start(child)
    one.tick_all(child)
    assert one.finish(child).status_code == 200
    child.refresh_from_db()
    assert child.transport_route_id is None and not StudentTransportAllocation.objects.exists()
    assert "bus seat" in one.api().post(f"{STUDENTS}{child.pk}/come-back/").data["message"]


def test_many_students_at_once(one):
    ready, waiting, wrong = one.student("Ready", 10), one.student("Waiting", 10), one.student("Wrong", 3)
    body = {"students": [ready.pk, waiting.pk, wrong.pk], "kind": "passed_out", "leaving_date": str(TODAY)}
    answer = one.api().post("/api/v1/students/leaving/", body, format="json")
    assert answer.data["started"] == 2 and "Wrong" in answer.data["skipped"][0]
    assert one.api().post("/api/v1/students/leaving/", body, format="json").data["started"] == 0  # not doubled
    one.tick_all(ready)
    ids = [r["id"] for r in one.api().get("/api/v1/students/leaving/?status=open").data]
    result = one.api().post("/api/v1/students/leaving/finish/", {"ids": ids}, format="json").data
    assert result["finished"] == 1 and result["waiting"][0]["student"] == "Waiting T"


def test_who_may_do_it(one):
    child, other = one.student("Asha", 3), Place("TWO")
    assert other.api().post(f"{STUDENTS}{child.pk}/leaving/", {"kind": "transfer", "leaving_date": str(TODAY)}, format="json").status_code == 404
    assert other.api().get(f"{STUDENTS}{child.pk}/leaving/").status_code == 404
    clerk = User.objects.create_user("clerk", password="x12345678", school=one.school)
    for call in ("get", "post"):
        assert getattr(client(clerk), call)(f"{STUDENTS}{child.pk}/leaving/").status_code == 403
    future = one.start(child, leaving_date=str(TODAY + timedelta(days=9)))
    assert future.status_code == 200
    one.tick_all(child)
    assert "last day" in str(one.finish(child).data)
