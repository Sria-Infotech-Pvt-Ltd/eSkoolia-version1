"""The School setup page: what is ready, what comes next, and which records need correcting.

Nothing here is ticked by hand. Every step reads the school's own records, so the page is right
whoever did the work and stays right when something is deleted later.
"""
from django.db.models import Count, Exists, F, OuterRef, Q
from rest_framework import permissions
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.academics.models import ClassRoutineSlot, ClassSubjectAssignment, ClassSubjectEntry, ClassTeacherAssignment
from apps.access_control.models import Role
from apps.access_control.permission_classes import user_may
from apps.fees.models import FeeAssignment, FeesType
from apps.hr.models import Department, Designation, LeaveType, Staff
from apps.library.models import Book
from apps.settings.models import SchoolSMTPSettings
from apps.students.families import doubles
from apps.students.models import Student
from apps.students.papers import files_pending
from apps.tenancy.models import SchoolTenant
from apps.transport.models import TransportRoute

from .models import AcademicYear, Class, Holiday, Section

NAMED = 50  # people listed by name under one check


def _many(number, one, more=None):
    return f"{number} {one if number == 1 else more or one + 's'}"


class SetupGuide:
    def __init__(self, request):
        self.request, self.school = request, request.user.school_id
        self.year = AcademicYear.objects.filter(school_id=self.school, is_current=True).first()
        self.classes = Class.objects.filter(school_id=self.school)
        self.sections = Section.objects.filter(school_class__school_id=self.school)
        self.students = Student.objects.filter(school_id=self.school, is_active=True, is_disabled=False, is_deleted=False)
        self.staff = Staff.objects.filter(school_id=self.school, status=Staff.STATUS_ACTIVE)

    # -- steps -------------------------------------------------------------------------------------
    def _step(self, key, title, why, href, code, have, left="", optional=False, bulk=None):
        """`have` says what is there, `left` what is still missing. Ready = something is there and nothing is missing."""
        return {"key": key, "title": title, "why": why, "href": href, "may": user_may(self.request, code), "done": bool(have) and not left,
                "have": have or "", "left": left, "optional": optional, "import": bulk}

    def _sections_without(self, model, **wanted):
        """Sections with no row of `model` this year. A row for the whole class counts for each of its sections."""
        rows = model.objects.filter(school_id=self.school, active_status=True, school_class=OuterRef("school_class"), **wanted)
        rows = rows.filter(Q(academic_year=self.year) | Q(academic_year__isnull=True)).filter(Q(section=OuterRef("pk")) | Q(section__isnull=True))
        return self.sections.exclude(Exists(rows)).count()

    def steps(self):
        info = SchoolTenant.objects.filter(school_id=self.school).first()
        blank = [label for name, label in (("campus_address", "address"), ("school_phone", "phone"), ("school_email", "e-mail"), ("logo_url", "logo"))
                 if not getattr(info, name, None)]
        classes, sections = self.classes.count(), self.sections.count()
        no_section = self.classes.filter(sections__isnull=True).count()
        no_subject = self.classes.exclude(Exists(ClassSubjectEntry.objects.filter(school_class=OuterRef("pk"), active_status=True))).count()
        roles = Role.objects.filter(school_id=self.school).count()
        departments = Department.objects.filter(school_id=self.school).count()
        designations = Designation.objects.filter(school_id=self.school).count()
        staff, students = self.staff.count(), self.students.count()
        fee_types = FeesType.objects.filter(academic_year=self.year, is_deleted=False).count() if self.year else 0
        charged = FeeAssignment.objects.filter(student=OuterRef("pk"), academic_year=self.year)
        no_fee = self.students.exclude(Exists(charged)).count()
        no_teacher = self._sections_without(ClassTeacherAssignment)
        no_subject_teacher = self._sections_without(ClassSubjectAssignment, teacher__isnull=False)
        no_timetable = self._sections_without(ClassRoutineSlot)
        mail = SchoolSMTPSettings.objects.filter(school_id=self.school, is_active=True).first()

        def covered(missing, what):
            """For things every section needs: how many have it, and how many do not."""
            return (f"{_many(sections - missing, 'section')} ready" if sections > missing else "",
                    f"{_many(missing, 'section')} without {what}" if missing and missing < sections else "")

        step = self._step
        return [
            {"title": "The school", "steps": [
                step("info", "School details", "The name, address and logo are printed on receipts, certificates and forms.", "/settings/school-info",
                     "settings.school_info.view", "Saved" if len(blank) < 4 else "", f"Still empty: {', '.join(blank)}" if blank and len(blank) < 4 else ""),
                step("year", "Academic year", "Classes, fees and marks belong to a year. One year must be the current one.", "/academics/core-setup?step=1",
                     "academics.core_setup.view", self.year.name if self.year else ""),
                step("classes", "Classes", "Add every class from Nursery to the highest one together.", "/academics/core-setup?step=2",
                     "academics.core_setup.view", _many(classes, "class", "classes") if classes else ""),
                step("sections", "Sections", "Each class needs at least one section, with the number of seats.", "/academics/core-setup?step=3",
                     "academics.core_setup.view", _many(sections, "section") if sections else "",
                     f"{_many(no_section, 'class', 'classes')} without a section" if sections and no_section else ""),
                step("subjects", "Subjects", "One subject can be added to many classes at once.", "/academics/core-setup?step=4", "academics.core_setup.view",
                     f"{_many(classes - no_subject, 'class', 'classes')} ready" if classes > no_subject else "",
                     f"{_many(no_subject, 'class', 'classes')} without subjects" if no_subject and no_subject < classes else ""),
                step("mail", "E-mail", "Sign-in details, receipts and notices are sent from the school's own mailbox.", "/settings/smtp",
                     "settings.smtp.view", mail.from_email if mail else ""),
            ]},
            {"title": "Staff", "steps": [
                step("roles", "Roles", "A role decides which pages a person can open.", "/roles", "access_control.role.manage", _many(roles, "role") if roles else ""),
                step("departments", "Departments and designations", "These fill the lists in the staff form and the staff Excel file.", "/hr/setup",
                     "human_resource.departments.view",
                     f"{_many(departments, 'department')}, {_many(designations, 'designation')}" if departments and designations else "",
                     "" if bool(departments) == bool(designations) else "Both are needed"),
                step("staff", "Staff", "Fill in the Excel file for everyone at once, or add one person at a time.", "/hr/directory",
                     "human_resource.staff.view", f"{staff} staff" if staff else "", bulk="staff" if user_may(self.request, "human_resource.staff.add") else None),
                step("class_teachers", "Class teachers", "The class teacher takes attendance and hears from the parents.", "/academics/staff-workspace",
                     "academics.assign_class_teacher.view", *covered(no_teacher, "a class teacher")),
                step("subject_teachers", "Subject teachers", "Teachers can give homework and marks only for what they teach.", "/academics/staff-workspace",
                     "academics.assign_subject.view", *covered(no_subject_teacher, "subject teachers")),
            ]},
            {"title": "Students and parents", "steps": [
                step("students", "Students and parents", "Fill in the Excel file for a whole class or school. Parents get their login, and brothers and sisters share one.",
                     "/students/list", "student_info.student_list.view", _many(students, "student") if students else "",
                     bulk="students" if user_may(self.request, "student_info.add_student.add") else None),
            ]},
            {"title": "Fees", "steps": [
                step("fee_types", "Fee structure", "Fee groups, fee types and amounts for this year.", "/fees/configuration", "fees.fees_type.view",
                     _many(fee_types, "fee type") if fee_types else ""),
                step("fees_given", "Fees for each student", "Dues, reminders and receipts start once a student has fees.", "/fees/fee-assignment", "fees.fees_master.view",
                     f"{_many(students - no_fee, 'student')} ready" if students > no_fee else "",
                     f"{_many(no_fee, 'student')} without fees this year" if no_fee and no_fee < students else ""),
            ]},
            {"title": "Daily work", "steps": [
                step("timetable", "Timetable", "Parents and teachers see it in their own pages.", "/academics/timetable", "academics.class_routine.view",
                     *covered(no_timetable, "a timetable")),
                step("holidays", "Holidays", "Attendance and leave skip these days.", "/settings/holidays", "settings.holidays.view",
                     self._count(Holiday, "holiday", is_day_off=True)),
                step("leave", "Leave types", "Staff can ask for leave once the types and days are set.", "/settings/leave-policy", "settings.leave_policy.view",
                     self._count(LeaveType, "leave type")),
                step("transport", "Bus routes", "Only if the school runs buses.", "/transport/routes", "transport.route.view",
                     self._count(TransportRoute, "route"), optional=True),
                step("library", "Library books", "Only if the school has a library. Books can be imported there too.", "/library/catalogue", "library.books.view",
                     self._count(Book, "book"), optional=True),
            ]},
        ]

    def _count(self, model, one, **only):
        number = model.objects.filter(school_id=self.school, **only).count()
        return _many(number, one) if number else ""

    # -- records to correct ------------------------------------------------------------------------
    def _check(self, key, title, why, rows, href, code, label):
        may = user_may(self.request, code)
        named = [{"id": one.pk, "name": label(one), "href": href(one)} for one in rows[:NAMED]] if may else []
        total = rows.count()
        return {"key": key, "title": title, "why": why, "count": total, "people": named}

    def checks(self):
        def student(key, title, why, rows):
            rows = rows.select_related("current_class", "current_section").order_by("first_name", "id")
            return self._check(key, title, why, rows, lambda s: f"/students/add?mode=edit&id={s.pk}", "student_info.student_list.view",
                               lambda s: " ".join(filter(None, (s.first_name, s.last_name, f"({s.current_class.name} {getattr(s.current_section, 'name', '')})".replace(" )", ")") if s.current_class else ""))))

        def person(key, title, why, rows):
            return self._check(key, title, why, rows.order_by("first_name", "id"), lambda s: f"/hr/onboard?staff_id={s.pk}", "human_resource.staff.view",
                               lambda s: f"{s.first_name} {s.last_name} ({s.staff_no})")

        def again(rows, *fields):
            """Rows that share these fields with another of the same rows."""
            twins = rows.filter(**{name: OuterRef(name) for name in fields}).exclude(pk=OuterRef("pk"))
            return rows.filter(Exists(twins))

        students, staff = self.students, self.staff
        full = self.sections.annotate(sitting=Count("students", filter=Q(students__in=students.values("pk")))).filter(sitting__gt=F("capacity"))
        found = [
            student("twice", "Students who may be entered twice", "Same name and date of birth.",
                    again(students.filter(date_of_birth__isnull=False), "first_name", "last_name", "date_of_birth")),
            student("no_place", "Students without a class or section", "They are missing from attendance, timetable and marks.",
                    students.filter(Q(current_class__isnull=True) | Q(current_section__isnull=True))),
            student("roll_twice", "Same roll number twice in a section", "Marks and attendance lists get mixed up.",
                    again(students.exclude(roll_no="").filter(current_section__isnull=False), "current_section", "roll_no")),
            student("no_parent", "Students without a parent", "Nobody gets the notices or the fee reminders.", students.filter(guardian__isnull=True)),
            student("no_login", "Parents who cannot sign in yet", "The parent has no login.", students.filter(guardian__isnull=False, guardian__user__isnull=True)),
            student("no_mail", "Parents without an e-mail", "Sign-in details and receipts cannot be mailed to them.",
                    students.filter(guardian__isnull=False, guardian__email="")),
            student("files", "Imported students waiting for files", "A photo or a required document is missing.", files_pending(students)),
            person("staff_login", "Staff who cannot sign in", "No login is linked to them. That is fine for people who do not use the app.", staff.filter(user__isnull=True)),
            person("staff_role", "Staff without a role", "They see no pages after signing in.", staff.filter(role__isnull=True)),
            person("staff_place", "Staff without a department or designation", "Leave approval and reports need both.",
                   staff.filter(Q(department__isnull=True) | Q(designation__isnull=True))),
            person("staff_twice", "Staff who may be entered twice", "Same mobile number.", again(staff.exclude(phone=""), "phone")),
            self._check("full", "Sections with too many students", "More students than seats.", full.select_related("school_class").order_by("school_class__numeric_order", "name"),
                        lambda s: "/academics/core-setup?step=3", "academics.core_setup.view", lambda s: f"{s.school_class.name} {s.name}: {s.sitting} students, {s.capacity} seats"),
        ]
        pairs = [(keep, extra) for keep, extras in doubles(self.request.user.school) for extra in extras]
        may = user_may(self.request, "student_info.student_list.view")
        found.append({
            "key": "parents_twice", "title": "Parents entered twice", "why": "The same parent needs two logins to see all the children.", "count": len(pairs),
            "people": [{"id": extra.pk, "name": f"{extra.full_name} ({extra.phone})", "href": f"/students/list?search={extra.phone}"} for _, extra in pairs[:NAMED]] if may else [],
        })
        return [one for one in found if one["count"]]


class SetupGuideView(APIView):
    """GET /api/v1/core/setup-guide/ (?brief=1 leaves out the record checks, for the note on the home page)."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if not user_may(request, "settings.school_info.view"):
            self.permission_denied(request, message="You do not have permission to see the school setup.")
        if not request.user.school_id:
            raise ValidationError({"school": "Your account is not linked to a school."})
        guide = SetupGuide(request)
        parts = guide.steps()
        needed = [step for part in parts for step in part["steps"] if not step["optional"]]
        # What has not been started comes before what only lacks a detail, such as the logo.
        waiting = next((step for step in needed if not step["have"]), None) or next((step for step in needed if not step["done"]), None)
        answer = {"parts": parts, "done": sum(step["done"] for step in needed), "total": len(needed), "next": waiting["key"] if waiting else None}
        if request.query_params.get("brief") != "1":
            answer["checks"] = guide.checks()
        return Response(answer)
