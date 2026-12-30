"""Exams that get in each other's way, and a way out of each one.

`find` lists them with a suggestion that was checked against every other exam at that time; `settle`
carries suggestions out. A suggestion is worked out again before it is used, so an old page cannot
move an exam onto something that was planned in the meantime.
"""
from collections import Counter
from datetime import datetime

from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.attendance.holiday_utils import holidays_for
from apps.core.models import ClassRoom
from apps.students.models import Student

from .models import SHARED_EXAM_ROOMS, ExamRoutine

ROUNDS = 300  # a stop for "fix all"; every round removes one clash


def person(user):
    return f"{(user.first_name or '').strip()} {(user.last_name or '').strip()}".strip() or user.username


def place(slot):
    return f"{slot.school_class.name}-{slot.section.name if slot.section_id else 'All'}"


def what(slot):
    return f"{place(slot)} {slot.subject.name}"


def day_of(date):
    return f"{date:%a} {date.day} {date:%b}"


def _hours(slot):
    return f"{slot.start_time:%H:%M}–{slot.end_time:%H:%M}"


def _overlap(slot, date, start, end):
    return slot.exam_date == date and slot.start_time < end and start < slot.end_time


def _same_class(a, b):
    """The whole class meets each of its sections."""
    return a.school_class_id == b.school_class_id and (a.section_id == b.section_id or not a.section_id or not b.section_id)


def _room(slot):
    name = (slot.room or "").strip().upper()
    return "" if name in SHARED_EXAM_ROOMS else name


class _Plan:
    """Everything a suggestion has to respect, read once."""

    def __init__(self, school_id, teachers=()):
        self.today = timezone.localdate()
        self.slots = list(
            ExamRoutine.objects.filter(school_id=school_id, exam_date__gte=self.today)
            .select_related("exam_term", "school_class", "section", "subject", "teacher").order_by("exam_date", "start_time", "id"))
        self.by_day = {}
        for slot in self.slots:
            self.by_day.setdefault(slot.exam_date, []).append(slot)
        self.school_id, self.teachers = school_id, list(teachers)
        self._rooms = self._sizes = self._away = None

    def at(self, date, start, end, but):
        return [one for one in self.by_day.get(date, ()) if one.pk != but.pk and _overlap(one, date, start, end)]

    # What is only needed once there is a clash
    @property
    def rooms(self):
        if self._rooms is None:
            self._rooms = list(ClassRoom.objects.filter(school_id=self.school_id, active_status=True).order_by("room_no"))
        return self._rooms

    def size(self, slot):
        if self._sizes is None:
            self._sizes = {(row["current_class_id"], row["current_section_id"]): row["n"] for row in Student.objects.filter(
                school_id=self.school_id, is_active=True, is_deleted=False).values("current_class_id", "current_section_id").annotate(n=Count("id")).order_by()}
        return sum(n for (class_id, section_id), n in self._sizes.items()
                   if class_id == slot.school_class_id and (not slot.section_id or section_id == slot.section_id))

    def away(self, date):
        from apps.hr.models import LeaveRequest

        if self._away is None:
            self._away = list(LeaveRequest.objects.filter(
                school_id=self.school_id, status=LeaveRequest.STATUS_APPROVED, to_date__gte=self.today,
            ).values_list("staff__user_id", "from_date", "to_date"))
        return {user_id for user_id, first, last in self._away if first <= date <= last}

    def free_room(self, slot):
        taken = {_room(one) for one in self.at(slot.exam_date, slot.start_time, slot.end_time, slot)}
        pupils = self.size(slot)
        fits = [room for room in self.rooms if room.room_no.strip().upper() not in taken and _room(slot) != room.room_no.strip().upper()
                and room.room_no.strip().upper() not in SHARED_EXAM_ROOMS and (room.capacity is None or room.capacity >= pupils)]
        # Their own classroom first, then the smallest one that is known to be big enough.
        return min(fits, key=lambda room: (not (slot.section_id and room.section_id == slot.section_id), room.capacity is None, room.capacity or 0, room.room_no), default=None)

    def free_teacher(self, slot):
        busy = {one.teacher_id for one in self.at(slot.exam_date, slot.start_time, slot.end_time, slot)} | self.away(slot.exam_date)
        duties = Counter(one.teacher_id for one in self.slots)
        free = [user for user in self.teachers if user.pk not in busy and user.pk != slot.teacher_id]
        return min(free, key=lambda user: (duties[user.pk], person(user), user.pk), default=None)

    def free_time(self, slot):
        """Another day or hour this exam already uses, when the class, the room and the invigilator are all free."""
        length = datetime.combine(slot.exam_date, slot.end_time) - datetime.combine(slot.exam_date, slot.start_time)
        same_exam = [one for one in self.slots if one.exam_term_id == slot.exam_term_id]
        for date in sorted({one.exam_date for one in same_exam}, key=lambda day: (day < slot.exam_date, abs(day - slot.exam_date))):
            if holidays_for(self.school_id).filter(date__lte=date).filter(Q(end_date__isnull=True, date=date) | Q(end_date__gte=date)).exists():
                continue
            for start in sorted({one.start_time for one in same_exam}):
                finish = datetime.combine(date, start) + length
                if finish.date() != date or (date == self.today and start <= timezone.localtime().time()):
                    continue
                others = self.at(date, start, finish.time(), slot)
                if any(_same_class(one, slot) or (_room(slot) and _room(one) == _room(slot)) or (slot.teacher_id and one.teacher_id == slot.teacher_id) for one in others):
                    continue
                return date, start, finish.time()
        return None


def _first_that_can(pair, way):
    """The later one of the two moves, so what was planned first stays."""
    for slot in sorted(pair, key=lambda one: -one.pk):
        found = way(slot)
        if found:
            return slot, found
    return None, None


def _suggest(plan, kind, pair):
    if kind == "room":
        slot, room = _first_that_can(pair, plan.free_room)
        return slot and {"slot": slot.pk, "set": {"room": room.room_no}, "what": f"Move {what(slot)} to Room {room.room_no}", "why": f"Room {room.room_no} is free at that time"}
    if kind == "teacher":
        slot, user = _first_that_can(pair, plan.free_teacher)
        return slot and {"slot": slot.pk, "set": {"teacher_id": user.pk}, "what": f"Give {what(slot)} to {person(user)}", "why": f"{person(user)} has no exam duty at that time"}
    slot, moment = _first_that_can(pair, plan.free_time)
    if not slot:
        return None
    date, start, end = moment
    return {"slot": slot.pk, "set": {"exam_date": date, "start_time": start, "end_time": end},
            "what": f"Move {what(slot)} to {day_of(date)}, {start:%H:%M}–{end:%H:%M}", "why": "The class, the room and the invigilator are free then"}


def _clashes(plan, exam_term_id=None):
    for slots in plan.by_day.values():
        for i, a in enumerate(slots):
            for b in slots[i + 1:]:
                if (exam_term_id and exam_term_id not in (a.exam_term_id, b.exam_term_id)) or not _overlap(a, b.exam_date, b.start_time, b.end_time):
                    continue
                when = f"{day_of(a.exam_date)}, {max(a.start_time, b.start_time):%H:%M}"
                if _same_class(a, b):
                    yield "class", (a, b), f"{place(a if a.section_id else b)} has two exams at once", f"{a.subject.name} and {b.subject.name} overlap on {when}"
                    continue  # one of the two has to move, and that settles their room and invigilator as well
                if _room(a) and _room(a) == _room(b):
                    yield "room", (a, b), f"Room {a.room} is booked twice", f"{what(a)} and {what(b)} on {when}"
                if a.teacher_id and a.teacher_id == b.teacher_id:
                    yield "teacher", (a, b), f"{person(a.teacher)} has two exam duties at once", f"{what(a)} and {what(b)} on {when}"


def _rows(plan, exam_term_id=None, suggest=True, only=None):
    for kind, pair, title, detail in _clashes(plan, exam_term_id):
        key = f"{kind}-{pair[0].pk}-{pair[1].pk}"
        if only in (None, key):
            yield {
                "id": key, "kind": kind, "title": title, "detail": detail, "exam_date": pair[0].exam_date.isoformat(),
                "exams": [one.pk for one in pair], "fix": _suggest(plan, kind, pair) if suggest else None,
            }


def find(school_id, *, exam_term_id=None, teachers=(), suggest=True):
    """Clashes from today on: an exam that is over cannot be moved any more."""
    return list(_rows(_Plan(school_id, teachers), exam_term_id, suggest))


def settle(school, *, by, teachers, exam_term_id=None, clash_id=None, agreed=""):
    """Carry out one suggestion as it was shown (`agreed`), or every one. Returns what was done, in words."""
    from apps.communication import events

    done, touched, teachers = [], {}, list(teachers)
    with transaction.atomic():
        list(ExamRoutine.objects.select_for_update().filter(school=school, exam_date__gte=timezone.localdate()).values_list("pk", flat=True))
        for _ in range(1 if clash_id else ROUNDS):
            plan = _Plan(school.id, teachers)
            clash = next((one for one in _rows(plan, exam_term_id, only=clash_id) if one["fix"]), None)
            if clash_id and (clash is None or clash["fix"]["what"] != agreed):
                raise ValidationError({"detail": "The timetable has changed since this page was opened. Please look at the new suggestion."})
            if clash is None:
                break
            slot = next(one for one in plan.slots if one.pk == clash["fix"]["slot"])
            touched.setdefault(slot.pk, (slot.exam_date, slot.start_time, slot.end_time, slot.room, slot.teacher_id))
            for field, value in clash["fix"]["set"].items():
                setattr(slot, field, value)
            if "exam_date" in clash["fix"]["set"]:
                slot.exam_period = None  # the period belonged to the old hour
            slot.save()
            done.append(clash["fix"]["what"])
    for slot in ExamRoutine.objects.filter(pk__in=touched).select_related("exam_term", "school_class", "section", "subject", "teacher", "school"):
        events.exam_slot_changed(slot, touched[slot.pk], by=by)
    return done
