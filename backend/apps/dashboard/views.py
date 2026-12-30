from datetime import date, timedelta

from apps.attendance.rates import attended_percent, count_types
from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated

from apps.access_control.permission_classes import CodeByMethod, user_may
from apps.fees.services import SCHOOL_TZ, paid_between
from rest_framework.response import Response
from rest_framework.views import APIView



def _indian_commas(amount) -> str:
    """5073550 -> 50,73,550"""
    digits = str(int(amount or 0))
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join(groups + [tail])


def homework_to_evaluate(school, today):
    """Homework that was due and is not evaluated yet. Homework still being done waits for nobody."""
    from apps.academics.models import Homework

    return Homework.objects.filter(school=school, active_status=True, evaluation_date__isnull=True, submission_date__lte=today)


class DashboardKPIView(APIView):
    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = write_code = "dashboard.view"

    def get(self, request):
        school = getattr(request.user, "school", None)
        if not school:
            return Response({})

        today = timezone.now().astimezone(SCHOOL_TZ).date()
        week_end = today + timedelta(days=(6 - today.weekday()))

        from apps.admissions.models import AdmissionInquiry
        from apps.attendance.models import StudentAttendance
        from apps.exams.models import ExamSchedule
        from apps.fees.models import Payment
        from apps.hr.models import Staff
        from apps.library.models import Book
        from apps.students.models import Student

        att_qs = StudentAttendance.objects.filter(school=school, attendance_date=today)
        attended = attended_percent(**att_qs.aggregate(**count_types()), digits=0)
        attendance_today = "—" if attended is None else f"{attended}%"

        totals = Student.objects.filter(school=school).aggregate(
            total_students=Count("id", filter=Q(status="active")),
        )
        total_students = totals.get("total_students", 0)

        fees_raw = (
            Payment.objects.filter(
                paid_between(today.replace(day=1), None), student__school=school, status="posted",
            ).aggregate(total=Sum("amount_paid"))["total"]
            or 0
        )
        # Money is shown only to people who work with fees or accounts.
        codes = set() if request.user.is_school_admin else request.user.get_permission_codes()
        sees_money = request.user.is_school_admin or any(c == "*" or c.startswith(("fees.", "accounts.")) for c in codes)
        fees_collected_mtd = f"₹{_indian_commas(fees_raw)}" if sees_money else None

        open_admissions = AdmissionInquiry.objects.filter(school=school, active_status=1).count()
        total_staff = Staff.objects.filter(school=school, status="active").count()
        library_books = Book.objects.filter(school=school).count()
        pending_homework = homework_to_evaluate(school, today).count()
        exams_this_week = ExamSchedule.objects.filter(
            school=school,
            exam_date__gte=today,
            exam_date__lte=week_end,
        ).count()

        return Response(
            {
                "total_students": total_students,
                "attendance_today": attendance_today,
                "fees_collected_mtd": fees_collected_mtd,
                "open_admissions": open_admissions,
                "total_staff": total_staff,
                "library_books": library_books,
                "pending_homework": pending_homework,
                "exams_this_week": exams_this_week,
            }
        )


class AttentionCountView(APIView):
    """Count of genuinely pending/overdue items for the Greeting widget's
    "N items need your attention" line.

    Reuses the same real, already-established "pending" signals as
    DashboardKPIView / AIBriefView — no invented metric:
    - open admission inquiries awaiting a decision
    - homework that was due and is not yet evaluated
    - students with a fee past its due date and not fully paid

    Each part is counted only for people who work on it: a teacher sees what waits for them
    (the chips on their home page), not the school's unpaid fees.
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        school = getattr(request.user, "school", None)
        if not school:
            return Response({"count": 0})

        today = timezone.now().astimezone(SCHOOL_TZ).date()

        from apps.admissions.models import AdmissionInquiry
        from apps.fees.models import FeeAssignment
        from apps.teacher_portal.utils import count_waiting

        count = 0
        if user_may(request, "admin_section.admission_query.view"):
            count += AdmissionInquiry.objects.filter(school=school, active_status=1).count()

        if request.user.resolve_portal_type() == "teacher":
            count += count_waiting(request.user)
        else:
            homework = homework_to_evaluate(school, today)
            if not user_may(request, "academics.homework_list.view"):
                homework = homework.filter(created_by=request.user)
            count += homework.count()

        if user_may(request, ("fees.fees_collection.view", "fees.fees_due.view")):
            overdue = FeeAssignment.objects.filter(academic_year__school=school, due_date__lt=today).prefetch_related("payments")
            count += len({a.student_id for a in overdue if a.status != "paid"})

        return Response({"count": count})


def _fmt_inr(amount) -> str:
    amount = int(amount or 0)
    if amount >= 100000:
        return f"₹{amount / 100000:.2f}L"
    return f"₹{amount:,}"


class AIBriefView(APIView):
    """School-scoped summary for the dashboard 'Morning Brief' panel.

    Composed from the same live, school-scoped queries as DashboardKPIView —
    no LLM call, no mock data. Real numbers for the requesting user's school.
    """

    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = write_code = "dashboard.view"

    def get(self, request):
        school = getattr(request.user, "school", None)
        if not school:
            return Response({})

        slot = (request.query_params.get("slot") or "morning").strip().lower()
        if slot not in {"morning", "midday", "eod"}:
            slot = "morning"

        now_ist = timezone.now().astimezone(SCHOOL_TZ)
        today = now_ist.date()

        from apps.admissions.models import AdmissionInquiry
        from apps.attendance.models import StudentAttendance
        from apps.exams.models import ExamSchedule
        from apps.fees.models import Payment
        from apps.students.models import Student

        att_qs = StudentAttendance.objects.filter(school=school, attendance_date=today)
        att_counts = att_qs.aggregate(**count_types())
        total_att = sum(att_counts.values()) - att_counts["holiday"]
        attended = attended_percent(**att_counts, digits=0)
        active_students = Student.objects.filter(school=school, status="active").count()

        fees_today = (
            Payment.objects.filter(paid_between(today, today), student__school=school, status="posted")
            .aggregate(total=Sum("amount_paid"))["total"]
            or 0
        )

        next_exam = (
            ExamSchedule.objects.filter(school=school, exam_date__gte=today)
            .select_related("exam")
            .order_by("exam_date")
            .first()
        )

        pending_homework = homework_to_evaluate(school, today).count()

        open_admissions = AdmissionInquiry.objects.filter(school=school, active_status=1).count()

        bullets = []

        if total_att > 0:
            unmarked = max(active_students - total_att, 0)
            marked_note = f" · {unmarked} students not yet marked" if unmarked > 0 else ""
            bullets.append(f"Attendance at {attended}% today ({total_att} marked, {att_counts['absent']} absent){marked_note}")
        else:
            bullets.append("Attendance hasn't been marked for today yet")

        codes = set() if request.user.is_school_admin else request.user.get_permission_codes()
        if request.user.is_school_admin or any(c == "*" or c.startswith(("fees.", "accounts.")) for c in codes):
            bullets.append(f"{_fmt_inr(fees_today)} collected in fees today")

        if next_exam:
            days_out = (next_exam.exam_date - today).days
            when = "today" if days_out == 0 else "tomorrow" if days_out == 1 else f"in {days_out} days"
            bullets.append(f"{next_exam.exam.name} — next paper {when} ({next_exam.exam_date:%d %b})")

        if pending_homework > 0:
            bullets.append(f"{pending_homework} homework(s) awaiting evaluation")

        if open_admissions > 0:
            bullets.append(f"{open_admissions} open admission inquiries")

        needs_attention = attended is not None and attended < 80
        headline = (
            "A few things need your attention today."
            if needs_attention
            else "School running smoothly today."
        )

        return Response(
            {
                "headline": headline,
                "bullets": bullets[:4],
                "generatedAt": now_ist.strftime("%I:%M %p").lstrip("0"),
                "slot": slot,
            }
        )
