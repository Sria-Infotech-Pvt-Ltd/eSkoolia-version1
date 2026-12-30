"""Who is away on a day, from approved leave, and how that shows in staff attendance."""
from django.db.models import Q
from django.utils import timezone
from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import user_may

from .models import LeaveRequest, StaffAttendance


def approved_on(school_id, day):
    return LeaveRequest.objects.filter(
        school_id=school_id, status=LeaveRequest.STATUS_APPROVED, from_date__lte=day, to_date__gte=day)


def full_day_leave(school_id, day):
    """{staff id: leave type} of everyone away the whole day. A half-day leave still means they come."""
    return dict(approved_on(school_id, day).filter(Q(half_day_type="") | Q(half_day_type__isnull=True))
                .values_list("staff_id", "leave_type__name"))


def mark_for(school_id, staff_id, day, mark):
    """(mark, note): "Absent" on a day of approved leave is saved as Leave, everything else as it was marked."""
    leave = full_day_leave(school_id, day).get(staff_id) if mark == StaffAttendance.STATUS_ABSENT else None
    return (StaffAttendance.STATUS_LEAVE, leave) if leave else (mark, "")


def approved(leave_request):
    """Leave approved after the day was marked: those absences become leave."""
    if not leave_request.half_day_type:
        StaffAttendance.objects.filter(
            staff_id=leave_request.staff_id, attendance_type=StaffAttendance.STATUS_ABSENT,
            attendance_date__range=(leave_request.from_date, leave_request.to_date),
        ).update(attendance_type=StaffAttendance.STATUS_LEAVE, updated_at=timezone.now())


class StaffOnLeaveToday(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if not request.user.school_id or not user_may(request, "human_resource.apply_leave.view"):
            raise PermissionDenied("You do not have permission to do this.")
        today = timezone.localdate()
        rows = approved_on(request.user.school_id, today).select_related("staff__designation", "leave_type").order_by("staff__first_name", "staff__last_name")
        return Response({"results": [{
            "id": leave.pk,
            "name": f"{leave.staff.first_name} {leave.staff.last_name}".strip(),
            "designation": leave.staff.designation.name if leave.staff.designation_id else "",
            "leave_type": leave.leave_type.name,
            "half_day": leave.get_half_day_type_display() if leave.half_day_type else "",
            "to_date": leave.to_date.isoformat(),
            "substitute": leave.substitute_staff_name,
        } for leave in rows]})
