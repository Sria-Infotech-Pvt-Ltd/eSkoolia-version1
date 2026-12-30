"""Who is away today, for the dashboard: approved leave only."""
from django.utils import timezone
from rest_framework import permissions
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import user_may

from .models import LeaveRequest


class StaffOnLeaveToday(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        if not request.user.school_id or not user_may(request, "human_resource.apply_leave.view"):
            raise PermissionDenied("You do not have permission to do this.")
        today = timezone.localdate()
        rows = LeaveRequest.objects.filter(
            school_id=request.user.school_id, status=LeaveRequest.STATUS_APPROVED, from_date__lte=today, to_date__gte=today,
        ).select_related("staff__designation", "leave_type").order_by("staff__first_name", "staff__last_name")
        return Response({"results": [{
            "id": leave.pk,
            "name": f"{leave.staff.first_name} {leave.staff.last_name}".strip(),
            "designation": leave.staff.designation.name if leave.staff.designation_id else "",
            "leave_type": leave.leave_type.name,
            "half_day": leave.get_half_day_type_display() if leave.half_day_type else "",
            "to_date": leave.to_date.isoformat(),
            "substitute": leave.substitute_staff_name,
        } for leave in rows]})
