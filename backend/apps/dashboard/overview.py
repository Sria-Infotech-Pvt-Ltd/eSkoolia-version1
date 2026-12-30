"""The school year in figures, for those who run the school.

Money in and out, admissions, students per teacher and attendance, all counted from the school's own records.
Each part is sent only to people who may open the records it is made of.
"""
from collections import defaultdict
from datetime import date
from decimal import Decimal

from django.db.models import Count, DecimalField, F, Q, Sum
from django.db.models.functions import Coalesce, TruncMonth
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import CodeByMethod, user_may
from apps.attendance.rates import attended_percent, count_types
from apps.core.models import AcademicYear, Section
from apps.fees.services import SCHOOL_TZ, paid_between, school_today

ZERO = Decimal("0.00")
CROWDED = 1.0  # more students than the section has places for


def months_of(start, end):
    """The first day of every month from start to end."""
    month, found = start.replace(day=1), []
    while month <= end:
        found.append(month)
        month = date(month.year + month.month // 12, month.month % 12 + 1, 1)
    return found


def percent(part, whole):
    return round(float(part) * 100 / float(whole), 1) if whole else None


def _sum(field):
    return Coalesce(Sum(field), ZERO, output_field=DecimalField(max_digits=14, decimal_places=2))


def by_month(queryset, day_field, value, **trunc):
    """{first of the month: value} of a queryset."""
    rows = queryset.annotate(_month=TruncMonth(day_field, **trunc)).order_by().values("_month").annotate(_value=value)
    return {(m.date() if hasattr(m, "date") else m): v for m, v in rows.values_list("_month", "_value") if m}


class Overview:
    def __init__(self, request, year):
        self.request, self.year, self.school = request, year, request.user.school_id
        self.today = school_today()
        self.until = min(self.today, year.end_date)
        self.months = months_of(year.start_date, year.end_date)
        self.notes = []  # what is worth a look, most urgent first

    def may(self, *codes):
        return user_may(self.request, codes)

    def note(self, text, path, weight):
        self.notes.append({"text": text, "path": path, "weight": weight})

    # -- money -------------------------------------------------------------------------------------
    def fees(self):
        from apps.fees.models import FeeAssignment, Payment

        if not self.may("fees.fees_collection.view", "fees.fees_due.view"):
            return None
        net = F("amount") - F("discount_amount") - F("concession_amount")
        given = FeeAssignment.objects.filter(academic_year=self.year, student__school_id=self.school)
        posted = Payment.objects.filter(assignment__academic_year=self.year, student__school_id=self.school, status="posted")
        billed = given.aggregate(all=_sum(net), concession=_sum(F("discount_amount") + F("concession_amount")))
        collected = posted.aggregate(all=_sum("amount_paid"))["all"]

        # What is late, fee by fee: a payment ahead on one fee does not hide an unpaid other one.
        late = defaultdict(lambda: ZERO)
        paid = dict(posted.order_by().values("assignment_id").annotate(p=_sum("amount_paid")).values_list("assignment_id", "p"))
        class_billed, class_paid, names, late_students = defaultdict(lambda: ZERO), defaultdict(lambda: ZERO), {}, set()
        for pk, student, grade_id, grade, due_on, owed in given.annotate(net=net).values_list(
                "id", "student_id", "student__current_class_id", "student__current_class__name", "due_date", "net"):
            got = paid.get(pk, ZERO)
            names[grade_id] = grade or "No class"
            class_billed[grade_id] += owed
            class_paid[grade_id] += got
            if due_on < self.today and owed > got:
                late[grade_id] += owed - got
                late_students.add(student)
        overdue = sum(late.values(), ZERO)

        due = by_month(given, "due_date", _sum(net))
        came = by_month(posted, "paid_at", _sum("amount_paid"), tzinfo=SCHOOL_TZ)
        order = self._class_order()
        classes = [
            {"id": pk, "name": names[pk], "billed": class_billed[pk], "collected": class_paid[pk], "overdue": late[pk], "percent": percent(class_paid[pk], class_billed[pk])}
            for pk in sorted(names, key=lambda pk: order.get(pk, 999))
        ]
        if overdue:
            self.note(f"{len(late_students)} students have fees past the due date.", "/fees/dues-reminders", 90)
            slowest = max(classes, key=lambda c: c["overdue"])
            self.note(f"{slowest['name']} has the most overdue fees.", "/fees/dues-reminders", 60)
        return {
            "billed": billed["all"], "concession": billed["concession"], "collected": collected, "left": billed["all"] - collected,
            "overdue": overdue, "overdue_students": len(late_students), "percent": percent(collected, billed["all"]),
            "months": [{"month": m, "due": due.get(m, ZERO), "collected": came.get(m, ZERO)} for m in self.months],
            # Paid before the year began or after it ended; the months above do not show it.
            "collected_outside": collected - sum((came.get(m, ZERO) for m in self.months), ZERO),
            "classes": classes,
        }

    def spending(self):
        """Costs that are kept in the ERP. Salaries are not among them unless they are entered in the ledger."""
        from apps.finance.models import LedgerEntry
        from apps.library.models import PurchaseOrder
        from apps.transport.models import FuelEntry, VehicleServiceRecord

        between = (self.year.start_date, self.year.end_date)
        kept = []
        if self.may("transport.fuel.view"):
            kept.append(("Bus fuel", "/transport/fuel", FuelEntry.objects.filter(school_id=self.school, date__range=between), "date", "amount"))
        if self.may("transport.maintenance.view"):
            kept.append(("Bus repairs and service", "/transport/maintenance",
                         VehicleServiceRecord.objects.filter(school_id=self.school, service_date__range=between, status="completed"), "service_date", "cost"))
        if self.may("library.purchase_orders.view"):
            kept.append(("Library books", "/library/acquisitions",
                         PurchaseOrder.objects.filter(school_id=self.school, order_date__range=between, payment_status="paid").exclude(status="cancelled"), "order_date", "total_cost"))
        if self.may("accounts.ledger_entries.view"):
            kept.append(("Other expenses in the ledger", None,
                         LedgerEntry.objects.filter(school_id=self.school, entry_date__range=between, account__account_type="expense", entry_type="debit"), "entry_date", "amount"))
        if not kept:
            return None
        months, kinds = defaultdict(lambda: ZERO), []
        for name, path, rows, day, amount in kept:
            found = by_month(rows, day, _sum(amount))
            for month, value in found.items():
                months[month] += value
            if found:
                kinds.append({"name": name, "path": path, "amount": sum(found.values(), ZERO)})
        return {
            "total": sum((k["amount"] for k in kinds), ZERO), "kinds": sorted(kinds, key=lambda k: -k["amount"]),
            "months": [{"month": m, "amount": months.get(m, ZERO)} for m in self.months],
        }

    # -- admissions --------------------------------------------------------------------------------
    def admissions(self):
        from apps.admissions.models import AdmissionInquiry
        from apps.students.models import StudentLeaving

        if not self.may("admin_section.admission_query.view"):
            return None
        asked = AdmissionInquiry.objects.filter(school_id=self.school)
        counts = Count("id"), Count("id", filter=Q(status="enrolled"))
        now = asked.filter(query_date__range=(self.year.start_date, self.year.end_date))
        months, joined = by_month(now, "query_date", counts[0]), by_month(now, "query_date", counts[1])
        # The same months a year earlier.
        back = [date(m.year - 1, m.month, 1) for m in self.months]
        before = asked.filter(query_date__gte=back[0], query_date__lt=self.year.start_date.replace(day=1)) if back else asked.none()
        earlier = by_month(before, "query_date", counts[0])
        left = by_month(StudentLeaving.objects.filter(
            school_id=self.school, status=StudentLeaving.FINISHED, leaving_date__range=(self.year.start_date, self.year.end_date)), "leaving_date", counts[0])
        total, enrolled = now.count(), now.filter(status="enrolled").count()
        waiting = now.filter(status="new", active_status=1).count()
        if waiting:
            self.note(f"{waiting} enquiries have not been contacted yet.", "/admissions/inquiries", 80)

        # The last whole month against the one before it.
        whole = [m for m in self.months if m < self.today.replace(day=1)]
        change = None
        if len(whole) >= 2:
            a, b = months.get(whole[-2], 0), months.get(whole[-1], 0)
            change = {"month": whole[-1], "before": a, "now": b}
            if a >= 5 and b <= a * 0.7:
                self.note(f"Enquiries fell from {a} to {b} in {whole[-1]:%B}.", "/admissions/analytics", 70)
            elif a >= 5 and b >= a * 1.3:
                self.note(f"Enquiries rose from {a} to {b} in {whole[-1]:%B}.", "/admissions/analytics", 30)
        return {
            "enquiries": total, "enrolled": enrolled, "percent": percent(enrolled, total), "waiting": waiting, "left": sum(left.values()), "change": change,
            "months": [
                {"month": m, "enquiries": months.get(m, 0), "enrolled": joined.get(m, 0), "last_year": earlier.get(b, 0), "left": left.get(m, 0)}
                for m, b in zip(self.months, back)
            ],
            "has_last_year": bool(earlier),
            "sources": [
                {"name": name or "Not recorded", "enquiries": n, "enrolled": e, "percent": percent(e, n)}
                for name, n, e in now.order_by().values("source__name").annotate(n=counts[0], e=counts[1]).order_by("-n").values_list("source__name", "n", "e")[:6]
            ],
        }

    # -- people ------------------------------------------------------------------------------------
    def _class_order(self):
        from apps.core.models import Class

        return {pk: n for n, pk in enumerate(Class.objects.filter(school_id=self.school).values_list("id", flat=True))}

    def people(self):
        from apps.hr.models import Staff
        from apps.hr.substitutes import teaching_staff
        from apps.students.models import Student

        if not self.may("student_info.student_list.view"):
            return None
        here = Student.objects.filter(school_id=self.school, status="active")
        genders = dict(here.order_by().values("gender").annotate(n=Count("id")).values_list("gender", "n"))
        staff = Staff.objects.filter(school_id=self.school, status="active")
        teachers = teaching_staff(self.school).count()
        students = sum(genders.values())
        order = self._class_order()
        inside = dict(here.order_by().values("current_section").annotate(n=Count("id")).values_list("current_section", "n"))
        sections = [
            {"id": s.id, "class_id": s.school_class_id, "name": f"{s.school_class.name} {s.name}", "students": inside.get(s.id, 0), "places": s.capacity}
            for s in Section.objects.filter(school_class__school_id=self.school).select_related("school_class")
        ]
        sections.sort(key=lambda s: (order.get(s["class_id"], 999), s["name"]))
        full = [s for s in sections if s["places"] and s["students"] > s["places"] * CROWDED]
        if full:
            named = ", ".join(s["name"] for s in full[:3])
            self.note(f"More students than places in {named}{' and others' if len(full) > 3 else ''}.", "/academics/section", 65)
        unplaced = here.filter(Q(current_class__isnull=True) | Q(current_section__isnull=True)).count()
        if unplaced:
            self.note(f"{unplaced} students have no class or section.", "/students/unassigned", 75)
        return {
            "students": students, "girls": genders.get("female", 0), "boys": genders.get("male", 0),
            "teachers": teachers, "other_staff": max(staff.count() - teachers, 0),
            "per_teacher": round(students / teachers, 1) if teachers else None,
            "average_section": round(sum(s["students"] for s in sections) / used, 1) if (used := sum(1 for s in sections if s["students"])) else None,
            "sections": sections,
        }

    def attendance(self):
        from apps.attendance.models import StudentAttendance
        from apps.hr.models import StaffAttendance

        students_may, staff_may = self.may("student_info.student_attendance.view"), self.may("human_resource.staff_attendance.view")
        if not (students_may or staff_may):
            return None
        between = (self.year.start_date, self.until)

        def rates(rows):
            found = rows.annotate(_m=TruncMonth("attendance_date")).order_by().values("_m").annotate(**count_types())
            return {r.pop("_m"): r for r in found}

        children = rates(StudentAttendance.objects.filter(school_id=self.school, attendance_date__range=between)) if students_may else {}
        staff = {}
        if staff_may:
            rows = StaffAttendance.objects.filter(school_id=self.school, attendance_date__range=between)
            # For staff "L" is approved leave, not late: they were not at work.
            for m, p, half, absent, leave in rows.annotate(_m=TruncMonth("attendance_date")).order_by().values("_m").annotate(
                    p=Count("id", filter=Q(attendance_type="P")), f=Count("id", filter=Q(attendance_type="F")),
                    a=Count("id", filter=Q(attendance_type="A")), lv=Count("id", filter=Q(attendance_type="L"))).values_list("_m", "p", "f", "a", "lv"):
                staff[m] = attended_percent(present=p, half_day=half, absent=absent + leave)
        whole = defaultdict(int)
        for row in children.values():
            for kind, n in row.items():
                whole[kind] += n
        recent = [m for m in self.months if m in children][-2:]
        if len(recent) == 2:
            a, b = (attended_percent(**children[m]) for m in recent)
            if a is not None and b is not None and a - b >= 3:
                self.note(f"Student attendance went down from {a}% to {b}% in {recent[1]:%B}.", "/attendance/student", 72)
        return {
            "students_percent": attended_percent(**whole),
            "shows_staff": staff_may, "shows_students": students_may,
            "months": [{"month": m, "students": attended_percent(**children[m]) if m in children else None, "staff": staff.get(m)}
                       for m in self.months if m <= self.until],
        }

    def everything(self):
        parts = {name: getattr(self, name)() for name in ("fees", "spending", "admissions", "people", "attendance")}
        notes = sorted(self.notes, key=lambda n: -n.pop("weight"))
        return {"year": {"id": self.year.id, "name": self.year.name, "start": self.year.start_date, "end": self.year.end_date},
                "until": self.until, **parts, "notes": notes[:6]}


class SchoolOverviewView(APIView):
    """GET ?year=<academic year id> - without it, the current year."""

    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = write_code = "dashboard.view"

    def get(self, request):
        years = AcademicYear.objects.filter(school_id=request.user.school_id)
        asked = request.query_params.get("year", "")
        if asked:
            year = years.filter(pk=asked).first() if asked.isdigit() else None
            if year is None:
                return Response({"detail": "This academic year was not found."}, status=404)
        else:
            year = years.filter(is_current=True).first() or years.order_by("-start_date").first()
        if year is None:
            return Response({"year": None, "years": []})
        return Response({**Overview(request, year).everything(),
                         "years": [{"id": y.id, "name": y.name} for y in years.order_by("-start_date")]})
