"""
Transport Attendance (boarding register) business logic.

A register for (date, shift) lists every student with an *allocated*
StudentTransportAllocation in the school, merged with any TransportAttendance
lines already recorded. Lines nobody has marked yet are returned as
`marked: false` - nothing is fabricated or written until someone marks them.

A student is listed only from their allocation's effective start date
(start_date, else the day the allocation was created). Lines already recorded
for that date and shift are always listed, so history stays visible after a
student is released from transport.
"""
from django.db import transaction
from django.utils import timezone

from ..models import StudentTransportAllocation, TransportAttendance


def effective_start(allocation):
    """First day the allocation counts: start_date, else the day it was created."""
    if allocation.start_date:
        return allocation.start_date
    return timezone.localtime(allocation.created_at).date() if allocation.created_at else None


def active_on(allocation, date):
    start = effective_start(allocation)
    return start is None or start <= date


def allocated_queryset(school_id, route_id=None, vehicle_id=None, shift=None):
    queryset = StudentTransportAllocation.objects.filter(
        school_id=school_id, status="allocated", student__is_active=True, student__is_deleted=False
    )
    if shift:
        # Only routes that run this shift: a morning-only route has no afternoon drop register.
        queryset = queryset.filter(route__shift__in=[shift, "both"])
    queryset = queryset.select_related(
        "student", "student__current_class", "student__current_section", "route", "stop", "vehicle"
    )
    if route_id:
        queryset = queryset.filter(route_id=route_id)
    if vehicle_id:
        queryset = queryset.filter(vehicle_id=vehicle_id)
    return queryset.order_by("route__title", "stop__stop_order", "student__first_name")


def build_register(school_id, date, shift, route_id=None, vehicle_id=None):
    """
    One row per student allocated on that date (from the effective start date),
    plus any line already recorded for that date and shift (e.g. a student
    released later), so past registers keep their history.
    """
    allocations = [
        a for a in allocated_queryset(school_id, route_id, vehicle_id, shift=shift) if active_on(a, date)
    ]
    allocated_ids = {a.student_id for a in allocations}
    recorded = (
        TransportAttendance.objects.filter(
            school_id=school_id, date=date, shift=shift, student__is_active=True, student__is_deleted=False
        )
        .select_related("student", "student__current_class", "student__current_section", "route", "stop", "vehicle")
        .order_by("route__title", "stop__stop_order", "student__first_name", "id")
    )
    lines = {}
    history = []
    for line in recorded:
        if line.student_id in allocated_ids:
            lines[line.student_id] = line
        elif (not route_id or str(line.route_id) == str(route_id)) and (
            not vehicle_id or str(line.vehicle_id) == str(vehicle_id)
        ):
            history.append(line)
    rows = []
    for allocation in allocations:
        student = allocation.student
        line = lines.get(student.id)
        rows.append({
            "student": student.id,
            "student_name": f"{student.first_name} {student.last_name}".strip(),
            "admission_no": student.admission_no,
            "class_name": getattr(student.current_class, "name", None),
            "section_name": getattr(student.current_section, "name", None),
            "allocation": allocation.id,
            "route": allocation.route_id,
            "route_title": allocation.route.title if allocation.route else None,
            "stop": allocation.stop_id,
            "stop_name": allocation.stop.stop_name if allocation.stop else None,
            "scheduled_time": (
                (allocation.stop.scheduled_time if shift == "morning" else allocation.stop.drop_time)
                if allocation.stop else None
            ),
            "vehicle": allocation.vehicle_id,
            "vehicle_no": allocation.vehicle.vehicle_no if allocation.vehicle else None,
            "marked": line is not None,
            "boarded": line.boarded if line else False,
            "late": line.late if line else False,
            "note": line.note if line else "",
            "scanned_at": line.scanned_at if line else None,
            "source": line.source if line else None,
        })
    # Recorded lines of students not allocated on that date: shown from the line's own snapshot.
    for line in history:
        student = line.student
        rows.append({
            "student": student.id,
            "student_name": f"{student.first_name} {student.last_name}".strip(),
            "admission_no": student.admission_no,
            "class_name": getattr(student.current_class, "name", None),
            "section_name": getattr(student.current_section, "name", None),
            "allocation": line.allocation_id,
            "route": line.route_id,
            "route_title": line.route.title if line.route else None,
            "stop": line.stop_id,
            "stop_name": line.stop.stop_name if line.stop else None,
            "scheduled_time": (
                (line.stop.scheduled_time if shift == "morning" else line.stop.drop_time) if line.stop else None
            ),
            "vehicle": line.vehicle_id,
            "vehicle_no": line.vehicle.vehicle_no if line.vehicle else None,
            "marked": True,
            "boarded": line.boarded,
            "late": line.late,
            "note": line.note,
            "scanned_at": line.scanned_at,
            "source": line.source,
        })
    return rows


@transaction.atomic
def mark_entries(school_id, date, shift, entries, user):
    """
    Upsert register lines. Each entry: {"student": id, "boarded"?, "late"?, "note"?}.
    Only students with an allocated allocation in this school are accepted; one
    line per (student, date, shift) is guaranteed by the model's unique constraint.
    Marking a student late implies boarded.
    """
    allocations = {
        a.student_id: a
        for a in StudentTransportAllocation.objects.filter(
            school_id=school_id, status="allocated", student_id__in=[e["student"] for e in entries]
        )
    }
    unknown = [e["student"] for e in entries if e["student"] not in allocations]
    if unknown:
        raise ValueError(f"Students not allocated to transport in this school: {unknown}")
    early = [e["student"] for e in entries if not active_on(allocations[e["student"]], date)]
    if early:
        raise ValueError(f"Date is before the transport start date of students: {early}")

    saved = []
    for entry in entries:
        allocation = allocations[entry["student"]]
        line, _created = TransportAttendance.objects.get_or_create(
            student_id=entry["student"], date=date, shift=shift,
            defaults={
                "school_id": school_id, "allocation": allocation, "route_id": allocation.route_id,
                "stop_id": allocation.stop_id, "vehicle_id": allocation.vehicle_id,
            },
        )
        if "boarded" in entry:
            line.boarded = bool(entry["boarded"])
            if not line.boarded:
                line.late = False
        if "late" in entry:
            line.late = bool(entry["late"])
            if line.late:
                line.boarded = True
        if "note" in entry:
            line.note = (entry["note"] or "")[:255]
        line.source = "manual"
        line.marked_by = user
        line.save()
        saved.append(line)
    return saved


def absent_students(school_id, date, shift):
    """Allocated students not marked boarded for that date/shift (unmarked counts as absent)."""
    boarded_ids = set(
        TransportAttendance.objects.filter(school_id=school_id, date=date, shift=shift, boarded=True)
        .values_list("student_id", flat=True)
    )
    return [
        a for a in allocated_queryset(school_id, shift=shift)
        if a.student_id not in boarded_ids and active_on(a, date)
    ]
