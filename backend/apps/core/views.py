import re
from decimal import Decimal
import requests as http_requests
from datetime import date

from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, DecimalField, F, Q, Sum
from django.db.models.functions import Coalesce, Lower
from config.pagination import ApiPageNumberPagination
from apps.core.deletion import KeepsRecords, used_by
from apps.access_control.permission_classes import CodeByMethod, user_may
from .portal_scoping import scope_to_school
from .models import AcademicYear, Class, ClassPeriod, ClassRoom, LevelScheduleConfig, Section, Stream, Subject
from .models import ItemCategory, ItemStore, Supplier, Item, ItemReceive, ItemIssue, ItemSell
from .models import Holiday
from .serializers import (
    AcademicYearSerializer,
    ClassPeriodSerializer,
    ClassRoomSerializer,
    ClassSerializer,
    LevelScheduleConfigSerializer,
    SectionSerializer,
    SubjectSerializer,
    ItemCategorySerializer,
    ItemStoreSerializer,
    SupplierSerializer,
    ItemSerializer,
    ItemReceiveSerializer,
    ItemIssueSerializer,
    ItemSellSerializer,
)
from .serializers import HolidaySerializer, StreamSerializer


class TenantQueryMixin:
    """Filter queryset to the authenticated user's school."""
    model = None

    def get_queryset(self):
        user = self.request.user
        qs = self.model.objects.all()
        return scope_to_school(qs, self.model, user)

    def perform_create(self, serializer):
        school = getattr(self.request.user, "school", None)
        if school is None:
            from rest_framework.exceptions import ValidationError as DRFValidationError
            raise DRFValidationError({
                "school": [
                    "Your account is not linked to a school. "
                    "Please ask an administrator to assign your user to a school before adding records."
                ]
            })
        serializer.save(school=school)


class PermissionScopedViewSet(viewsets.ModelViewSet):
    permission_codes = {}
    pagination_class = ApiPageNumberPagination

    def get_required_permission_code(self):
        action = getattr(self, "action", None)
        if action and action in self.permission_codes:
            return self.permission_codes[action]
        return self.permission_codes.get("*")

    def check_permissions(self, request):
        super().check_permissions(request)
        code = self.get_required_permission_code()
        if not code:
            return

        user = request.user
        if user.is_superuser:
            return

        if not user_may(request, code):
            raise PermissionDenied("You do not have permission to perform this action.")


# class AcademicYearViewSet(TenantQueryMixin, viewsets.ModelViewSet):
#     model = AcademicYear
#     serializer_class = AcademicYearSerializer
#     permission_classes = [permissions.IsAuthenticated]

#     def list(self, request, *args, **kwargs):
#         print("=" * 50)
#         print("HOST:", request.get_host())
#         print("USER:", request.user)
#         print("SCHOOL_ID:", getattr(request.user, "school_id", None))
#         print("SCHOOL:", getattr(request.user, "school", None))
#         print("TENANT:", getattr(request, "tenant", None))
#         print("=" * 50)
#         return super().list(request, *args, **kwargs)

class AcademicYearViewSet(KeepsRecords, TenantQueryMixin, viewsets.ModelViewSet):
    deletes_with = ("fees.TermSettings", "core.LevelScheduleConfig")
    keeps_links = (
        "students", "student_attendances", "exam_types", "exam_routines", "exam_mark_registers", "class_routine_slots",
        "class_teacher_assignments", "class_subject_assignments", "homeworks", "lesson_plans", "promotions_from_year", "promotions_to_year",
    )
    instead = "Keep it, so the school's history stays complete."
    model = AcademicYear
    serializer_class = AcademicYearSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"




class ClassViewSet(KeepsRecords, TenantQueryMixin, viewsets.ModelViewSet):
    deletes_with = ("core.Section",)
    keeps_links = ("students",)
    model = Class
    serializer_class = ClassSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"
    pagination_class = ApiPageNumberPagination  # 10 per page by default

    def get_queryset(self):
        from django.db.models import Count as DbCount
        from django.db.models import Prefetch
        from apps.core.models import Section as SectionModel

        user = self.request.user
        # Annotate sections with student counts in a single DB aggregation query
        sections_qs = SectionModel.objects.annotate(
            _student_count=DbCount("students", filter=Q(students__is_active=True))
        ).order_by("name")

        qs = Class.objects.prefetch_related(
            Prefetch("sections", queryset=sections_qs)
        ).order_by("numeric_order", "name", "id")

        if user.school_id:
            qs = qs.filter(school_id=user.school_id)
            return qs.annotate(_total_students=DbCount("students", filter=Q(students__is_active=True)))
        return qs.none()

    @action(detail=False, methods=["get"])
    def options(self, request):
        return Response(Class.valid_class_options())

    def create(self, request, *args, **kwargs):
        try:
            return super().create(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError as exc:
            message = str(exc).lower()
            if "school_classes.school_id" in message and "school_classes.name" in message:
                raise ValidationError({"name": ["Class name already exists"]})
            raise ValidationError({"detail": "Unable to save class due to data integrity rules."})

    def update(self, request, *args, **kwargs):
        try:
            return super().update(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError as exc:
            message = str(exc).lower()
            if "school_classes.school_id" in message and "school_classes.name" in message:
                raise ValidationError({"name": ["Class name already exists"]})
            raise ValidationError({"detail": "Unable to update class due to data integrity rules."})

    def partial_update(self, request, *args, **kwargs):
        try:
            return super().partial_update(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError as exc:
            message = str(exc).lower()
            if "school_classes.school_id" in message and "school_classes.name" in message:
                raise ValidationError({"name": ["Class name already exists"]})
            raise ValidationError({"detail": "Unable to update class due to data integrity rules."})


class StreamViewSet(TenantQueryMixin, viewsets.ModelViewSet):
    model = Stream
    serializer_class = StreamSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def get_queryset(self):
        user = self.request.user
        if user.school_id:
            # Lazily seed the default streams for this school on first access.
            try:
                school = getattr(user, "school", None)
                if school is not None:
                    Stream.ensure_defaults(school)
            except Exception:
                pass
            return Stream.objects.filter(school_id=user.school_id).order_by("name")
        return Stream.objects.none()

    def create(self, request, *args, **kwargs):
        try:
            return super().create(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError:
            raise ValidationError({"name": ["A stream with this name already exists."]})

    def update(self, request, *args, **kwargs):
        try:
            return super().update(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError:
            raise ValidationError({"name": ["A stream with this name already exists."]})

    def partial_update(self, request, *args, **kwargs):
        try:
            return super().partial_update(request, *args, **kwargs)
        except DjangoValidationError as exc:
            raise ValidationError(getattr(exc, "message_dict", {"name": exc.messages}))
        except IntegrityError:
            raise ValidationError({"name": ["A stream with this name already exists."]})


class SectionViewSet(KeepsRecords, viewsets.ModelViewSet):
    keeps_links = ("students",)
    serializer_class = SectionSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def _split_section_names(self, raw_value):
        if raw_value is None:
            return []
        parts = [part.strip() for part in str(raw_value).split(",")]
        return [part for part in parts if part]

    def _normalize_legacy_combined_sections(self, queryset):
        combined_rows = queryset.filter(name__contains=",")
        for row in combined_rows:
            names = self._split_section_names(row.name)
            if not names:
                row.delete()
                continue

            existing_lower = set(
                Section.objects.filter(school_class_id=row.school_class_id)
                .exclude(pk=row.pk)
                .values_list("name", flat=True)
            )
            existing_lower = {name.casefold() for name in existing_lower if name}

            for section_name in names:
                if section_name.casefold() in existing_lower:
                    continue
                Section.objects.create(
                    school_class_id=row.school_class_id,
                    name=section_name,
                    capacity=row.capacity,
                )
                existing_lower.add(section_name.casefold())

            row.delete()

    def get_queryset(self):
        user = self.request.user
        qs = Section.objects.select_related("school_class__school")
        class_filter = (self.request.query_params.get("class") or self.request.query_params.get("school_class") or "").strip()
        if user.school_id:
            scoped_qs = qs.filter(school_class__school_id=user.school_id)
            self._normalize_legacy_combined_sections(scoped_qs)
            scoped = Section.objects.select_related("school_class__school").filter(school_class__school_id=user.school_id)
            if class_filter.isdigit():
                scoped = scoped.filter(school_class_id=int(class_filter))
            return scoped
        return qs.none()

    def create(self, request, *args, **kwargs):
        data = request.data.copy()
        school_class_id = data.get("school_class")
        split_names = self._split_section_names(data.get("name"))

        if not split_names:
            raise ValidationError({"name": "Section name is required."})

        if len(split_names) == 1:
            data["name"] = split_names[0]
            serializer = self.get_serializer(data=data)
            serializer.is_valid(raise_exception=True)
            self.perform_create(serializer)
            headers = self.get_success_headers(serializer.data)
            return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

        duplicate_input = []
        seen_input = set()
        for name in split_names:
            key = name.casefold()
            if key in seen_input:
                duplicate_input.append(name)
            seen_input.add(key)

        if duplicate_input:
            raise ValidationError({"name": [f"Duplicate section names in input: {', '.join(sorted(set(duplicate_input)))}"]})

        existing_lower = set(
            Section.objects.filter(school_class_id=school_class_id).values_list("name", flat=True)
        )
        existing_lower = {name.casefold() for name in existing_lower if name}

        max_sections_per_class = getattr(SectionSerializer, "MAX_SECTIONS_PER_CLASS", 26)
        existing_count = Section.objects.filter(school_class_id=school_class_id).count()
        if existing_count + len(split_names) > max_sections_per_class:
            raise ValidationError({"name": ["Section limit reached for this class."]})

        duplicate_existing = [name for name in split_names if name.casefold() in existing_lower]
        if duplicate_existing:
            raise ValidationError({"name": ["Section name already exists"]})

        created_rows = []
        for section_name in split_names:
            row_data = data.copy()
            row_data["name"] = section_name
            serializer = self.get_serializer(data=row_data)
            serializer.is_valid(raise_exception=True)
            self.perform_create(serializer)
            created_rows.append(serializer.data)

        return Response(
            {
                "success": True,
                "message": "Sections created successfully.",
                "count": len(created_rows),
                "data": created_rows,
            },
            status=status.HTTP_201_CREATED,
        )



class SectionReplaceView(APIView):
    """POST /api/v1/core/sections/replace/

    Delete old-pattern sections and create new-pattern sections for given classes.

    Request body:
        class_ids  – non-empty list of integer class IDs (must belong to user's school)
        old_names  – list of section names to delete (case-insensitive, may be empty)
        new_names  – non-empty list of section names to create (max 10)
        capacity   – integer 1–200 (default 40)

    Returns: { deleted: N, created: N }
    """
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def post(self, request):
        user = request.user
        data = request.data

        # --- validate class_ids ---
        class_ids = data.get("class_ids", [])
        if not class_ids or not isinstance(class_ids, list):
            raise ValidationError({"class_ids": "Must be a non-empty list of class IDs."})
        try:
            class_ids = [int(cid) for cid in class_ids]
        except (TypeError, ValueError):
            raise ValidationError({"class_ids": "Must contain valid integer class IDs."})

        # --- validate new_names ---
        new_names = data.get("new_names", [])
        if not new_names or not isinstance(new_names, list):
            raise ValidationError({"new_names": "Must be a non-empty list of section names."})
        new_names = [str(n).strip() for n in new_names if str(n).strip()]
        if not new_names:
            raise ValidationError({"new_names": "Must contain at least one valid section name."})
        if len(new_names) > 10:
            raise ValidationError({"new_names": "Maximum 10 sections allowed per class."})

        # --- validate old_names (optional) ---
        old_names = data.get("old_names", [])
        if not isinstance(old_names, list):
            raise ValidationError({"old_names": "Must be a list of section names."})
        old_names = [str(n).strip() for n in old_names if str(n).strip()]

        # --- validate capacity ---
        try:
            capacity = int(data.get("capacity", 40))
            if not (1 <= capacity <= 200):
                raise ValueError
        except (TypeError, ValueError):
            raise ValidationError({"capacity": "Capacity must be an integer between 1 and 200."})

        # --- scope class_ids to the user's school ---
        if getattr(user, "school_id", None):
            base_qs = Class.objects.filter(id__in=class_ids, school_id=user.school_id)
        else:
            return Response({"detail": "No school access."}, status=status.HTTP_403_FORBIDDEN)

        valid_class_ids = set(base_qs.values_list("id", flat=True))
        invalid = set(class_ids) - valid_class_ids
        if invalid:
            raise ValidationError({"class_ids": f"Classes not found or not accessible: {sorted(invalid)}"})

        old_names_lower = {n.casefold() for n in old_names}
        deleted_total = 0
        created_total = 0

        for class_id in valid_class_ids:
            if old_names_lower:
                del_count, _ = (
                    Section.objects.filter(school_class_id=class_id)
                    .annotate(name_lower=Lower("name"))
                    .filter(name_lower__in=old_names_lower)
                    .delete()
                )
                deleted_total += del_count

            existing_lower = {
                n.casefold()
                for n in Section.objects.filter(school_class_id=class_id).values_list("name", flat=True)
                if n
            }
            for name in new_names:
                if name.casefold() not in existing_lower:
                    Section.objects.create(
                        school_class_id=class_id,
                        name=name,
                        capacity=capacity,
                    )
                    existing_lower.add(name.casefold())
                    created_total += 1

        return Response(
            {
                "success": True,
                "message": f"Replaced sections: {deleted_total} deleted, {created_total} created.",
                "deleted": deleted_total,
                "created": created_total,
            },
            status=status.HTTP_200_OK,
        )


class SectionBulkDeleteView(APIView):
    """POST /api/v1/core/sections/bulk-delete/

    Bulk-delete sections by ID list.

    Request body: { ids: [1, 2, 3] }
    Returns:      { deleted: N }
    """
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def post(self, request):
        user = request.user
        ids = request.data.get("ids", [])
        if not ids or not isinstance(ids, list):
            raise ValidationError({"ids": "Must be a non-empty list of section IDs."})
        try:
            ids = [int(i) for i in ids]
        except (TypeError, ValueError):
            raise ValidationError({"ids": "Must contain valid integer section IDs."})

        if getattr(user, "school_id", None):
            qs = Section.objects.filter(id__in=ids, school_class__school_id=user.school_id)
        else:
            return Response({"detail": "No school access."}, status=status.HTTP_403_FORBIDDEN)

        sections = list(qs)
        with transaction.atomic():
            for section in sections:
                used = used_by(section, links=("students",))
                if used:
                    raise ValidationError({"detail": f"{section} cannot be deleted because it is in use: "
                                                     + ", ".join(f"{n} {name}" for name, n in used.most_common(3)) + ". Nothing was deleted."})
                section.delete()
        return Response({"success": True, "deleted": len(sections)}, status=status.HTTP_200_OK)


class SubjectViewSet(TenantQueryMixin, viewsets.ModelViewSet):
    model = Subject
    serializer_class = SubjectSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def create(self, request, *args, **kwargs):
        response = super().create(request, *args, **kwargs)
        return Response(
            {
                "success": True,
                "message": "Subject created successfully",
                "data": response.data,
            },
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        response = super().update(request, *args, **kwargs)
        return Response(
            {
                "success": True,
                "message": "Subject updated successfully",
                "data": response.data,
            },
            status=status.HTTP_200_OK,
        )

    def partial_update(self, request, *args, **kwargs):
        response = super().partial_update(request, *args, **kwargs)
        return Response(
            {
                "success": True,
                "message": "Subject updated successfully",
                "data": response.data,
            },
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, *args, **kwargs):
        subject = self.get_object()

        # Business rule: prevent deletion if in timetable/exams/attendance.
        from apps.academics.models import ClassRoutineSlot
        from apps.exams.models import ExamSchedule, ExamSetup, ExamRoutine, ExamAttendance
        from apps.attendance.models import SubjectAttendance

        blockers = []
        school_id = subject.school_id

        if ClassRoutineSlot.objects.filter(school_id=school_id, subject_id=subject.id).exists():
            blockers.append("Timetable")
        if ExamSchedule.objects.filter(school_id=school_id, subject_id=subject.id).exists() \
            or ExamSetup.objects.filter(school_id=school_id, subject_id=subject.id).exists() \
            or ExamRoutine.objects.filter(school_id=school_id, subject_id=subject.id).exists() \
            or ExamAttendance.objects.filter(school_id=school_id, subject_id=subject.id).exists():
            blockers.append("Exams")
        if SubjectAttendance.objects.filter(school_id=school_id, subject_id=subject.id).exists():
            blockers.append("Attendance")

        if blockers:
            raise ValidationError(
                {
                    "subject": [f"Subject cannot be deleted because it is used in: {', '.join(blockers)}."],
                }
            )

        super().destroy(request, *args, **kwargs)
        return Response(
            {
                "success": True,
                "message": "Subject deleted successfully",
            },
            status=status.HTTP_200_OK,
        )


class ClassPeriodViewSet(KeepsRecords, TenantQueryMixin, viewsets.ModelViewSet):
    keeps_links = ("routine_slots_period", "exam_routines", "lesson_planners_period")
    instead = "Change its times instead."
    model = ClassPeriod
    serializer_class = ClassPeriodSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def get_queryset(self):
        queryset = super().get_queryset()
        period_type = self.request.query_params.get("period_type") or self.request.query_params.get("type")
        if period_type:
            queryset = queryset.filter(period_type=period_type)
        return queryset.order_by("start_time", "period")


class ClassRoomViewSet(TenantQueryMixin, viewsets.ModelViewSet):
    model = ClassRoom
    serializer_class = ClassRoomSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.order_by("room_no", "id")

    def _normalized_errors(self, serializer_errors):
        if isinstance(serializer_errors, dict):
            message_values = serializer_errors.get("message")
            if isinstance(message_values, list) and message_values:
                return serializer_errors, str(message_values[0])
            if isinstance(message_values, str) and message_values:
                return serializer_errors, message_values

            cleaned = {}
            for key, value in serializer_errors.items():
                if isinstance(value, list):
                    cleaned[key] = [str(item) for item in value]
                else:
                    cleaned[key] = [str(value)]
            return cleaned, "Validation failed"
        return {}, "Validation failed"

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if not serializer.is_valid():
            errors, message = self._normalized_errors(serializer.errors)
            payload = {"success": False, "message": message}
            if errors:
                payload["errors"] = errors
            return Response(payload, status=status.HTTP_400_BAD_REQUEST)

        try:
            user_school = getattr(request.user, "school", None)
            if not user_school:
                return Response(
                    {
                        "success": False,
                        "message": "Your account is not linked to a school. Contact your administrator.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            self.perform_create(serializer)
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "uq_class_room_school_room_no" in msg or "room_no" in msg:
                friendly = "Room already exists"
            elif "section" in msg:
                friendly = "Selected section is invalid."
            elif "school" in msg:
                friendly = "Could not determine your school. Please re-login."
            else:
                friendly = "Could not save room due to a database constraint."
            return Response(
                {"success": False, "message": friendly},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {
                "success": True,
                "message": "Room added successfully",
                "data": serializer.data,
            },
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if not serializer.is_valid():
            errors, message = self._normalized_errors(serializer.errors)
            payload = {"success": False, "message": message}
            if errors:
                payload["errors"] = errors
            return Response(payload, status=status.HTTP_400_BAD_REQUEST)

        try:
            self.perform_update(serializer)
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "uq_class_room_school_room_no" in msg or "room_no" in msg:
                friendly = "Room already exists"
            elif "section" in msg:
                friendly = "Selected section is invalid."
            else:
                friendly = "Could not update room due to a database constraint."
            return Response(
                {
                    "success": False,
                    "message": friendly,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {
                "success": True,
                "message": "Room updated successfully",
                "data": serializer.data,
            },
            status=status.HTTP_200_OK,
        )

    def partial_update(self, request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        room = self.get_object()

        # Prevent deletion when room is already used in timetable or lesson planning.
        from apps.academics.models import ClassRoutineSlot, LessonPlanner

        in_use = ClassRoutineSlot.objects.filter(school_id=room.school_id, class_room_id=room.id).exists() or \
            LessonPlanner.objects.filter(school_id=room.school_id, class_room_id=room.id).exists()

        if in_use:
            return Response(
                {
                    "success": False,
                    "message": "Cannot delete. Room is already assigned",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        super().destroy(request, *args, **kwargs)
        return Response(
            {
                "success": True,
                "message": "Room deleted successfully",
            },
            status=status.HTTP_200_OK,
        )


class LevelScheduleConfigViewSet(TenantQueryMixin, viewsets.ModelViewSet):
    model = LevelScheduleConfig
    serializer_class = LevelScheduleConfigSerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = "academics.core_setup.write"

    def get_queryset(self):
        queryset = super().get_queryset()
        academic_year_id = self.request.query_params.get("academic_year_id") or self.request.query_params.get("academic_year")
        if academic_year_id:
            queryset = queryset.filter(academic_year_id=academic_year_id)
        return queryset

    def create(self, request, *args, **kwargs):
        # Configuring a level's hours is naturally a "save", not a one-time
        # create — re-saving the same (school, academic_year, level_group)
        # should update the existing row rather than fail. This also avoids
        # ever hitting the uq_level_schedule_config_scope constraint from a
        # normal save, so a genuine IntegrityError below means something
        # else went wrong (e.g. a missing required field) and should say so.
        academic_year_id = request.data.get("academic_year")
        level_group = request.data.get("level_group")
        existing = None
        if request.user.school_id and academic_year_id and level_group:
            existing = self.get_queryset().filter(academic_year_id=academic_year_id, level_group=level_group).first()

        if existing:
            serializer = self.get_serializer(existing, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response({"success": True, "message": "Schedule configuration updated.", "data": serializer.data})

        try:
            return super().create(request, *args, **kwargs)
        except IntegrityError as exc:
            message = str(exc).lower()
            if "uq_level_schedule_config_scope" in message:
                return Response(
                    {"success": False, "message": "Schedule configuration for this level and academic year already exists."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(
                {"success": False, "message": "Unable to save schedule configuration — a required field may be missing."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    def update(self, request, *args, **kwargs):
        try:
            return super().update(request, *args, **kwargs)
        except IntegrityError as exc:
            message = str(exc).lower()
            if "uq_level_schedule_config_scope" in message:
                return Response(
                    {"success": False, "message": "Another schedule configuration for this level and academic year already exists."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(
                {"success": False, "message": "Unable to update schedule configuration — a required field may be missing."},
                status=status.HTTP_400_BAD_REQUEST,
            )


# ===== INVENTORY MODULE VIEWSETS =====
class ItemCategoryViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = ItemCategory
    serializer_class = ItemCategorySerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item_category.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.order_by("title")


class ItemStoreViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = ItemStore
    serializer_class = ItemStoreSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item_store.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.order_by("title")


class SupplierViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = Supplier
    serializer_class = SupplierSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.supplier.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.order_by("name")


class ItemViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = Item
    serializer_class = ItemSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.select_related("category", "supplier").order_by("item_code")

    def perform_create(self, serializer):
        school = self.request.user.school
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school)


class ItemReceiveViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = ItemReceive
    serializer_class = ItemReceiveSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item_receive.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.select_related("supplier", "created_by").order_by("-receive_date")

    def perform_create(self, serializer):
        school = self.request.user.school
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school, created_by=self.request.user)


class ItemIssueViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = ItemIssue
    serializer_class = ItemIssueSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item_issue.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.select_related("store", "issued_by").order_by("-issue_date")

    def perform_create(self, serializer):
        school = self.request.user.school
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school, issued_by=self.request.user)


class ItemSellViewSet(TenantQueryMixin, PermissionScopedViewSet):
    model = ItemSell
    serializer_class = ItemSellSerializer
    pagination_class = ApiPageNumberPagination
    permission_classes = [permissions.IsAuthenticated]
    permission_codes = {"*": "inventory.item_sell.view"}

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset.select_related("created_by").order_by("-sell_date")

    def perform_create(self, serializer):
        school = self.request.user.school
        if not school:
            raise PermissionDenied("School context is required.")
        serializer.save(school=school, created_by=self.request.user)


def _calendar_entry(h):
    when = ""
    if h.start_time:
        when = f"{h.start_time:%I:%M %p}" + (f" to {h.end_time:%I:%M %p}" if h.end_time else "")
    classes = ", ".join(c.name for c in h.classes.all())
    return {
        "id": h.id, "date": h.date, "end_date": h.end_date or h.date, "title": h.name,
        "kind": "event" if h.holiday_type == "school" or not h.is_day_off else "holiday",
        "category": h.category, "no_school": h.is_day_off and not h.is_optional,
        "detail": ". ".join(part.strip().rstrip(".") for part in (when, classes, h.description) if part.strip()),
        "start_time": h.start_time, "end_time": h.end_time,
    }


def _calendar_fees_due(student, start, end):
    """What is still to be paid for this child, on the day it is due."""
    from apps.fees.models import FeeAssignment
    from apps.fees.naming import FeeNamer

    name_fee = FeeNamer()
    paid = Coalesce(Sum("payments__amount_paid", filter=Q(payments__status="posted")), Decimal("0"), output_field=DecimalField(max_digits=12, decimal_places=2))
    due = (FeeAssignment.objects.filter(student=student, due_date__range=(start, end)).annotate(paid=paid)
           .annotate(left=F("amount") - F("discount_amount") - F("concession_amount") - F("paid")).filter(left__gt=0).select_related("fees_type", "academic_year"))
    days = {}
    for fee in due:
        names, total = days.setdefault(fee.due_date, ([], []))
        names.append(name_fee(fee))
        total.append(fee.left)
    return [{"date": day, "end_date": day, "title": "Fee due", "kind": "fee", "detail": f"{', '.join(names)}: \u20b9{sum(total):,.2f}"}
            for day, (names, total) in days.items()]


def _calendar_student(user, portal, child_id):
    from apps.students.models import Student

    mine = Student.objects.filter(school_id=user.school_id, status="active")
    if portal == "student":
        return mine.filter(user=user).first()
    mine = mine.filter(guardian__user=user)
    child = str(child_id or "")
    return mine.filter(pk=child).first() if child.isdigit() else None


def calendar_for(user, start, end, child_id=None):
    """Holidays, school events and exam days between two dates, as this person may see them, in date order.

    Parents see one child's exams (their own child only), students their own, staff one line per exam day.
    Holidays marked "staff only" are never sent to families.
    """
    from apps.exams.models import Exam, ExamSchedule

    portal = user.resolve_portal_type()
    family = portal in ("parent", "student")
    holidays = Holiday.objects.filter(Q(school_id=user.school_id) | Q(school__isnull=True), active_status=True, date__lte=end).filter(
        Q(end_date__gte=start) | Q(end_date__isnull=True, date__gte=start))
    student = _calendar_student(user, portal, child_id) if family else None
    if family:
        holidays = holidays.filter(audience=Holiday.AUDIENCE_ALL)
        holidays = holidays.filter(Q(classes__isnull=True) | Q(classes=student.current_class_id if student else None)).distinct()
    items = [_calendar_entry(h) for h in holidays.order_by("date", "name").prefetch_related("classes")]
    if not family:  # days off for students only, such as teacher training
        from apps.settings.models import StaffHolidayExclusion

        working = set(StaffHolidayExclusion.objects.filter(school_id=user.school_id).values_list("holiday_id", flat=True))
        for item in items:
            item["staff_work"] = item["id"] in working

    papers = ExamSchedule.objects.filter(school_id=user.school_id, exam_date__range=(start, end)).exclude(exam__status=Exam.STATUS_DRAFT)
    if family:
        papers = papers.none() if student is None else papers.filter(school_class_id=student.current_class_id).filter(
            Q(section_id=student.current_section_id) | Q(section__isnull=True))
        items += [
            {"date": p.exam_date, "end_date": p.exam_date, "title": f"{p.subject.name} exam", "kind": "exam",
             "detail": f"{p.exam.name}, {p.start_time:%I:%M %p} to {p.end_time:%I:%M %p}" + (f", room {p.room}" if p.room else "")}
            for p in papers.select_related("subject", "exam")
        ]
        if portal == "parent" and student:
            items += _calendar_fees_due(student, start, end)
    else:
        items += [
            {"date": row["exam_date"], "end_date": row["exam_date"], "title": row["exam__name"], "kind": "exam", "detail": f"{row['papers']} paper(s)"}
            for row in papers.order_by().values("exam__name", "exam_date").annotate(papers=Count("id"))
        ]
    return sorted(items, key=lambda i: (i["date"], i["title"]))


class AcademicCalendarView(APIView):
    """GET ?from=&to=[&child_id=] - see calendar_for."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        try:
            start = date.fromisoformat(request.query_params.get("from", ""))
            end = date.fromisoformat(request.query_params.get("to", ""))
        except ValueError:
            raise ValidationError({"detail": "from and to must be dates like 2026-04-01."})
        if not request.user.school_id or not 0 <= (end - start).days <= 400:
            return Response([])
        return Response(calendar_for(request.user, start, end, request.query_params.get("child_id")))


class HolidayViewSet(TenantQueryMixin, viewsets.ModelViewSet):
    model = Holiday
    serializer_class = HolidaySerializer
    permission_classes = [permissions.IsAuthenticated, CodeByMethod]
    write_code = ("settings.holidays.view", "academics.core_setup.write")

    class _Pagination(ApiPageNumberPagination):
        page_size = 15
        max_page_size = 200

    pagination_class = _Pagination

    def get_queryset(self):
        user = self.request.user
        if not user.school_id:
            return Holiday.objects.none()
        # Include school-wide holidays (school=None) alongside this school's own —
        # global rows represent a platform-wide declaration (e.g. a national holiday).
        queryset = Holiday.objects.filter(Q(school_id=user.school_id) | Q(school__isnull=True)).prefetch_related("classes")
        if user.resolve_portal_type() in ("parent", "student"):
            queryset = queryset.filter(audience=Holiday.AUDIENCE_ALL)
        academic_year = self.request.query_params.get("academic_year")
        year = self.request.query_params.get("year")
        htype = self.request.query_params.get("type")
        if academic_year:
            try:
                queryset = queryset.filter(academic_year_id=int(academic_year))
            except (TypeError, ValueError):
                pass
        if year:
            try:
                queryset = queryset.filter(date__year=int(year))
            except (TypeError, ValueError):
                pass
        if htype:
            queryset = queryset.filter(holiday_type=htype)
        return queryset.order_by("-date", "name")

    @action(detail=False, methods=["get"], url_path="categories")
    def categories(self, request):
        """The kinds of event this school has used before, the most used first."""
        used = (Holiday.objects.filter(school_id=request.user.school_id).exclude(category="").values("category")
                .annotate(times=Count("id")).order_by("-times", "category").values_list("category", flat=True))
        return Response(list(used[:30]))

    @staticmethod
    def _save(serializer, **extra):
        """Saves the entry and tells the families when asked to."""
        ways = sorted(serializer.validated_data.pop("tell", None) or [])
        entry = serializer.save(**extra)
        if ways:
            from apps.communication.broadcast import tell_families_about

            tell_families_about(entry, ways, created_by=serializer.context["request"].user)
        return entry

    def perform_create(self, serializer):
        self._save(serializer, school=self.request.user.school)

    def perform_update(self, serializer):
        # A new date gets its reminder again.
        moved = "date" in serializer.validated_data and serializer.validated_data["date"] != serializer.instance.date
        self._save(serializer, **({"reminded_on": None} if moved else {}))

    @action(detail=False, methods=["post"], url_path="copy-from-year")
    def copy_from_year(self, request):
        """Copy holidays from a source academic year into a target academic year.

        Body: { "source_academic_year": <id>, "target_academic_year": <id>, "shift_year": true|false }
        - If shift_year is true (default), dates are shifted by (target.start_year - source.start_year) years.
        - Skips holidays that would collide with existing (date, name) entries.
        """
        if not getattr(request.user, "school", None):
            return Response(
                {"success": False, "message": "Your account is not linked to a school."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        src_id = request.data.get("source_academic_year")
        tgt_id = request.data.get("target_academic_year")
        shift_year = request.data.get("shift_year", True)
        if not src_id or not tgt_id:
            return Response(
                {"success": False, "message": "source_academic_year and target_academic_year are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            src = AcademicYear.objects.get(pk=int(src_id), school=request.user.school)
            tgt = AcademicYear.objects.get(pk=int(tgt_id), school=request.user.school)
        except (AcademicYear.DoesNotExist, ValueError, TypeError):
            return Response(
                {"success": False, "message": "Source or target academic year not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if src.id == tgt.id:
            return Response(
                {"success": False, "message": "Source and target academic year must differ."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        year_offset = 0
        if shift_year:
            try:
                year_offset = tgt.start_date.year - src.start_date.year
            except AttributeError:
                year_offset = 0

        source_holidays = Holiday.objects.filter(school=request.user.school, academic_year=src)
        created, skipped = 0, 0
        for h in source_holidays:
            try:
                new_date = h.date.replace(year=h.date.year + year_offset) if year_offset else h.date
                new_end = h.end_date.replace(year=h.end_date.year + year_offset) if (h.end_date and year_offset) else h.end_date
            except ValueError:
                # Feb 29 → Feb 28 fallback
                new_date = h.date.replace(year=h.date.year + year_offset, day=28) if year_offset else h.date
                new_end = h.end_date.replace(year=h.end_date.year + year_offset, day=28) if (h.end_date and year_offset) else h.end_date

            if Holiday.objects.filter(school=request.user.school, date=new_date, name__iexact=h.name).exists():
                skipped += 1
                continue
            try:
                copy = Holiday.objects.create(
                    school=request.user.school,
                    academic_year=tgt,
                    name=h.name,
                    date=new_date,
                    end_date=new_end,
                    holiday_type=h.holiday_type,
                    description=h.description,
                    active_status=h.active_status,
                    audience=h.audience,
                    is_optional=h.is_optional,
                    is_day_off=h.is_day_off,
                    category=h.category,
                    start_time=h.start_time,
                    end_time=h.end_time,
                    remind_days=h.remind_days,
                )
                copy.classes.set(h.classes.all())
                created += 1
            except IntegrityError:
                skipped += 1

        return Response({
            "success": True,
            "message": f"Copied {created} holiday{'s' if created != 1 else ''}"
                       + (f", skipped {skipped} duplicate{'s' if skipped != 1 else ''}." if skipped else "."),
            "created": created,
            "skipped": skipped,
        })

    def _normalized_errors(self, serializer_errors):
        if isinstance(serializer_errors, dict):
            for key in ("name", "date", "end_date", "holiday_type", "start_time", "end_time", "classes", "remind_days", "tell"):
                vals = serializer_errors.get(key)
                if isinstance(vals, list) and vals:
                    return serializer_errors, str(vals[0])
            non_field = serializer_errors.get("non_field_errors")
            if isinstance(non_field, list) and non_field:
                return serializer_errors, str(non_field[0])
            cleaned = {}
            for key, value in serializer_errors.items():
                cleaned[key] = [str(item) for item in value] if isinstance(value, list) else [str(value)]
            return cleaned, "Please correct the highlighted fields."
        return {}, "Validation failed"

    def create(self, request, *args, **kwargs):
        if not getattr(request.user, "school", None):
            return Response(
                {"success": False, "message": "Your account is not linked to a school. Contact your administrator."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = self.get_serializer(data=request.data)
        if not serializer.is_valid():
            errors, message = self._normalized_errors(serializer.errors)
            return Response({"success": False, "message": message, "errors": errors},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            self.perform_create(serializer)
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "uq_holiday_school_date_name" in msg or ("date" in msg and "name" in msg):
                friendly = "A holiday with this name already exists on that date."
            else:
                friendly = "Could not save holiday due to a database constraint."
            return Response({"success": False, "message": friendly}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {"success": True, "message": f'"{serializer.data.get("name")}" added.', "data": serializer.data},
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if not serializer.is_valid():
            errors, message = self._normalized_errors(serializer.errors)
            return Response({"success": False, "message": message, "errors": errors},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            self.perform_update(serializer)
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "uq_holiday_school_date_name" in msg or ("date" in msg and "name" in msg):
                friendly = "A holiday with this name already exists on that date."
            else:
                friendly = "Could not update holiday due to a database constraint."
            return Response({"success": False, "message": friendly}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {"success": True, "message": "Saved.", "data": serializer.data},
            status=status.HTTP_200_OK,
        )

    def partial_update(self, request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        name = instance.name
        self.perform_destroy(instance)
        return Response({"success": True, "message": f'"{name}" deleted.'},
                        status=status.HTTP_200_OK)


class PincodeLookupView(APIView):
    """
    GET /api/v1/core/pincode-lookup/?pincode=500081

    Proxies to the Indian Postal PIN code API and returns:
        {"city": "...", "state": "...", "country": "India"}

    Returns 404 if the pincode is not found; 400 for invalid input.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        pincode = request.query_params.get("pincode", "").strip()
        if not pincode:
            return Response(
                {"detail": "pincode query parameter is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not re.fullmatch(r"\d{5,6}", pincode):
            return Response(
                {"detail": "Invalid pincode. Must be 5 or 6 digits."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            resp = http_requests.get(
                f"https://api.postalpincode.in/pincode/{pincode}",
                timeout=8,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            )
            resp.raise_for_status()
            data = resp.json()
            if (
                data
                and isinstance(data, list)
                and len(data) > 0
                and data[0].get("Status") == "Success"
                and data[0].get("PostOffice")
                and len(data[0]["PostOffice"]) > 0
            ):
                po = data[0]["PostOffice"][0]
                return Response({
                    "city":    po.get("District", ""),
                    "state":   po.get("State", ""),
                    "country": po.get("Country", "India"),
                })
            # API returned but said Not Found or invalid structure
            return Response(
                {"detail": "Location not found for this PIN code."},
                status=status.HTTP_404_NOT_FOUND,
            )
        except http_requests.Timeout:
            return Response(
                {"detail": "PIN code lookup service is taking too long. Please try again."},
                status=status.HTTP_504_GATEWAY_TIMEOUT,
            )
        except http_requests.HTTPError as exc:
            import logging
            logging.getLogger(__name__).warning("PIN code API HTTP error: %s", exc)
            return Response(
                {"detail": "PIN code lookup service is temporarily unavailable."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except Exception as exc:
            import logging
            logging.getLogger(__name__).exception("PIN code lookup unexpected error: %s", exc)
            return Response(
                {"detail": "Unable to lookup PIN code at this time. Please enter city/state manually."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
