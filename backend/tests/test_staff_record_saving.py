"""Nothing on a staff record is lost: one box is saved alone, emptied, or sent the way each form sends it."""
import pytest
from rest_framework.test import APIClient

from apps.access_control.models import Permission, Role, RolePermission, UserRole
from apps.hr.models import Department, Designation, Staff
from apps.tenancy.models import School
from apps.users.models import User

pytestmark = pytest.mark.django_db

PAY = {"hra": "4500", "da": "1500", "travel_allowance": "900", "medical_allowance": "600", "special_allowance": "1200",
       "custom_earnings": [{"label": "Festival Bonus", "amount": "500"}], "custom_deductions": [{"label": "Canteen", "amount": "200"}]}


@pytest.fixture
def staff():
    school = School.objects.create(name="Saving School", code="SAVE")
    department = Department.objects.create(school=school, name="Office")
    member = Staff.objects.create(
        school=school, staff_no="S1", first_name="Asha", last_name="Rao", phone="9876500001", email="asha@school.example.com",
        gender="female", date_of_birth="1990-05-04", join_date="2022-06-01", basic_salary="30000", department=department,
        designation=Designation.objects.create(school=school, name="Clerk", department=department),
        current_address="12 Lake Road", permanent_address="12 Lake Road", role=Role.objects.create(school=school, name="Clerk"),
        fathers_name="Mohan Rao", mothers_name="Leela Rao", marital_status="married", contract_type="permanent", qualification="B.Com",
        emergency_mobile="9876500003", bank_account_name="Asha Rao", bank_account_no="123456789012", bank_name="State Bank",
        bank_branch="Pune Camp", bank_mobile_no="9876500001", other_document=["signature.png"],
        custom_field={**PAY, "official_email": "asha@school.example.com", "personal_email": "asha@home.example.com",
                      "city": "Pune", "state": "Maharashtra", "current_pin": "411001", "whatsapp": "9876500002", "pan": "ABCPE1234F"},
    )
    return member


def client(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


@pytest.fixture
def office(staff):
    return client(User.objects.create_superuser("office", "office@example.com", "x12345678", school=staff.school))


def save(api, staff, **data):
    answer = api.patch(f"/api/v1/hr/staff/{staff.pk}/", data, format="json")
    assert answer.status_code == 200, answer.data
    return api.get(f"/api/v1/hr/staff/{staff.pk}/").data


def test_saving_one_box_keeps_the_pay_and_every_other_answer(office, staff):
    before = office.get(f"/api/v1/hr/staff/{staff.pk}/").data
    after = save(office, staff, phone="9876500009")
    assert after["phone"] == "9876500009"
    for name in (*PAY, "pan", "city", "state", "current_pin", "whatsapp", "personal_email", "official_email", "email"):
        assert after[name] == before[name], name


def test_the_figure_typed_in_the_edit_form_wins_over_the_one_it_loaded(office, staff):
    after = save(office, staff, hra="4500", hra_input="5000", basic_salary_input="30000", current_city="Pune", city="Nagpur")
    assert (after["hra"], after["city"], after["current_city"]) == ("5000", "Nagpur", "Nagpur")
    staff.refresh_from_db()
    assert staff.custom_field["hra"] == "5000"
    assert not [name for name in staff.custom_field if name.endswith("_input")]


@pytest.mark.parametrize("name", ["city", "state", "current_pin", "whatsapp", "personal_email", "pan", "hra"])
def test_an_emptied_box_stays_empty(office, staff, name):
    assert save(office, staff, **{name: ""})[name] == ""


def test_changing_the_official_email_changes_it_everywhere(office, staff):
    after = save(office, staff, official_email="new@school.example.com")
    staff.refresh_from_db()
    assert after["email"] == after["official_email"] == staff.email == "new@school.example.com"
    after = save(office, staff, email="second@school.example.com")  # the short form knows only `email`
    assert after["official_email"] == "second@school.example.com"
    save(office, staff, official_email="")
    staff.refresh_from_db()
    assert staff.email == "asha@home.example.com"


def test_someone_who_cannot_see_private_details_cannot_blank_or_read_them(staff):
    clerk = User.objects.create_user("clerk", "clerk@example.com", "x12345678", school=staff.school)
    role = Role.objects.create(school=staff.school, name="Directory Clerk", portal_type="admin")
    for code in ("view", "edit"):
        code = f"human_resource.staff.{code}"
        RolePermission.objects.create(role=role, permission=Permission.objects.get_or_create(code=code, defaults={"name": code, "module": "x"})[0])
    UserRole.objects.create(user=clerk, role=role)
    staff.custom_field["hra_input"] = "4500"  # stored by an earlier version
    staff.save()

    api = client(clerk)
    seen = api.get(f"/api/v1/hr/staff/{staff.pk}/").data
    assert seen["private_hidden"] and not seen["hra"] and "hra_input" not in seen and "hra_input" not in seen["custom_field"]
    answer = api.patch(f"/api/v1/hr/staff/{staff.pk}/", {
        "phone": "9876500009", "hra": "", "hra_input": "", "pan": "", "city": "", "email": "", "personal_email": "",
        "official_email": "asha@school.example.com", "basic_salary": 0,
    }, format="json")
    assert answer.status_code == 200, answer.data
    staff.refresh_from_db()
    assert staff.phone == "9876500009" and staff.basic_salary == 30000
    for name in ("hra", "pan", "city", "personal_email"):
        assert staff.custom_field[name], name


def test_a_department_can_be_switched_off_either_way(office, staff):
    url = f"/api/v1/hr/departments/{staff.department_id}/"
    assert office.patch(url, {"is_active": False}, format="json").status_code == 200
    seen = office.get(url).data
    assert (seen["is_active"], seen["status"]) == (False, "inactive")


def test_an_older_record_with_a_gap_can_still_be_edited_but_a_needed_box_cannot_be_emptied(office, staff):
    Staff.objects.filter(pk=staff.pk).update(bank_branch="", permanent_address="")
    assert save(office, staff, phone="9876500010")["phone"] == "9876500010"
    refused = office.patch(f"/api/v1/hr/staff/{staff.pk}/", {"bank_account_no": "", "first_name": "Usha"}, format="json")
    assert refused.status_code == 400 and "bank_account_no" in str(refused.data)
    staff.refresh_from_db()
    assert staff.bank_account_no == "123456789012" and staff.first_name == "Asha"


def test_someone_imported_without_a_salary_can_be_edited_and_allowances_keep_their_limits(office, staff):
    Staff.objects.filter(pk=staff.pk).update(basic_salary=0)
    assert save(office, staff, phone="9876500011")["hra"] == "4500"
    assert office.patch(f"/api/v1/hr/staff/{staff.pk}/", {"basic_salary": "0"}, format="json").status_code == 400
    refused = office.patch(f"/api/v1/hr/staff/{staff.pk}/", {"basic_salary": "30000", "hra": "15001"}, format="json")
    assert refused.status_code == 400 and "50% of Basic Salary (max ₹15,000)" in str(refused.data)
    assert save(office, staff, basic_salary="30000", hra="15000")["hra"] == "15000"
