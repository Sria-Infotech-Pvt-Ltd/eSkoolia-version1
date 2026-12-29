"""Many students from one spreadsheet, enrolled exactly as the enrolment form does it."""
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.bulk_import import BulkImportMixin, Column
from apps.core.models import AcademicYear, Class, Section

from .models import Guardian, Student, StudentCategory

GUARDIAN = {"guardian_name": "full_name", "guardian_relation": "relation", "guardian_phone": "phone",
            "guardian_email": "email", "guardian_occupation": "occupation"}


class StudentImportMixin(BulkImportMixin):
    import_filename = "students-to-import"
    import_unique = (("admission_no",), ("current_class", "current_section", "roll_no"),
                     ("first_name", "last_name", "date_of_birth", "guardian_phone"))
    import_columns = (
        Column("admission_no", "Admission No", False, "ADM2026001", hint="Leave empty to get the next number"),
        Column("roll_no", "Roll No", False, "12", hint="Leave empty to get the next number in the section"),
        Column("first_name", "First Name", True, "Asha"),
        Column("last_name", "Last Name", True, "Reddy"),
        Column("date_of_birth", "Date of Birth", True, "25-06-2019", "date", hint="The age must suit the class"),
        Column("gender", "Gender", True, "Female", choices="Gender"),
        Column("academic_year", "Academic Year", False, "2026-2027", choices="Academic Year", hint="Leave empty for the current year"),
        Column("current_class", "Class", True, "Grade 2", choices="Class"),
        Column("current_section", "Section", True, "A", choices="Section"),
        Column("category", "Category", False, "General", choices="Category"),
        Column("phone", "Student Mobile", False, "9876543210", hint="Leave empty to use the parent's mobile"),
        Column("email", "Student Email", False, "asha@example.com"),
        Column("blood_group", "Blood Group", False, "O+"),
        Column("address_line", "Address", False, "12 Lake Road"),
        Column("city", "City", False, "Hyderabad"),
        Column("district", "District", False, "Hyderabad"),
        Column("state", "State", False, "Telangana"),
        Column("pincode", "Pincode", False, "500001"),
        Column("guardian_name", "Parent Name", True, "Ravi Reddy"),
        Column("guardian_relation", "Parent Relation", True, "Father"),
        Column("guardian_phone", "Parent Mobile", True, "9876543211", hint="The parent signs in with this number"),
        Column("guardian_email", "Parent Email", False, "ravi@example.com"),
        Column("guardian_occupation", "Parent Occupation", False, "Farmer"),
    )

    def import_lists(self):
        school = self.request.user.school_id
        self._years = {y.name: y for y in AcademicYear.objects.filter(school_id=school).order_by("-start_date")}
        self._year = next((y for y in self._years.values() if y.is_current), None)
        self._classes = {c.name: c.pk for c in Class.objects.filter(school_id=school)}
        self._sections = {(s.school_class_id, s.name): s.pk for s in Section.objects.filter(school_class__school_id=school)}
        self._categories = {c.name: c.pk for c in StudentCategory.objects.filter(school_id=school)}
        return {
            "Gender": [label for _, label in Student.GENDER_CHOICES if label != "Other"],
            "Academic Year": list(self._years), "Class": list(self._classes),
            "Section": sorted({name for _, name in self._sections}), "Category": list(self._categories),
        }

    def import_row(self, row, save):
        school = self.request.user.school_id
        class_id = self._classes[row["current_class"]]
        section_id = self._sections.get((class_id, row["current_section"]))
        if section_id is None:
            raise ValidationError(f"{row['current_class']} has no section {row['current_section']}.")
        year = self._years.get(row["academic_year"]) or self._year
        if year is None:
            raise ValidationError("Set the current academic year first, in Academics, Foundation.")
        # Sending the same list twice must not enrol everyone twice.
        if Student.objects.filter(
            school_id=school, first_name__iexact=row["first_name"], last_name__iexact=row["last_name"],
            date_of_birth=row["date_of_birth"], is_deleted=False,
        ).exists():
            raise ValidationError("A student with this name and date of birth is already in the school.")

        data = {key: value for key, value in row.items() if key not in GUARDIAN and value}
        data.update(
            gender=row["gender"].lower(), academic_year=year.pk, current_class=class_id, current_section=section_id,
            admission_no=row["admission_no"] or self.free_admission_no(), phone=row["phone"] or row["guardian_phone"],
            status="active", guardians=[{"new": {name: row[key] for key, name in GUARDIAN.items()}, "is_primary": True}],
        )
        if row["category"]:
            data["category"] = self._categories[row["category"]]
        refused = self._validate_with_model_form(data)
        if refused is not None:
            raise ValidationError(refused.data["field_errors"])
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        if not save:
            serializer.save(school_id=school)
            return None, []
        self.perform_create(serializer)
        Student.objects.filter(pk=serializer.instance.pk).update(imported_at=timezone.now())
        login = self._enrollment_credentials.get("parent")
        parent = Guardian.objects.filter(pk=serializer.instance.guardian_id).first()
        return ({"name": parent.full_name, **login} if login and parent else None), list(self._login_notes)
