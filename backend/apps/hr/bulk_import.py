"""Many staff members from one spreadsheet, saved exactly as onboarding does it."""
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.access_control.models import PortalType, Role
from apps.core.bulk_import import BulkImportMixin, Column

from .models import Department, Designation, Staff


class StaffImportMixin(BulkImportMixin):
    import_filename = "staff-to-import"
    import_unique = (("staff_no",), ("email",), ("bank_account_no",))
    import_columns = (
        Column("staff_no", "Staff No", False, "20260015", hint="Leave empty to get the next number"),
        Column("first_name", "First Name", True, "Ravi"),
        Column("last_name", "Last Name", True, "Kumar"),
        Column("email", "Email", True, "ravi@example.com", hint="The person signs in with this email"),
        Column("phone", "Mobile", True, "9876543210"),
        Column("gender", "Gender", True, "Male", choices="Gender"),
        Column("date_of_birth", "Date of Birth", True, "14-08-1990", "date"),
        Column("role", "Role", True, "Teacher", choices="Role", hint="Decides what the person can open"),
        Column("department", "Department", True, "Academics", choices="Department"),
        Column("designation", "Designation", True, "Senior Teacher", choices="Designation"),
        Column("join_date", "Joining Date", True, "01-06-2026", "date"),
        Column("contract_type", "Contract", True, "Permanent", choices="Contract"),
        Column("basic_salary", "Basic Salary", True, "25000"),
        Column("current_address", "Current Address", True, "12 Lake Road, Hyderabad"),
        Column("permanent_address", "Permanent Address", False, "12 Lake Road, Hyderabad", hint="Leave empty if it is the same"),
        Column("qualification", "Qualification", False, "B.Ed"),
        Column("blood_group", "Blood Group", False, "O+"),
        Column("emergency_mobile", "Emergency Mobile", False, "9876543211"),
        Column("bank_account_name", "Account Holder Name", True, "Ravi Kumar"),
        Column("bank_account_no", "Bank Account No", True, "123456789012"),
        Column("bank_name", "Bank Name", True, "State Bank of India"),
        Column("bank_branch", "Bank Branch", True, "Kukatpally"),
        Column("ifsc_code", "IFSC Code", True, "SBIN0001234"),
    )

    def import_lists(self):
        school = self.request.user.school_id
        self._designations = {}
        for item in Designation.objects.filter(school_id=school, is_active=True):
            self._designations.setdefault(item.name, []).append(item)
        self._places = {
            "role": {r.name: r.pk for r in Role.objects.filter(school_id=school, is_active=True).exclude(
                portal_type__in=(PortalType.PARENT, PortalType.STUDENT))},
            "department": {d.name: d.pk for d in Department.objects.filter(school_id=school, is_active=True)},
        }
        return {
            "Gender": [label for _, label in Staff.GENDER_CHOICES], "Contract": [label for _, label in Staff.CONTRACT_CHOICES],
            "Role": list(self._places["role"]), "Department": list(self._places["department"]), "Designation": list(self._designations),
        }

    def import_row(self, row, save):
        school = self.request.user.school
        if Staff.objects.filter(school=school, email__iexact=row["email"]).exists():
            raise ValidationError("A staff member with this email is already in the school.")
        data = {key: value for key, value in row.items() if value}
        for key, ids in self._places.items():
            data[key] = ids[row[key]]
        # The same job title may exist in two departments: the one of this department first.
        titles = self._designations[row["designation"]]
        data["designation"] = next((t for t in titles if t.department_id == data["department"]), titles[0]).pk
        data.update(
            gender=row["gender"].lower(), contract_type=row["contract_type"].lower(), email=row["email"].lower(), status="active",
            basic_salary=row["basic_salary"].replace(",", ""), permanent_address=row["permanent_address"] or row["current_address"],
            staff_no=row["staff_no"] or self._generate_staff_no(school, join_date_value=row["join_date"]),
        )
        serializer = self.get_serializer(data=data, context={**self.get_serializer_context(), "papers_later": True})
        serializer.is_valid(raise_exception=True)
        staff = self.save_new_staff(serializer)
        Staff.objects.filter(pk=staff.pk).update(imported_at=timezone.now())
        return ({"name": str(staff), **self._staff_creds} if save and self._staff_creds else None), []
