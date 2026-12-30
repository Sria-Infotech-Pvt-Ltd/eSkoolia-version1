from rest_framework import viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated

from .models import Note
from .serializers import NoteSerializer

YES = {"1", "true", "yes"}


class NoteViewSet(viewsets.ModelViewSet):
    """Personal sticky notes: a person only ever sees and changes their own, in their own school.

    Answers with a plain list. By default it leaves out notes that were put away; ?archived=true gives only
    those, ?archived=all gives everything. The filters are for the list only, so a note that was put away
    can still be opened, brought back or deleted.
    """

    serializer_class = NoteSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        user = self.request.user
        if not user.school_id:
            return Note.objects.none()
        return Note.objects.filter(school_id=user.school_id, user=user).select_related("user")

    def filter_queryset(self, queryset):
        if self.action != "list":
            return queryset
        params = self.request.query_params
        if params.get("route"):
            queryset = queryset.filter(route=params["route"])
        if params.get("pinned", "").lower() in YES:
            queryset = queryset.filter(pinned=True)
        archived = params.get("archived", "").lower()
        if archived != "all":
            queryset = queryset.filter(archived=archived in YES)
        limit = params.get("limit", "")
        return queryset[: int(limit)] if limit.isdigit() else queryset

    def perform_create(self, serializer):
        user = self.request.user
        if not user.school_id:
            raise ValidationError({"detail": "Notes belong to a school, and this login has none."})
        serializer.save(school_id=user.school_id, user=user)
