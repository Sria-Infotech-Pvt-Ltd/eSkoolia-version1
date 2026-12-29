"""Adding students and staff from a spreadsheet: the sample file, checking, importing, and coming back."""
import csv
import io

import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.access_control.models import Role
from apps.core.models import AcademicYear, Class, Section
from apps.hr.models import Department, Designation, Staff
from apps.students.bulk_import import StudentImportMixin
from apps.hr.bulk_import import StaffImportMixin
from apps.students.models import Guardian, Student, StudentCategory

STUDENTS, STAFF = "/api/v1/students/students/", "/api/v1/hr/staff/"


@pytest.fixture
def places(school):
    year = AcademicYear.objects.create(school=school, name="2026-2027", start_date="2026-06-01", end_date="2027-04-30", is_current=True)
    grade = Class.objects.create(school=school, name="Grade 2")
    section = Section.objects.create(school_class=grade, name="A", capacity=60)
    StudentCategory.objects.create(school=school, name="General")
    department = Department.objects.create(school=school, name="Academics")
    Designation.objects.create(school=school, department=department, name="Senior Teacher")
    Role.objects.create(school=school, name="Class Teacher", portal_type="teacher")
    return {"year": year, "grade": grade, "section": section}


@pytest.fixture
def office(school):
    user = get_user_model().objects.create_user(username="office", password="x-Office-9", school=school, is_school_admin=True)
    client = APIClient()
    client.force_authenticate(user)
    return client


def sample(client, url, kind=""):
    answer = client.get(f"{url}bulk-import/template/", {"type": kind} if kind else {})
    assert answer.status_code == 200, answer.content[:300]
    return answer.content


def as_rows(data, columns, changes, kind):
    """The downloaded sample, filled in as staff would do it: one line per dict of changes."""
    if kind == "csv":
        head, line = list(csv.reader(io.StringIO(data.decode("utf-8-sig"))))
        lines = [head, line] + [[one.get(c.key, value) for c, value in zip(columns, line)] for one in changes]
        out = io.StringIO()
        csv.writer(out).writerows(lines)
        return SimpleUploadedFile("list.csv", out.getvalue().encode("utf-8"))
    book = load_workbook(io.BytesIO(data))
    sheet = book.worksheets[0]
    for number, one in enumerate(changes, start=3):
        for place, column in enumerate(columns, start=1):
            sheet.cell(number, place, one.get(column.key, sheet.cell(2, place).value))
    out = io.BytesIO()
    book.save(out)
    return SimpleUploadedFile("list.xlsx", out.getvalue())


def send(client, url, file, save, start=0):
    file.seek(0)
    answer = client.post(f"{url}bulk-import/", {"file": file, "save": str(save).lower(), "start": start}, format="multipart")
    assert answer.status_code == 200, answer.data
    return answer.data


CHILDREN = [
    {"admission_no": "", "roll_no": "", "first_name": "Meera"},
    {"admission_no": "", "roll_no": "", "first_name": "Kabir", "date_of_birth": "03-02-2020"},  # brother: same parent
    {"admission_no": "OWN77", "roll_no": "9", "first_name": "Zoya", "last_name": "Khan", "guardian_name": "Imran Khan",
     "guardian_phone": "9876501111", "guardian_email": "", "phone": ""},
]


@pytest.mark.parametrize("kind", ["csv", "xlsx"])
def test_the_student_sample_filled_in_can_be_imported(office, places, school, kind):
    file = as_rows(sample(office, STUDENTS, kind), StudentImportMixin.import_columns, CHILDREN, kind)
    checked = send(office, STUDENTS, file, save=False)
    assert not checked["errors"], checked["errors"]
    assert (checked["total"], checked["good"], checked["errors"], checked["next"]) == (3, 3, [], None)
    assert not Student.objects.exists() and not Guardian.objects.exists() and get_user_model().objects.count() == 1

    done = send(office, STUDENTS, file, save=True)
    assert (done["good"], done["errors"]) == (3, [])
    meera, kabir, zoya = Student.objects.order_by("id")
    assert (meera.first_name, str(meera.date_of_birth), meera.current_section, meera.academic_year) == (
        "Meera", "2019-06-25", places["section"], places["year"])
    assert meera.roll_no == "1" and kabir.roll_no == "2" and zoya.roll_no == "9" and zoya.admission_no == "OWN77"
    assert meera.admission_no.startswith("ADM") and meera.admission_no != kabir.admission_no
    assert meera.guardian_id == kabir.guardian_id and Guardian.objects.count() == 2  # one parent, one login
    assert zoya.phone == "9876501111"
    assert [one["username"] for one in done["logins"]] == ["9876543211", "9876501111"]
    parent = get_user_model().objects.get(username="9876543211")
    assert parent.check_password(done["logins"][0]["password"]) and parent.must_change_password

    again = send(office, STUDENTS, file, save=True)  # the same file by mistake
    assert again["good"] == 0 and len(again["errors"]) == 3 and Student.objects.count() == 3


def test_the_example_rows_use_the_usual_words_and_the_schools_own_lists(office, places):
    head, line = csv.reader(io.StringIO(sample(office, STUDENTS, "csv").decode("utf-8-sig")))
    shown = dict(zip(head, line))
    assert (shown["First Name"], shown["Gender"], shown["Class"], shown["Category"]) == ("Asha", "Female", "Grade 2", "General")
    head, line = csv.reader(io.StringIO(sample(office, STAFF, "csv").decode("utf-8-sig")))
    assert dict(zip(head, line))["Department"] == "Academics"


def test_an_exported_student_list_has_the_import_headings(office, places):
    send(office, STUDENTS, as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, CHILDREN, "csv"), save=True)
    head, *rows = csv.reader(io.StringIO(office.get(f"{STUDENTS}export-xlsx/", {"type": "csv"}).content.decode("utf-8-sig")))
    assert head[:len(StudentImportMixin.import_columns)] == [c.label for c in StudentImportMixin.import_columns]
    assert head[-4:] == ["Status", "Documents Pending", "Photo", "Imported On"] and len(rows) == 3
    assert load_workbook(io.BytesIO(office.get(f"{STUDENTS}export-xlsx/").content)).active.max_row == 4


def test_wrong_rows_are_named_and_the_good_ones_still_go_in(office, places):
    file = as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, [
        {"admission_no": "A1", "roll_no": "1"},  # differs from the sample only in what is not looked at: skipped
        {"admission_no": "B1", "roll_no": "1", "first_name": "Good"},
        {"admission_no": "B2", "roll_no": "2", "first_name": "Bad", "current_class": "Grade 99", "date_of_birth": "31-02-2018"},
        {"admission_no": "B3", "roll_no": "3", "first_name": "Phone", "guardian_phone": "9.87654E+09"},
        {"admission_no": "B1", "roll_no": "4", "first_name": "Twice"},
        {"admission_no": "B5", "roll_no": "5", "first_name": "", "guardian_name": "Other"},
    ], "csv")
    result = send(office, STUDENTS, file, save=True)
    assert result["good"] == 1 and list(Student.objects.values_list("first_name", flat=True)) == ["Good"]
    said = {one["row"]: " ".join(one["problems"]) for one in result["errors"]}
    assert "Grade 99" in said[5] and "not a date" in said[5]
    assert "shortened" in said[6] and "repeats row 4" in said[7] and "First Name is missing" in said[8]


def test_a_long_list_is_done_in_steps(office, places):
    many = [{"admission_no": f"L{n}", "roll_no": str(n), "first_name": f"Child{chr(65 + n // 26)}{chr(65 + n % 26)}"} for n in range(1, 46)]
    file = as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, many, "csv")
    start, good = 0, 0
    while start is not None:
        part = send(office, STUDENTS, file, save=True, start=start)
        start, good = part["next"], good + part["good"]
    assert good == 45 == Student.objects.count()


@pytest.mark.parametrize("name, data, words", [
    ("list.pdf", b"x", "Excel"), ("list.xlsx", b"not a workbook", "could not be opened"),
    ("list.csv", b"First Name\nAsha", "columns are missing"), ("list.csv", b"", "columns are missing"),
])
def test_files_that_cannot_be_read_are_explained(office, places, name, data, words):
    answer = office.post(f"{STUDENTS}bulk-import/", {"file": SimpleUploadedFile(name, data or b"\n")}, format="multipart")
    assert answer.status_code == 400 and words in str(answer.data), answer.data


@pytest.mark.parametrize("kind", ["csv", "xlsx"])
def test_the_staff_sample_filled_in_can_be_imported(office, places, school, kind):
    people = [
        {"staff_no": "", "first_name": "Anita", "email": "anita@example.com", "bank_account_no": "123456789013"},
        {"staff_no": "T9", "first_name": "Suresh", "email": "suresh@example.com", "bank_account_no": "123456789014", "basic_salary": "30,000"},
        {"staff_no": "", "first_name": "Bad", "email": "bad@example.com", "bank_account_no": "12", "ifsc_code": "SBIN0001234"},
    ]
    file = as_rows(sample(office, STAFF, kind), StaffImportMixin.import_columns, people, kind)
    checked = send(office, STAFF, file, save=False)
    assert checked["good"] == 2 and [e["row"] for e in checked["errors"]] == [5] and not Staff.objects.exists()
    done = send(office, STAFF, file, save=True)
    anita, suresh = Staff.objects.order_by("first_name")
    assert anita.staff_no and suresh.staff_no == "T9" and suresh.basic_salary == 30000 and str(anita.join_date) == "2026-06-01"
    assert anita.custom_field["ifsc_code"] == "SBIN0001234" and anita.designation.name == "Senior Teacher"
    login = done["logins"][0]
    assert login["username"] == "anita@example.com" and login["password"] != anita.staff_no and anita.user.check_password(login["password"])

    # No photo or signature yet: other changes still work, emptying a photo box does not.
    assert office.patch(f"{STAFF}{anita.pk}/", {"qualification": "M.Ed"}, format="json").status_code == 200
    assert "staff_photo" in str(office.patch(f"{STAFF}{anita.pk}/", {"staff_photo": None}, format="json").data)


def test_only_those_who_may_add_people_can_import(places, school):
    user = get_user_model().objects.create_user(username="nobody", password="x-Nobody-9", school=school)
    client = APIClient()
    client.force_authenticate(user)
    for url in (STUDENTS, STAFF):
        assert client.get(f"{url}bulk-import/template/").status_code == 403
        assert client.post(f"{url}bulk-import/", {"file": SimpleUploadedFile("a.csv", b"x")}, format="multipart").status_code == 403


def test_imported_students_are_marked_until_their_files_are_here(office, places, school):
    from apps.students.models import StudentDocument

    send(office, STUDENTS, as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, CHILDREN[:2], "csv"), save=True)
    Student.objects.create(school=school, admission_no="HAND1", first_name="Typed", gender="male", academic_year=places["year"],
                           current_class=places["grade"], current_section=places["section"], is_pwd=True, allergies=["Peanuts"])

    def names(**wanted):
        listed = {one["first_name"] for one in office.get(STUDENTS, wanted).data["results"]}
        saved = csv.reader(io.StringIO(office.get(f"{STUDENTS}export-xlsx/", {**wanted, "type": "csv"}).content.decode("utf-8-sig")))
        assert {line[2] for line in list(saved)[1:]} == listed  # the export holds what the screen shows
        return listed

    assert names(imported="files") == names(imported="all") == {"Meera", "Kabir"}
    assert names(special="special") == names(special="allergy") == {"Typed"} and names(special="meds") == set()
    assert office.get(f"{STUDENTS}summary/").data["data"]["imported_files_count"] == 2

    meera = Student.objects.get(first_name="Meera")
    StudentDocument.objects.create(student=meera, school=school, document_type="birth_certificate", title="b", file="students/b.pdf")
    assert "Meera" in names(imported="files")  # the photo is still missing
    Student.objects.filter(pk=meera.pk).update(photo="/media/students/m.jpg")
    assert names(imported="files") == {"Kabir"} and names(imported="all") == {"Meera", "Kabir"}


def test_a_slow_connection_only_makes_the_steps_smaller(office, places, monkeypatch):
    monkeypatch.setattr("apps.core.bulk_import.STEP_SECONDS", -1)
    file = as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, CHILDREN, "csv")
    steps, start = [], 0
    while start is not None:
        answer = send(office, STUDENTS, file, save=True, start=start)
        steps.append(answer["good"])
        start = answer["next"]
    assert steps == [1, 1, 1] and Student.objects.count() == 3


def test_parents_get_their_sign_in_details_by_mail_together(office, places, school, mailoutbox):
    from apps.settings.models import SchoolSMTPSettings

    send(office, STUDENTS, as_rows(sample(office, STUDENTS, "csv"), StudentImportMixin.import_columns, CHILDREN, "csv"), save=True)
    ids = [one.user_id for one in Guardian.objects.all()]
    share = "/api/v1/access-control/login-permission/bulk-share/"
    SchoolSMTPSettings.objects.create(school=school, name="Main", host="127.0.0.1", from_email="s@example.com", is_active=True)
    answer = office.post(share, {"ids": ids}, format="json").data
    assert answer["sent"] == 1 and answer["next"] is None
    assert [one["name"] for one in answer["left_out"]] == ["Imran Khan"] and "no email" in answer["left_out"][0]["problem"]
