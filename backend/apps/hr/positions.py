"""Staff attendance of one day, by position: all who teach together, and every other designation of the school on its own.

Designations belong to a department, so one post can exist in several; groups go by its name.
"""
from collections import Counter

from apps.attendance.days_off import days_off
from apps.attendance.rates import attended_percent

from .attendance_policy import PolicyLookup, weekly_off_days
from .models import Staff, StaffAttendance
from .on_leave import full_day_leave
from .substitutes import teaching_staff

TEACHERS, NO_POSITION, POST = "teachers", "none", "post:"
COUNTED = {"P": "present", "A": "absent", "L": "leave", "F": "half_day", "H": "holiday"}


def position_of(staff, teachers):
    """What to call this person's group. `teachers` holds the ids of all teaching staff."""
    return "Teachers" if staff.pk in teachers else staff.designation.name if staff.designation_id else ""


def staff_in_position(school_id, key):
    """The staff behind one group's key: "teachers", "none", or "post:" and the designation's name."""
    staff, teachers = Staff.objects.filter(school_id=school_id), teaching_staff(school_id).values("pk")
    if key == TEACHERS:
        return staff.filter(pk__in=teachers)
    if key == NO_POSITION:
        return staff.filter(designation__isnull=True).exclude(pk__in=teachers)
    if key.startswith(POST):
        return staff.filter(designation__name__iexact=key[len(POST):]).exclude(pk__in=teachers)
    return staff.none()


def staff_asked_for(request):
    """The staff behind ?position= (as above) or ?in_department= (an id, or "none"); None when neither is asked."""
    school_id, position, department = request.user.school_id, request.query_params.get("position"), request.query_params.get("in_department")
    if position:
        return staff_in_position(school_id, position)
    if not department:
        return None
    staff = Staff.objects.filter(school_id=school_id)
    if department == NO_POSITION:
        return staff.filter(department__isnull=True)
    return staff.filter(department_id=department) if department.isdigit() else staff.none()


def day_marks(school_id, day, staff):
    """{staff id: mark} for the day. Someone on approved leave who is not marked yet counts as on leave."""
    marks = dict(StaffAttendance.objects.filter(
        school_id=school_id, attendance_date=day, staff__in=staff).values_list("staff_id", "attendance_type"))
    policies = PolicyLookup(school_id)
    off = days_off(school_id, day, day, set(), staff=True)
    roles = dict(staff.values_list("pk", "role_id"))
    for staff_id in full_day_leave(school_id, day):
        if staff_id in roles and staff_id not in marks and not off and day.weekday() not in weekly_off_days(policies.for_role(roles[staff_id])):
            marks[staff_id] = StaffAttendance.STATUS_LEAVE
    return marks


def present_percent(counts, total):
    """Of everybody, marked or not; a half day counts as half."""
    return attended_percent(present=counts["present"], half_day=counts["half_day"], absent=total - counts["present"] - counts["half_day"], digits=0) or 0


def _grouped(people, marks):
    """`people`: (staff id, group key, group name). One row of counts per group."""
    names, counts = {}, {}
    for pk, key, name in people:
        names.setdefault(key, name)
        counts.setdefault(key, Counter())[COUNTED.get(marks.get(pk), "unmarked")] += 1
    return [{
        "key": key, "name": names[key], "total": sum(count.values()),
        **{status: count[status] for status in (*COUNTED.values(), "unmarked")},
        "present_pct": present_percent(count, sum(count.values())),
    } for key, count in counts.items()]


def attendance_by_position(school_id, staff, marks):
    """Teachers first, then the largest groups."""
    teachers = set(teaching_staff(school_id).values_list("pk", flat=True))

    def group(pk, post):
        if pk in teachers:
            return pk, TEACHERS, "Teachers"
        return (pk, f"{POST}{post.lower()}", post) if post else (pk, NO_POSITION, "No position set")

    rows = _grouped((group(pk, (post or "").strip()) for pk, post in staff.values_list("pk", "designation__name")), marks)
    return sorted(rows, key=lambda r: (r["key"] != TEACHERS, r["key"] == NO_POSITION, -r["total"], r["name"]))


def attendance_by_department(staff, marks):
    """By name. The key is the department's id, or "none"."""
    people = staff.values_list("pk", "department_id", "department__name")
    rows = _grouped(((pk, str(dept or NO_POSITION), name or "No department set") for pk, dept, name in people), marks)
    return sorted(rows, key=lambda r: (r["key"] == NO_POSITION, r["name"].lower()))
