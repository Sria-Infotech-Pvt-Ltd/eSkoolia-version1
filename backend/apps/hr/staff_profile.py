"""One staff member's profile: classes, week timetable, attendance, leave and documents."""
from django.utils import timezone

from apps.core.models import AcademicYear

from .approvers import approval_of
from .document_requests import rows as document_request_rows
from .models import LeaveRequest, LeaveType, StaffAttendance, StaffDocument
from .serializers import StaffDocumentSerializer


def leave_balances_of(staff):
    from apps.settings.leave_seed import resolve_entitlements_for_staff
    from apps.settings.models import LeaveBalance

    school_id = staff.school_id
    academic_year = (
        AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
        or AcademicYear.objects.filter(school_id=school_id, is_active=True).order_by("-start_date").first()
    )
    entitled = resolve_entitlements_for_staff(school_id, academic_year, staff.role_id)
    balances = {b.leave_type_id: b for b in LeaveBalance.objects.filter(staff_id=staff.id, year=timezone.localdate().year)}

    rows = []
    for leave_type in LeaveType.objects.filter(school_id=school_id, is_active=True).order_by("name"):
        balance, days = balances.get(leave_type.id), entitled.get(leave_type.id)
        total = used = available = None
        if balance and balance.total_days:
            total, used, available = float(balance.total_days), float(balance.used_days), float(balance.available_days)
        elif days is not None:
            total = float(days)
            used = float(balance.used_days) if balance else 0.0
            available = total + (float(balance.carried_forward) if balance else 0.0) - used
        rows.append({
            "leave_type_id": leave_type.id,
            "leave_type_name": leave_type.name,
            "is_paid": leave_type.is_paid,
            "available_days": available,
            "total_days": total,
            "used_days": used,
        })
    return rows


def attendance_of(staff, date_from, date_to):
    rows = StaffAttendance.objects.filter(staff=staff, attendance_date__range=(date_from, date_to)).order_by("attendance_date")
    return [
        {"id": r.pk, "attendance_date": r.attendance_date.isoformat(), "attendance_type": r.attendance_type, "notes": r.note}
        for r in rows
    ]


def profile_of(staff, *, with_leave, request):
    from apps.teacher_portal.utils import build_my_classes, build_weekly_timetable

    classes, days = [], []
    if staff.user_id and staff.user.school_id == staff.school_id:
        classes = build_my_classes(staff.user)
        days = [
            {"day": day["day"], "periods": periods}
            for day in build_weekly_timetable(staff.user)["days"]
            if (periods := [p for p in day["periods"] if p["status"] == "teaching"])
        ]
    leave = None  # None: this person may not see it
    if with_leave:
        requests = LeaveRequest.objects.filter(staff=staff).select_related("leave_type").order_by("-from_date")[:20]
        leave = {
            "balances": leave_balances_of(staff),
            "requests": [
                {
                    "id": r.pk, "leave_type": r.leave_type.name, "from_date": r.from_date.isoformat(),
                    "to_date": r.to_date.isoformat(), "half_day": r.half_day_type, "status": r.status, "reason": r.reason,
                }
                for r in requests
            ],
        }
    documents = StaffDocument.objects.filter(staff=staff).order_by("document_type", "id")
    return {
        "classes": classes,
        "timetable": days,
        "leave": leave,
        "documents": StaffDocumentSerializer(documents, many=True, context={"request": request}).data,
        "document_requests": document_request_rows(staff.document_requests.all()[:50]),
        "approval": approval_of(staff),
    }
