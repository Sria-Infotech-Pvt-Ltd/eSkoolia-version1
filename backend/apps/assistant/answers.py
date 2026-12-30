"""Answers to everyday questions, worked out from the school's records without any outside service.

"who is absent today", "fees collected this month", "attendance of Ravi Kumar", "my classes today", "next holiday".
Everyone gets only what their own pages already show them: the office by permission, teachers their classes,
parents their children.
"""
import re
from collections import Counter
from datetime import timedelta
from decimal import Decimal

from django.db.models import Count, F, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from apps.attendance.rates import attended_percent, count_types
from apps.core.models import AcademicYear, Class, Section

SHOWN = 12  # names in one answer
FILLER = set("""came come present were was a about active all an and any are at attendance absent absence absentees balance be can child children class collected collection
could days detail details did do does doing due dues exam exams fee fees find for from full get give grade grades has have he her his homework how i in info
information is it kid late left list look many mark marks me month much my name next now number of on out overdue paid parent pending performance performing please
pay progress report result results school score scores search section show so status student students summary tell that the their there this timetable to today tomorrow total up upcoming
us was week were what when which who whose will with year yesterday you your s""".split())


class Answer:
    def __init__(self, text, *pages, student=None):
        self.text, self.pages, self.student = text, list(pages), student

    def data(self):
        return {"reply": self.text, "pages": self.pages, "student_id": self.student}


def rupees(amount):
    whole, _, paise = f"{Decimal(amount):.2f}".partition(".")
    head, tail, groups = whole[:-3], whole[-3:], []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return "\u20b9" + ",".join([*groups, tail]) + (f".{paise}" if paise != "00" else "")


def plural(number, one, many=None):
    return f"{number} {one if number == 1 else many or one + 's'}"


def day_name(day, today):
    words = {today: "today", today + timedelta(days=1): "tomorrow", today - timedelta(days=1): "yesterday"}
    return words.get(day) or f"on {day:%A}, {day.day} {day:%B}"


def full_name(person):
    return f"{person.first_name} {person.last_name}".strip()


def where(student):
    return " ".join(part for part in (student.current_class.name if student.current_class_id else "", student.current_section.name if student.current_section_id else "") if part)


def listed(names, total=None):
    total = len(names) if total is None else total
    return "\n".join(f"\u2022 {name}" for name in names[:SHOWN]) + (f"\nand {total - SHOWN} more." if total > SHOWN else "")


class Assistant:
    def __init__(self, user, question):
        self.user, self.school = user, user.school_id
        self.q = " ".join(re.sub(r"[^\w\s\-./&]", " ", question.lower().replace("'s ", " ").replace("\u2019s ", " ")).split())[:200]
        self.portal = user.resolve_portal_type()
        self.today = timezone.localdate()
        self._year = False
        self.about_money = False

    # -- small helpers -----------------------------------------------------------------------------
    def has(self, pattern):
        return re.search(rf"\b(?:{pattern})\b", self.q) is not None

    def may(self, *codes):
        return any(self.user.has_permission_code(code) for code in codes)

    @property
    def family(self):
        return self.portal in ("parent", "student")

    @property
    def year(self):
        if self._year is False:
            years = AcademicYear.objects.filter(school_id=self.school)
            self._year = years.filter(is_current=True).first() or years.order_by("-start_date").first()
        return self._year

    def period(self, usual="today"):
        """(first day, last day, words) of the time asked about."""
        today, first = self.today, self.today.replace(day=1)
        start = self.year.start_date if self.year else today.replace(month=1, day=1)
        known = {
            "yesterday": (today - timedelta(days=1), today - timedelta(days=1), "yesterday"),
            "week": (today - timedelta(days=today.weekday()), today, "this week"),
            "last month": ((first - timedelta(days=1)).replace(day=1), first - timedelta(days=1), f"in {first - timedelta(days=1):%B}"),
            "month": (first, today, "this month"), "year": (start, today, "this academic year"), "today": (today, today, "today"),
        }
        for word in ("yesterday", "last month", "week", "month", "year", "today"):
            if self.has(word):
                return known[word]
        return known[usual]

    def section_asked(self):
        """(class, section) named in the question: "grade 5 a", "class 5", "5a", "lkg b"."""
        for grade in sorted(Class.objects.filter(school_id=self.school), key=lambda c: -len(c.name)):
            name = grade.name.lower()
            number = re.search(r"(\d+)$", name)
            forms = [re.escape(name)] + ([rf"(?:class|grade|std|standard)\s*{number[1]}", rf"{number[1]}(?=\s*-?\s*[a-z]\b)"] if number else [])
            found = re.search(rf"\b(?:{'|'.join(forms)})(?:\s*-?\s*(?:section\s+)?([a-z]))?\b", self.q)
            if found:
                section = Section.objects.filter(school_class=grade, name__iexact=found[1]).first() if found[1] else None
                return grade, section
        return None, None

    def scope(self):
        """The students this person may ask about."""
        from apps.students.models import Student

        rows = Student.objects.filter(school_id=self.school, status="active").select_related("current_class", "current_section")
        if self.portal == "parent":
            return rows.filter(guardian__user=self.user)
        if self.portal == "student":
            return rows.filter(user=self.user)
        if self.may("student_info.student_list.view") or self.about_money:  # the fee desk finds any student by name
            return rows
        if self.portal == "teacher":
            from apps.teacher_portal.utils import get_student_view_scope

            mine = Q(pk__in=[])
            for grade, section in get_student_view_scope(self.user):
                mine |= Q(current_class_id=grade, current_section_id=section)
            return rows.filter(mine)
        return rows.none()

    def named(self):
        """The words that could be a name, once the question itself is taken away."""
        grade, _section = self.section_asked()
        skip = set(grade.name.lower().split()) if grade else set()
        return [w for w in re.split(r"[\s/]+", self.q) if w and w not in FILLER and w not in skip and not (grade and len(w) <= 2)]

    def children(self):
        """One child or several for a parent; the student named for everyone else."""
        rows, words = self.scope(), self.named()
        for word in words:
            rows = rows.filter(Q(first_name__icontains=word) | Q(last_name__icontains=word) | Q(admission_no__iexact=word))
        if self.family:
            found = list(rows) if words else []
            return found or list(self.scope().order_by("current_class_id"))
        if not words:
            return []
        grade, section = self.section_asked()
        if grade:
            rows = rows.filter(current_class=grade, **({"current_section": section} if section else {}))
        return list(rows.order_by("first_name", "last_name")[:SHOWN + 1])

    def about(self, tell, *pages):
        """`tell(student)` for the child asked about, or the question which one is meant."""
        found = self.children()
        if not found:
            if self.named() and not self.family:
                return Answer(f"I could not find a student called \"{' '.join(self.named())}\" among the students you can see.")
            return None
        if self.family:
            return Answer("\n\n".join(f"**{s.first_name}**: {tell(s)}" for s in found), *pages)
        if len(found) > 1:
            return Answer("More than one student fits. Add the class or the full name:\n" + listed([f"{full_name(s)}, {where(s)}" for s in found]))
        return Answer(f"**{full_name(found[0])}** ({where(found[0])}): {tell(found[0])}", *pages, student=found[0].pk)

    # -- one student -------------------------------------------------------------------------------
    def attendance_line(self, student):
        from apps.attendance.models import StudentAttendance

        rows = StudentAttendance.objects.filter(student=student, attendance_date__lte=self.today)
        if self.year:
            rows = rows.filter(attendance_date__gte=self.year.start_date)
        counts = rows.aggregate(**count_types())
        percent = attended_percent(**counts)
        if percent is None:
            return "no attendance is marked this year yet."
        now = rows.filter(attendance_date=self.today).first()
        last = rows.filter(attendance_type="A").order_by("-attendance_date").first()
        parts = [f"attended {percent}% this year, absent {plural(counts['absent'], 'day')} and late {plural(counts['late'], 'day')}."]
        parts.append(f"Today: {now.get_attendance_type_display().lower()}." if now else "Today is not marked yet.")
        if last and last.attendance_date != self.today:
            parts.append(f"Last absent {day_name(last.attendance_date, self.today)}.")
        return " ".join(parts)

    def fee_line(self, student):
        from apps.fees.models import FeeAssignment, Payment

        paid = dict(Payment.objects.filter(student=student, status="posted").order_by().values("assignment_id").annotate(t=Sum("amount_paid")).values_list("assignment_id", "t"))
        late, coming = Decimal(0), []
        for fee in FeeAssignment.objects.filter(student=student).select_related("fees_type").order_by("due_date"):
            left = fee.amount - fee.discount_amount - fee.concession_amount - paid.get(fee.pk, Decimal(0))
            if left <= 0:
                continue
            if fee.due_date < self.today:
                late += left
            else:
                coming.append((fee.due_date, fee.fees_type.name, left))
        parts = [f"{rupees(late)} is past its due date." if late else "nothing is overdue."]
        if coming:
            day = coming[0][0]
            parts.append(f"Next: {rupees(sum(c[2] for c in coming if c[0] == day))} due {day_name(day, self.today)} ({', '.join(c[1] for c in coming if c[0] == day)}).")
        last = Payment.objects.filter(student=student, status="posted").order_by("-paid_at").first()
        if last:
            parts.append(f"Last payment: {rupees(last.amount_paid)} on {timezone.localtime(last.paid_at):%d %B %Y} for {last.paid_for}.")
        return " ".join(parts)

    def marks_line(self, student):
        from apps.exams.marks import results_of

        rows = results_of(student, published_only=self.family)
        if not rows:
            return "no exam results yet."
        term = rows[0]["term"]
        sat = [r for r in rows if r["term"] == term and r["full_marks"] and not r["absent"]]
        missed = [r["subject"] for r in rows if r["term"] == term and r["absent"]]
        got, out_of = sum(r["obtained"] for r in sat), sum(r["full_marks"] for r in sat)
        if not out_of:
            return f"{term}: absent for every paper." if missed else "no exam results yet."
        best, low = max(sat, key=lambda r: r["obtained"] / r["full_marks"]), min(sat, key=lambda r: r["obtained"] / r["full_marks"])
        text = f"{term}: {got:g} of {out_of:g} ({got * 100 / out_of:.0f}%). Best in {best['subject']} ({best['obtained']:g}/{best['full_marks']:g})"
        text += f", lowest in {low['subject']} ({low['obtained']:g}/{low['full_marks']:g})." if low is not best else "."
        return text + (f" Absent for {', '.join(missed)}." if missed else "")

    def homework_line(self, student):
        from apps.academics.models import Homework

        rows = Homework.objects.filter(
            Q(section_id_ref__isnull=True) | Q(section_id_ref_id=student.current_section_id), school_id=self.school, class_id_ref_id=student.current_class_id,
            active_status=True, submission_date__gte=self.today,
        ).select_related("subject_id_ref").order_by("submission_date")
        names = [f"{h.subject_id_ref.name if h.subject_id_ref else 'Homework'}: {h.description[:90]} (due {day_name(h.submission_date, self.today)})" for h in rows]
        return "no homework is due." if not names else f"{plural(len(names), 'homework task')} due.\n" + listed(names)

    # -- questions ---------------------------------------------------------------------------------
    def report(self):
        """The whole picture of one student in a few lines."""
        fees = self.family or self.may("fees.fees_collection.view", "fees.fees_due.view")

        def tell(student):
            lines = [f"Attendance: {self.attendance_line(student)}", f"Marks: {self.marks_line(student)}"]
            if fees:
                lines.append(f"Fees: {self.fee_line(student)}")
            return "\n" + "\n".join(lines)

        return self.about(tell, *({"parent": ["/parent/results"]}.get(self.portal, [])))

    def fees(self):
        if self.portal == "parent":
            return self.about(self.fee_line, "/parent/fees")
        if self.portal == "student" or not self.may("fees.fees_collection.view", "fees.fees_due.view"):
            return Answer("Fee details are only for the people who work with fees.")
        if self.named():
            self.about_money = True
            return self.about(self.fee_line, "/fees/dues-reminders")
        from apps.fees.models import FeeAssignment, Payment
        from apps.fees.services import paid_between, total

        if self.has("collected|collection|received|paid|income|came in"):
            start, end, words = self.period()
            rows = Payment.objects.filter(paid_between(start, end), student__school_id=self.school, status="posted")
            by = dict(rows.order_by().values("method").annotate(t=Sum("amount_paid")).values_list("method", "t"))
            detail = ", ".join(f"{m.replace('_', ' ')} {rupees(t)}" for m, t in sorted(by.items(), key=lambda i: -i[1]))
            return Answer(f"{rupees(total(rows, 'amount_paid'))} came in {words} from {plural(rows.count(), 'payment')}{f': {detail}' if detail else ''}.", "/fees/payments")
        late = (FeeAssignment.objects.filter(academic_year__school_id=self.school, due_date__lt=self.today).annotate(
            got=Coalesce(Sum("payments__amount_paid", filter=Q(payments__status="posted")), Decimal(0)))
            .annotate(left=F("amount") - F("discount_amount") - F("concession_amount") - F("got")).filter(left__gt=0))
        grade, section = self.section_asked()
        if grade:
            late = late.filter(student__current_class=grade, **({"student__current_section": section} if section else {}))
        rows = list(late.values_list("student_id", "left"))
        place = f" in {grade.name}{f' {section.name}' if section else ''}" if grade else ""
        if not rows:
            return Answer(f"No fees are overdue{place}.", "/fees/dues-reminders")
        return Answer(f"{rupees(sum(r[1] for r in rows))} is overdue from {plural(len({r[0] for r in rows}), 'student')}{place}.", "/fees/dues-reminders")

    def absent(self):
        """Who is absent, or the attendance percentage, for the school, a class or one student."""
        from apps.attendance.models import StudentAttendance

        late = self.has("late")
        who_is = late or self.has("absent|absentees|absence")
        if self.family or self.named():
            return self.about(self.attendance_line, *(["/parent/attendance"] if self.portal == "parent" else []))
        if not (self.may("student_info.student_attendance.view") or self.portal == "teacher"):
            return Answer("Attendance is only for the people who work with it.")
        start, end, words = self.period()
        page = "/teacher/attendance" if self.portal == "teacher" else "/attendance/student"
        rows = StudentAttendance.objects.filter(school_id=self.school, attendance_date__range=(start, end), student__in=self.scope())
        if self.may("student_info.student_attendance.view") and self.portal != "teacher":
            rows = StudentAttendance.objects.filter(school_id=self.school, attendance_date__range=(start, end))
        grade, section = self.section_asked()
        if grade:
            rows = rows.filter(student__current_class=grade, **({"student__current_section": section} if section else {}))
        place = f" in {grade.name}{f' {section.name}' if section else ''}" if grade else ""
        counts = rows.aggregate(**count_types())
        percent = attended_percent(**counts)
        if percent is None:
            return Answer(f"Attendance is not marked {words}{place}.", page)
        if who_is and start == end:
            away = [f"{full_name(r.student)}, {where(r.student)}" for r in rows.filter(attendance_type="L" if late else "A").select_related(
                "student__current_class", "student__current_section").order_by("student__current_class_id", "student__first_name")]
            if not away:
                return Answer(f"Nobody {'came late' if late else 'is absent'} {words}{place}.", page)
            return Answer(f"{plural(len(away), 'student')} {'came late' if late else 'absent'} {words}{place}:\n{listed(away)}", page)
        return Answer(f"Attendance {words}{place} is {percent}%: {counts['present']} present, {counts['late']} late, {counts['half_day']} half day, {counts['absent']} absent.", page)

    def marks(self):
        page = {"parent": ["/parent/results"], "teacher": ["/teacher/exams"]}.get(self.portal, [])
        if not (self.family or self.portal == "teacher" or self.may("student_info.student_list.view", "examination.marks_register.view")):
            return Answer("Exam results are only for the people who work with them.")
        return self.about(self.marks_line, *page)

    def homework(self):
        if self.family:
            return self.about(self.homework_line, *(["/parent/homework"] if self.portal == "parent" else []))
        if self.portal != "teacher":
            return None
        from apps.teacher_portal.utils import build_pending_items

        waiting = build_pending_items(self.user)["homework_to_review"]
        return Answer(f"{plural(waiting, 'homework submission')} waiting for you to check." if waiting else "You have checked all homework.", "/teacher/homework/submissions")

    def timetable(self):
        if self.portal == "teacher":
            from apps.teacher_portal.utils import build_todays_periods

            rows = build_todays_periods(self.user)
            if self.has("next|now"):
                rows = [r for r in rows if not r["is_done"]][:2]
            if not rows:
                return Answer("You have no more classes today." if self.has("next|now") else "You have no classes today.", "/teacher/timetable")
            return Answer(f"{'Next' if self.has('next|now') else 'Today'}:\n" + listed(
                [f"{r['from']} to {r['to']}: {r['subject']}, {r['class_name']} {r['section_name']}{', now' if r['is_now'] else ''}" for r in rows]), "/teacher/timetable")
        if not self.family:
            return None
        from apps.parent_portal.views import class_timetable

        day = self.today + timedelta(days=1) if self.has("tomorrow") else self.today

        def tell(student):
            rows = [s for s in class_timetable(student) if s["day_of_week"] == f"{day:%A}".lower()]
            word = "Tomorrow" if day != self.today else "Today"
            return f"no classes {word.lower()}." if not rows else f"{word}:\n" + listed([f"{s['start_time']} {s['subject']}{', ' + s['teacher'] if s['teacher'] else ''}" for s in rows])

        return self.about(tell, *(["/parent/timetable"] if self.portal == "parent" else []))

    def calendar(self):
        """The next holiday, exam or event; "when is sports day" looks for the name."""
        from apps.core.views import calendar_for

        page = {"parent": "/parent/calendar", "teacher": "/teacher/calendar"}.get(self.portal, "/settings/holidays")
        pages = [page] if self.family or self.portal == "teacher" or self.may("settings.holidays.view") else []
        children = self.children() if self.family else [None]
        items, seen = [], set()
        for child in children:
            for item in calendar_for(self.user, self.today, self.today + timedelta(days=300), child.pk if child else None):
                key = (item["date"], item["title"], item["detail"])
                if key not in seen and item["kind"] != "fee":
                    seen.add(key)
                    items.append({**item, "child": child.first_name if child and len(children) > 1 and item["kind"] == "exam" else ""})
        items.sort(key=lambda i: i["date"])
        line = lambda i: f"{i['title']}{' (' + i['child'] + ')' if i['child'] else ''} {day_name(max(i['date'], self.today), self.today)}" + (  # noqa: E731
            f" to {i['end_date'].day} {i['end_date']:%B}" if i["end_date"] > max(i["date"], self.today) else "")
        if self.has("holiday|holidays|vacation|day off|closed"):
            found, none = [i for i in items if i.get("no_school") and (self.family or not i.get("staff_work"))], "No more holidays are in the calendar."
        elif self.has("exam|exams|test|tests|paper"):
            found, none = [i for i in items if i["kind"] == "exam"], "No exams are in the calendar."
        else:
            words = [w for w in self.named() if w not in {"event", "events", "coming", "upcoming", "next", "happening", "calendar", "is"}]
            events = [i for i in items if i["kind"] == "event" or i["kind"] == "holiday"]
            found = [i for i in events if all(w in f"{i['title']} {i.get('category', '')}".lower() for w in words)]
            none = f"I could not find \"{' '.join(words)}\" in the school calendar." if words else "Nothing is in the calendar yet."
            if words and not found and not self.has("event|events|coming|upcoming|calendar"):
                return None  # "when is the bus coming": not a question about the calendar
        if not found:
            return Answer(none, *pages)
        first = line(found[0])
        return Answer(f"Next: {first}." + (f" {found[0]['detail']}" if found[0]["detail"] else "") + (
            "\nThen:\n" + listed([line(i) for i in found[1:4]]) if len(found) > 1 else ""), *pages)

    def strength(self):
        """How many students, teachers or staff."""
        if self.has("teachers?|staff|employees"):
            if not self.may("human_resource.staff.view"):
                return Answer("Staff numbers are only for the people who work with staff records.")
            from apps.hr.models import Staff
            from apps.hr.substitutes import teaching_staff

            return Answer(f"{teaching_staff(self.school).count()} teachers, of {Staff.objects.filter(school_id=self.school, status='active').count()} active staff.", "/hr/directory")
        if self.family:
            return None
        rows, (grade, section) = self.scope(), self.section_asked()
        if grade:
            rows = rows.filter(current_class=grade, **({"current_section": section} if section else {}))
        kinds = Counter(rows.values_list("gender", flat=True))
        place = f"in {grade.name}{f' {section.name}' if section else ''}" if grade else "you can see" if self.portal == "teacher" else "in the school"
        return Answer(f"{plural(sum(kinds.values()), 'student')} {place}: {kinds['female']} girls and {kinds['male']} boys.", "/teacher/classes" if self.portal == "teacher" else "/students/list")

    def birthdays(self):
        if self.family:
            return None
        rows = self.scope().filter(date_of_birth__month=self.today.month, date_of_birth__day=self.today.day).order_by("first_name")
        names = [f"{full_name(s)}, {where(s)}" for s in rows]
        return Answer(f"{plural(len(names), 'birthday')} today:\n{listed(names)}" if names else "No student has a birthday today.")

    def class_teacher(self):
        from apps.academics.models import ClassTeacherAssignment

        rows = ClassTeacherAssignment.objects.filter(school_id=self.school, active_status=True).select_related("teacher", "school_class", "section")
        if self.year:
            rows = rows.filter(Q(academic_year=self.year) | Q(academic_year__isnull=True))

        def of(grade_id, section_id):
            return ", ".join(full_name(r.teacher) for r in rows.filter(Q(section_id=section_id) | Q(section__isnull=True), school_class_id=grade_id)) or "not chosen yet"

        if self.family:
            return self.about(lambda s: f"class teacher of {where(s)}: {of(s.current_class_id, s.current_section_id)}.", *(["/parent/messages"] if self.portal == "parent" else []))
        grade, section = self.section_asked()
        if not grade:
            return None
        sections = [section] if section else list(grade.sections.all())
        return Answer("\n".join(f"{grade.name} {s.name}: {of(grade.pk, s.pk)}" for s in sections) or f"{grade.name} has no sections.")

    def enquiries(self):
        if not self.may("admin_section.admission_query.view"):
            return None
        from apps.admissions.models import AdmissionInquiry

        start, end, words = self.period("month")
        counts = AdmissionInquiry.objects.filter(school_id=self.school, query_date__range=(start, end)).aggregate(
            all=Count("id"), new=Count("id", filter=Q(status="new")), joined=Count("id", filter=Q(status="enrolled")))
        return Answer(f"{plural(counts['all'], 'enquiry', 'enquiries')} {words}: {counts['joined']} enrolled, {counts['new']} not contacted yet.", "/admissions/inquiries")

    def staff_away(self):
        if not self.may("human_resource.apply_leave.view") or self.portal == "teacher":
            return None
        from apps.hr.models import LeaveRequest

        rows = LeaveRequest.objects.filter(school_id=self.school, status=LeaveRequest.STATUS_APPROVED, from_date__lte=self.today, to_date__gte=self.today).select_related("staff")
        names = [f"{full_name(r.staff)}{f', until {r.to_date.day} {r.to_date:%B}' if r.to_date > self.today else ''}" for r in rows]
        return Answer(f"{plural(len(names), 'staff member')} on leave today:\n{listed(names)}" if names else "Nobody on the staff is on leave today.", "/hr/leave")

    def my_leave(self):
        if self.family:
            return None
        from apps.hr.models import Staff
        from apps.hr.staff_profile import leave_balances_of

        me = Staff.objects.filter(user=self.user, school_id=self.school).first()
        rows = [r for r in leave_balances_of(me) if r["available_days"] is not None] if me else []
        page = "/teacher/leave" if self.portal == "teacher" else "/hr/leave"
        if not rows:
            return Answer("No leave balance is set up for you yet.", page)
        return Answer("Your leave balance:\n" + listed([f"{r['leave_type_name']}: {r['available_days']:g} of {r['total_days']:g} days left" for r in rows]), page)

    def sick_bay(self):
        if not self.may("student_info.sick_bay.view"):
            return None
        from apps.students.models import SickBayVisit

        rows = SickBayVisit.objects.filter(school_id=self.school).exclude(status__in=SickBayVisit.CLOSED).select_related("student__current_class", "student__current_section")
        names = [f"{full_name(v.student)}, {where(v.student)}: {v.complaint}" for v in rows]
        return Answer(f"{plural(len(names), 'student')} in the sick bay now:\n{listed(names)}" if names else "The sick bay is empty.")

    def inbox(self):
        """What waits for this person, from every module, the same as the badge in the top bar."""
        if self.portal == "student":
            return None
        from apps.inbox.sources import waiting

        rows, page = waiting(self.user)[0], {"teacher": "/teacher/inbox", "parent": "/parent/inbox"}.get(self.portal, "/inbox")
        names = [r["title"] + (f" ({r['who']})" if r["who"] else "") for r in rows]
        return Answer(f"{plural(len(names), 'thing')} waiting for you:\n{listed(names)}" if names else "Nothing is waiting for you.", page)

    TOPICS = (  # first match wins
        (r"approvals?|inbox|(?:pending|waiting|open) .*(?:requests?|me)|requests? .*(?:pending|waiting|open)|what (?:is|are|needs?|do i have) .*(?:waiting|approve|to do)", "inbox"),
        (r"sick ?bay|infirmary", "sick_bay"),
        (r"(?:staff|teachers?|employees?) .*(?:on leave|away|absent)|(?:on leave|absent|away) .*(?:staff|teachers?)|who is on leave", "staff_away"),
        (r"(?:my|leave) (?:leave )?balance|my leaves?|leaves? (?:do i have|left|remaining)", "my_leave"),
        (r"birthdays?", "birthdays"),
        (r"class teacher", "class_teacher"),
        (r"(?:enquir(?:y|ies)|inquir(?:y|ies)|leads) .*(?:today|yesterday|week|month|year)|how many (?:new )?(?:admission )?(?:enquiries|inquiries|leads)", "enquiries"),
        # "how many students are absent" is about attendance, "how many students have dues" about fees
        (r"how many (?:students?|children|kids|girls|boys|teachers?|staff|employees)(?!.*\b(?:absent|present|late|attend|fees?|dues?|overdue|paid|unpaid)\b)|(?:total|number of) (?:students?|teachers?|staff)|class strength|strength of", "strength"),
        (r"report (?:of|for|on|about) .+|.+ report|how is .+ (?:doing|performing)|progress of .+|.+ progress|tell me about .+", "report"),
        (r"(?:next|upcoming|when) .*(?:holidays?|vacation|exams?|tests?|events?)|(?:holidays?|vacation|exams?|events?) .*(?:next|coming|when)|any events?|when is .+", "calendar"),
        (r"absent|absentees|absence|attendance|present|late (?:today|yesterday|this|in)|(?:is|are|was|were|came) late|how many .+ late", "absent"),
        (r"fees?|dues?|overdue|collected|collection|unpaid", "fees"),
        (r"marks?|results?|scores?|performance", "marks"),
        (r"homework|assignments?", "homework"),
        (r"(?:my|today|todays|tomorrow|tomorrows|next|now) .*(?:class(?:es)?|periods?|timetable|time table|schedule)|(?:class(?:es)?|periods?|timetable|time table) .*(?:today|tomorrow|now|next)", "timetable"),
    )
    ASKING = r"who|how|what|when|which|is|are|any|show|tell|give|get|find|total|number|today|yesterday|tomorrow|this|last|next|my|upcoming|report|progress|due|dues|overdue|absent|absentees|collected|balance|pending|waiting|approvals?|inbox|birthdays?|strength|marks|attendance|results?|homework|fees? (?:of|for)|timetable|leaves?|events?|class teacher"
    # "mark Priya absent", "report absence", "Ravi is sick today": something to record, not a question.
    TELLING = (r"^(?:please )?(?:mark|add|log|record|set|create|schedule|plan|remind|send|write|draft|compose|open|go|navigate|calling|"
               r"(?:report|log) (?:abs\w*|bus|lunch|emergency|an? )|(?!(?:who|how|when|what|which|is|was|any|list|show|tell|give|students?|children|nobody|total|number|sick)\b)\w+(?: \w+){0,2}? (?:is |was )?(?:absent|sick|ill|unwell)(?! bay))\b")

    def answer(self):
        """An Answer, or None when this is not a question it knows."""
        if not self.school or len(self.q) < 3 or not self.has(self.ASKING) or re.match(self.TELLING, self.q):
            return None
        for pattern, name in self.TOPICS:
            if self.has(pattern):
                found = getattr(self, name)()
                if found:
                    return found
        return None
