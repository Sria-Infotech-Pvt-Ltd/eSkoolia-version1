"""A whole exam timetable in one go: every subject of every class gets a day, a room and an invigilator.

A draft keeps clear of holidays, school events, staff days, the weekly days off, other exams, rooms that are taken or
too small, and teachers who are on leave or already on duty. Nothing is stored until the office saves what it has seen.
"""
import hashlib
import json
from collections import Counter
from datetime import date as Date
from datetime import time as Time
from datetime import timedelta

from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.academics.models import ClassSubjectAssignment
from apps.core.models import Class, ClassRoom, Holiday, LevelScheduleConfig, Subject
from apps.hr.models import LeaveRequest
from apps.students.models import Student

from .clashes import person
from .models import SHARED_EXAM_ROOMS, ExamRoutine, ExamSetup, ExamType

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
USUAL_WEEK = ("mon", "tue", "wed", "thu", "fri", "sat")
LONGEST = 120  # days looked ahead


def _day(value, words):
    try:
        return Date.fromisoformat(str(value))
    except ValueError:
        raise ValidationError({"detail": words}) from None


def read_wishes(school, exam, data):
    """What the page asked for, checked: {first, rest, use, order, again, groups: [(class ids, start, end)]}"""
    if not isinstance(data, dict):
        raise ValidationError({"detail": "This could not be read. Please open the page again."})
    first = _day(data.get("first"), "Pick the first exam day.")
    if first <= timezone.localdate():
        raise ValidationError({"detail": "The first exam day has to be after today."})
    known = set(ExamSetup.objects.filter(school=school, exam_term=exam).values_list("school_class_id", flat=True))
    if not known:
        raise ValidationError({"detail": "Set up the exam first, so its classes and subjects are known."})
    groups, seen = [], set()
    try:
        for group in data["groups"]:
            class_ids = [int(one) for one in group["class_ids"]]
            start, end = Time.fromisoformat(group["start"]), Time.fromisoformat(group["end"])
            if not start < end:
                raise ValidationError({"detail": "Every exam has to end after it starts."})
            if not class_ids or seen & set(class_ids) or not known >= set(class_ids):
                raise ValidationError({"detail": "Every class needs one exam time. Please open the page again."})
            seen |= set(class_ids)
            groups.append((class_ids, start, end))
        rest = min(max(int(data.get("rest") or 0), 0), 7)
        order = [int(one) for one in data.get("order") or []]
    except (KeyError, TypeError, ValueError):
        raise ValidationError({"detail": "This could not be read. Please open the page again."}) from None
    if not groups:
        raise ValidationError({"detail": "Pick at least one class."})
    use = {_day(one, "This could not be read. Please open the page again.") for one in data.get("use") or []}
    return {"first": first, "rest": rest, "use": use, "order": order, "again": data.get("again") is True, "groups": groups}


THEME_DAYS = 4


class _Calendar:
    """On which days a class can write."""

    def __init__(self, school_id, year, first, use):
        self.use, last = use, first + timedelta(days=LONGEST)
        self.events = []
        for row in Holiday.objects.filter(Q(school_id=school_id) | Q(school__isnull=True), active_status=True, is_optional=False, date__lte=last).filter(
                Q(end_date__isnull=True, date__gte=first) | Q(end_date__gte=first)).prefetch_related("classes").order_by("date"):
            everyone = row.audience == Holiday.AUDIENCE_ALL
            if everyone and not row.is_day_off and row.start_time is None and ((row.end_date or row.date) - row.date).days >= THEME_DAYS - 1:
                continue  # a theme week runs beside the lessons, and so it can beside an exam
            closed = row.is_day_off and everyone
            self.events.append((row.date, row.end_date or row.date, row.name, closed, {one.pk for one in row.classes.all()}))
        self.weeks = {row.level_group: set(row.working_days) for row in LevelScheduleConfig.objects.filter(school_id=school_id, academic_year=year) if row.working_days} if year else {}
        self.seen = {}

    def reason(self, date, grade):
        """Why this class cannot write on that day, else None."""
        for first, last, name, closed, classes in self.events:
            if first <= date <= last and (not classes or grade.pk in classes) and (closed or date not in self.use):
                self.seen[date] = {"date": date.isoformat(), "why": name, "can_use": not closed}
                return name
        if DAYS[date.weekday()] not in self.weeks.get(grade.level, USUAL_WEEK) and date not in self.use:
            self.seen.setdefault(date, {"date": date.isoformat(), "why": "Weekly day off", "can_use": True})
            return "Weekly day off"
        return None


def draft(school, exam, year, teachers, wishes):
    """{papers, days, skipped, problems, token}"""
    grades = {row.pk: row for row in Class.objects.filter(school=school)}
    names = dict(Subject.objects.filter(school=school).values_list("id", "name"))
    rank = {subject_id: n for n, subject_id in enumerate(wishes["order"])}
    sizes = {(row["current_class_id"], row["current_section_id"]): row["n"] for row in Student.objects.filter(
        school=school, is_active=True, is_deleted=False).order_by().values("current_class_id", "current_section_id").annotate(n=Count("id"))}

    planned = list(ExamRoutine.objects.filter(school=school, exam_date__gte=min(wishes["first"], timezone.localdate())).values(
        "exam_term_id", "school_class_id", "section_id", "subject_id", "exam_date", "start_time", "end_time", "room", "teacher_id"))
    mine = {(s["school_class_id"], s["section_id"], s["subject_id"]): s["exam_date"] for s in ExamRoutine.objects.filter(school=school, exam_term=exam).values(
        "school_class_id", "section_id", "subject_id", "exam_date")}
    # Only days still to come are drafted anew; an exam that was held stays as it is.
    free_again = {key for key, date in mine.items() if wishes["again"] and date > timezone.localdate()}
    chosen = {class_id for class_ids, _, _ in wishes["groups"] for class_id in class_ids}
    others = [s for s in planned if not (s["exam_term_id"] == exam.pk and s["school_class_id"] in chosen
                                         and (s["school_class_id"], s["section_id"], s["subject_id"]) in free_again)]

    wanted = {}
    for class_id, section_id, section_name, subject_id in ExamSetup.objects.filter(school=school, exam_term=exam).order_by("section__name").values_list(
            "school_class_id", "section_id", "section__name", "subject_id").distinct():
        keys = {(class_id, section_id, subject_id), (class_id, None, subject_id)}
        if all(key not in mine or key in free_again for key in keys):
            wanted.setdefault(class_id, {}).setdefault(subject_id, []).append((section_id, section_name or "All"))

    calendar = _Calendar(school.pk, year, wishes["first"], wishes["use"])
    taken_days = {}
    for slot in others:
        taken_days.setdefault(slot["school_class_id"], set()).add(slot["exam_date"])
    papers, problems = [], []
    for class_ids, start, end in wishes["groups"]:
        for class_id in class_ids:
            grade, date = grades[class_id], wishes["first"]
            for subject_id in sorted(wanted.get(class_id, {}), key=lambda pk: (rank.get(pk, len(rank)), names[pk])):
                while (date - wishes["first"]).days < LONGEST and (date in taken_days.get(class_id, ()) or calendar.reason(date, grade)):
                    date += timedelta(days=1)
                if (date - wishes["first"]).days >= LONGEST:
                    problems.append(f"No day was found for {names[subject_id]}, {grade.name}.")
                    continue
                papers += [{"date": date, "start": start, "end": end, "class_id": class_id, "class_name": grade.name, "order": grade.numeric_order, "section_id": section_id,
                            "section_name": section_name, "subject_id": subject_id, "subject": names[subject_id], "students": sizes.get((class_id, section_id), 0), "room": "", "teacher_id": None, "teacher": ""}
                           for section_id, section_name in wanted[class_id][subject_id]]
                date += timedelta(days=1 + wishes["rest"])

    papers.sort(key=lambda one: (one["date"], one["start"], one["order"], one["class_name"], one["section_name"]))
    _give_rooms(school, papers, others, problems)
    _give_invigilators(school, papers, others, teachers, problems)
    last = max((one["date"] for one in papers), default=wishes["first"])
    rows = [{**one, "date": one["date"].isoformat(), "start": f"{one['start']:%H:%M}", "end": f"{one['end']:%H:%M}"} for one in papers]
    return {
        "papers": rows, "problems": problems, "kept": len([key for key in mine if key[0] in chosen and key not in free_again]),
        "skipped": [one for day, one in sorted(calendar.seen.items()) if day <= last],
        "token": hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()[:24],
    }


def _busy(others, papers, field):
    """{day: [(start, end, value)]} of what is already given away"""
    found = {}
    for slot in others:
        if slot[field]:
            found.setdefault(slot["exam_date"], []).append((slot["start_time"], slot["end_time"], slot[field]))
    return found


def _at(busy, paper):
    return {value for start, end, value in busy.get(paper["date"], ()) if start < paper["end"] and paper["start"] < end}


def _take(busy, paper, value):
    busy.setdefault(paper["date"], []).append((paper["start"], paper["end"], value))


def _give_rooms(school, papers, others, problems):
    rooms = [room for room in ClassRoom.objects.filter(school=school, active_status=True).order_by("room_no") if room.room_no.strip().upper() not in SHARED_EXAM_ROOMS]
    if not rooms:
        return
    own = {room.section_id: room for room in rooms if room.section_id}
    busy, without = _busy(others, papers, "room"), Counter()
    for day in busy:
        busy[day] = [(start, end, room.strip().upper()) for start, end, room in busy[day]]

    def fits(room, paper):
        return (room.capacity is None or room.capacity >= paper["students"]) and room.room_no.strip().upper() not in _at(busy, paper)

    def give(paper, room):
        paper["room"] = room.room_no
        _take(busy, paper, room.room_no.strip().upper())

    for paper in papers:  # their own classroom first, so nobody else is put into it
        room = own.get(paper["section_id"])
        if room and fits(room, paper):
            give(paper, room)
    for paper in sorted((one for one in papers if not one["room"]), key=lambda one: -one["students"]):
        room = min((one for one in rooms if fits(one, paper)), key=lambda one: (one.capacity is None, one.capacity or 0, one.room_no), default=None)
        if room:
            give(paper, room)
        else:
            without[paper["date"]] += 1
    problems += [f"{day:%d %b}: {count} {'exam has' if count == 1 else 'exams have'} no free room that is big enough." for day, count in sorted(without.items())]


def _give_invigilators(school, papers, others, teachers, problems):
    teachers = sorted(teachers, key=lambda user: (person(user), user.pk))
    if not teachers or not papers:
        return
    busy, without = _busy(others, papers, "teacher_id"), Counter()
    duties = Counter(slot["teacher_id"] for slot in others if slot["teacher_id"])
    leave = list(LeaveRequest.objects.filter(school=school, status=LeaveRequest.STATUS_APPROVED, to_date__gte=papers[0]["date"]).values_list("staff__user_id", "from_date", "to_date"))
    teaches = set(ClassSubjectAssignment.objects.filter(school=school, active_status=True).values_list("teacher_id", "school_class_id", "subject_id"))
    for paper in papers:
        out = _at(busy, paper) | {user_id for user_id, first, last in leave if first <= paper["date"] <= last}
        # A teacher does not watch over their own subject when somebody else is free, and duties are shared evenly.
        user = min((one for one in teachers if one.pk not in out), key=lambda one: ((one.pk, paper["class_id"], paper["subject_id"]) in teaches, duties[one.pk]), default=None)
        if user is None:
            without[paper["date"]] += 1
            continue
        paper["teacher_id"], paper["teacher"] = user.pk, person(user)
        duties[user.pk] += 1
        _take(busy, paper, user.pk)
    problems += [f"{day:%d %b}: {count} {'exam has' if count == 1 else 'exams have'} no free invigilator." for day, count in sorted(without.items())]


def save(school, exam, year, teachers, wishes, token, *, by):
    """Store the draft that was shown. Call inside a transaction."""
    from apps.communication import events

    ExamType.objects.select_for_update().get(pk=exam.pk)
    result = draft(school, exam, year, teachers, wishes)
    if result["token"] != token:
        raise ValidationError({"detail": "Something changed since this timetable was drafted. Please look at the new draft."})
    now = {(slot.school_class_id, slot.section_id, slot.subject_id): slot for slot in ExamRoutine.objects.select_for_update(of=("self",)).filter(
        school=school, exam_term=exam).select_related("exam_term", "school_class", "section", "subject", "teacher", "school")}
    new, moved, families = [], [], Q()
    for paper in result["papers"]:
        values = {"exam_date": Date.fromisoformat(paper["date"]), "start_time": Time.fromisoformat(paper["start"]), "end_time": Time.fromisoformat(paper["end"]),
                  "room": paper["room"], "teacher_id": paper["teacher_id"]}
        slot = now.pop((paper["class_id"], paper["section_id"], paper["subject_id"]), None)
        if slot is None:
            new.append(ExamRoutine(school=school, academic_year=year, exam_term=exam, school_class_id=paper["class_id"], section_id=paper["section_id"], subject_id=paper["subject_id"], **values))
            continue
        before = (slot.exam_date, slot.start_time, slot.end_time, slot.room, slot.teacher_id)
        if before != tuple(values.values()):
            for field, value in values.items():
                setattr(slot, field, value)
            slot.exam_period = None
            moved.append(slot)
            if before[:4] != tuple(values.values())[:4]:
                families |= Q(current_class_id=slot.school_class_id, current_section_id=slot.section_id) if slot.section_id else Q(current_class_id=slot.school_class_id)
    # Whole-class exams that are now planned section by section
    replaced = [slot.pk for (class_id, section_id, subject_id), slot in now.items()
                if section_id is None and any(p["class_id"] == class_id and p["subject_id"] == subject_id for p in result["papers"])]
    ExamRoutine.objects.filter(pk__in=replaced).delete()
    ExamRoutine.objects.bulk_update(moved, ["exam_date", "start_time", "end_time", "room", "teacher", "exam_period"], batch_size=500)
    ExamRoutine.objects.bulk_create(new, batch_size=500)
    on_duty = {paper["teacher_id"] for paper in result["papers"]} - {None}
    events.exam_timetable_drafted(school, exam, [user for user in teachers if user.pk in on_duty], families, by=by)
    return {"saved": len(result["papers"]), "moved": len(moved), "problems": result["problems"]}
