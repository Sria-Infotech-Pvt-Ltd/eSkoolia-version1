"""Who the teaching staff are, and who could stand in for someone on leave."""
from datetime import timedelta

from django.db.models import Q

from .models import LeaveRequest, Staff


def teaching_staff(school_id):
    """Active staff who teach: by role or designation name, or because their login opens the teacher portal."""
    return Staff.objects.filter(school_id=school_id, status=Staff.STATUS_ACTIVE).filter(
        Q(role__name__icontains="teacher")
        | Q(designation__name__icontains="teacher")
        | Q(user__user_roles__role__portal_type="teacher", user__user_roles__role__is_active=True)
    ).distinct()


def is_teacher(staff):
    return teaching_staff(staff.school_id).filter(pk=staff.pk).exists()


def away_staff_ids(school_id, from_date, to_date):
    """Staff with approved leave on any of these days."""
    return set(LeaveRequest.objects.filter(
        school_id=school_id, status=LeaveRequest.STATUS_APPROVED, from_date__lte=to_date, to_date__gte=from_date,
    ).values_list("staff_id", flat=True))


def covering(school_id, from_date, to_date, leave_out=None):
    """{substitute's staff id: approved requests they already stand in for on these days}"""
    found = {}
    for leave in LeaveRequest.objects.filter(
        school_id=school_id, status=LeaveRequest.STATUS_APPROVED, substitute_staff__isnull=False,
        from_date__lte=to_date, to_date__gte=from_date,
    ).exclude(staff_id=leave_out).select_related("staff"):
        found.setdefault(leave.substitute_staff_id, []).append(leave)
    return found


def _periods(school, user_ids, weekdays):
    """{user_id: [(day, start, end)]} from this year's timetable."""
    from apps.academics.models import ClassRoutineSlot
    from apps.teacher_portal.utils import get_current_academic_year

    slots = ClassRoutineSlot.objects.filter(
        school=school, teacher_id__in=user_ids, day__in=weekdays, active_status=True, is_break=False,
        start_time__isnull=False, end_time__isnull=False,
    )
    year = get_current_academic_year(school)
    if year:
        slots = slots.filter(academic_year=year)
    found = {}
    for teacher_id, day, start, end in slots.values_list("teacher_id", "day", "start_time", "end_time"):
        found.setdefault(teacher_id, []).append((day, start, end))
    return found


def substitute_options(staff, from_date, to_date):
    """Colleagues who could stand in, those free in most of this person's periods first."""
    days = min((to_date - from_date).days, 6)
    weekdays = {(from_date + timedelta(days=n)).strftime("%A").lower() for n in range(days + 1)}
    colleagues = teaching_staff(staff.school_id) if is_teacher(staff) else Staff.objects.filter(
        school_id=staff.school_id, status=Staff.STATUS_ACTIVE, department_id=staff.department_id,
    )
    colleagues = list(colleagues.exclude(pk=staff.pk).select_related("designation", "department"))
    covers = covering(staff.school_id, from_date, to_date, leave_out=staff.pk)
    people = [staff, *colleagues, *(leave.staff for leaves in covers.values() for leave in leaves)]
    periods = _periods(staff.school, {s.user_id for s in people if s.user_id}, weekdays)
    mine = periods.get(staff.user_id, []) if staff.user_id else []
    away = away_staff_ids(staff.school_id, from_date, to_date)

    rows = []
    for person in colleagues:
        busy_with = covers.get(person.pk, [])
        # Their own periods, and those of a colleague they already stand in for.
        theirs = [p for user_id in {person.user_id, *(leave.staff.user_id for leave in busy_with)} - {None} for p in periods.get(user_id, [])]
        clashes = sum(1 for day, start, end in mine if any(d == day and s < end and e > start for d, s, e in theirs))
        rows.append({
            "staff_id": person.pk,
            "name": f"{person.first_name} {person.last_name}".strip(),
            "designation": person.designation.name if person.designation_id else "",
            "department": person.department.name if person.department_id else "",
            "same_department": bool(staff.department_id) and person.department_id == staff.department_id,
            "on_leave": person.pk in away,
            "covering": sorted({leave.staff.first_name for leave in busy_with}),
            "periods": len(mine),
            "free_periods": len(mine) - clashes,
        })
    rows.sort(key=lambda r: (r["on_leave"], bool(r["covering"]), -r["free_periods"], not r["same_department"], r["name"]))
    return rows
