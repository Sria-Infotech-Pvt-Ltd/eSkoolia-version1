from django.db.models import Q
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.access_control.permission_classes import user_may
from apps.core.name_search import full_name_q
from apps.hr.models import Staff
from apps.students.lookup import ENOUGH, find_students, student_line

from .models import CallQueueEntry
from .serializers import CallQueueEntrySerializer


class CallQueueEntryViewSet(viewsets.ModelViewSet):
    """Personal call-back queue entries, scoped by school + author.

    Returns bare arrays (no pagination envelope) — the frontend widget
    (CallsQueue) was built against a plain JSON array contract, matching
    the sibling `notes` app's endpoint.
    """

    serializer_class = CallQueueEntrySerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        user = self.request.user
        if not user.school_id:
            return CallQueueEntry.objects.none()
        return CallQueueEntry.objects.filter(school_id=user.school_id, user=user).select_related(
            'student__current_class', 'student__current_section')

    def perform_create(self, serializer):
        serializer.save(school_id=self.request.user.school_id, user=self.request.user)

    @action(detail=False, methods=['get'])
    def people(self, request):
        """GET ?q=: whom to call. Students with their parents' numbers, and staff, each only for those who may see that list."""
        text, school_id = (request.query_params.get('q') or '').strip(), request.user.school_id
        may_students = user_may(request, ('student_info.student_list.view', 'student_info.sick_bay.view'))
        may_staff = user_may(request, 'human_resource.staff.view')
        students, staff = [], []
        if school_id and len(text) >= 2:
            students = find_students(school_id, text) if may_students else []
            staff = Staff.objects.filter(full_name_q(text) | Q(staff_no__icontains=text) | Q(phone__contains=text), school_id=school_id, status='active').exclude(
                phone='').select_related('designation').order_by('first_name', 'last_name')[:ENOUGH] if may_staff else []
        return Response({
            'may_search': bool(school_id and (may_students or may_staff)),
            'students': [student_line(s) for s in students],
            'staff': [{'id': s.pk, 'name': f'{s.first_name} {s.last_name}'.strip(), 'role': s.designation.name if s.designation_id else 'Staff', 'phone': s.phone}
                      for s in staff],
        })
