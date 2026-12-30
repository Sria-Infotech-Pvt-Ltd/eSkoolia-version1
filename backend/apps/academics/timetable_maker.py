"""Fills the empty periods of one section's week.

Each subject gets its periods per week from Subjects setup, spread over the week instead of bunched on one day.
The class teacher takes the first period where they can, lighter subjects come later in the day, and a teacher
who already teaches somewhere else at that time is never used. Periods that are already filled are left alone.
A subject that has no teacher yet keeps its share of the week free, so nobody else's lessons take its place.
"""
import random
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from django.db.models import Q

from apps.core.models import AcademicYear, ClassPeriod, LevelScheduleConfig

from .models import ClassRoutineSlot, ClassSubjectAssignment, ClassSubjectEntry, ClassTeacherAssignment

DAY_NAMES = {"mon": "monday", "tue": "tuesday", "wed": "wednesday", "thu": "thursday", "fri": "friday", "sat": "saturday", "sun": "sunday"}
USUAL_PERIODS = 5  # what Subjects setup starts with
LIGHT_TYPES = {ClassSubjectEntry.TYPE_SPORT, ClassSubjectEntry.TYPE_CLUB, ClassSubjectEntry.TYPE_CO_CURRICULAR}
LIGHT_NAMES = re.compile(r"\b(physical education|p\.?e\.?|sports?|games?|yoga|art|craft|drawing|music|dance|library|club)\b", re.I)
TRIES = 24  # the best of this many weeks is kept; the same input always gives the same week


class CannotPlan(Exception):
    """Something has to be set up first."""


@dataclass
class Subject:
    id: int
    name: str
    teachers: list  # user ids that may teach it here
    weekly: int
    light: bool = False


@dataclass
class Week:
    days: list
    periods: list  # objects with start_time and end_time, in order
    subjects: list
    busy: dict = field(default_factory=dict)  # (teacher, day) -> [(start, end)] elsewhere
    taken: dict = field(default_factory=dict)  # (day, period index) -> subject id already there
    class_teacher: int | None = None

    def free(self, teacher, day, n):
        period = self.periods[n]
        return not any(start < period.end_time and end > period.start_time for start, end in self.busy.get((teacher, day), ()))


def shares(subjects, already, room):
    """How many of the empty periods each subject gets: in proportion to its weekly periods, at least one each."""
    wanted = {s.id: max(s.weekly - already[s.id], 0) for s in subjects}
    if not any(wanted.values()):
        wanted = {s.id: s.weekly for s in subjects}
    total = sum(wanted.values())
    exact = {key: want * room / total for key, want in wanted.items()}
    got = {key: int(value) for key, value in exact.items()}
    for key in sorted(exact, key=lambda k: (got[k] == 0 and wanted[k] > 0, exact[k] - got[k], wanted[k]), reverse=True)[: room - sum(got.values())]:
        got[key] += 1
    return got


def _one_week(week, target, open_slots, rng):
    left, on_day, placed, load = dict(target), defaultdict(Counter), {}, Counter()
    for (day, n), subject in week.taken.items():
        on_day[day][subject] += 1
    at = dict(week.taken)
    order = sorted(open_slots, key=lambda slot: (sum(any(week.free(t, *slot) for t in s.teachers) for s in week.subjects), rng.random()))
    last = max(len(week.periods) - 1, 1)
    score = 0.0
    for day, n in order:
        best, best_score = None, None
        for subject in week.subjects:
            if left[subject.id] <= 0:
                continue
            teachers = [t for t in subject.teachers if week.free(t, day, n)]
            if not teachers:
                continue
            value = left[subject.id] + rng.random()
            if on_day[day][subject.id]:
                value -= 12 * on_day[day][subject.id] ** 2
                if subject.id in (at.get((day, n - 1)), at.get((day, n + 1))):
                    value -= 4
            value += 2.5 * (n / last) if subject.light else 1.5 * (1 - n / last)
            teacher = min(teachers, key=lambda t: load[(t, day)])
            if n == 0 and week.class_teacher in teachers:
                teacher, value = week.class_teacher, value + 6
            if best_score is None or value > best_score:
                best, best_score = (subject, teacher), value
        if best is None:
            score -= 100
            continue
        subject, teacher = best
        placed[(day, n)] = at[(day, n)] = best[0].id
        placed[(day, n)] = best
        left[subject.id] -= 1
        if on_day[day][subject.id]:
            score -= 5 * on_day[day][subject.id] ** 2
        on_day[day][subject.id] += 1
        load[(teacher, day)] += 1
        score += 1 if n == 0 and teacher == week.class_teacher else 0
    return score, placed


def _fill_gaps(week, target, placed, open_slots):
    """A period left empty because only subjects that already have their share are free then: one of those takes it,
    and gives one of its other periods to a subject that is still short."""
    given = Counter(subject.id for subject, _teacher in placed.values())
    kept = sum(target[subject.id] for subject in week.subjects if not subject.teachers)
    gaps = [slot for slot in open_slots if slot not in placed]
    for gap in gaps[: max(len(gaps) - kept, 0)]:
        for subject in sorted(week.subjects, key=lambda s: given[s.id] - target[s.id]):
            teacher = next((t for t in subject.teachers if week.free(t, *gap)), None)
            if teacher is None:
                continue
            move = next((
                (slot, other, taker) for slot, (holder, _t) in placed.items() if holder.id == subject.id
                for other in week.subjects if other.teachers and given[other.id] < target[other.id]
                for taker in other.teachers if week.free(taker, *slot)
            ), None)
            placed[gap] = (subject, teacher)
            given[subject.id] += 1
            if move:
                slot, other, taker = move
                placed[slot] = (other, taker)
                given[subject.id] -= 1
                given[other.id] += 1
            break
    return placed


def _spread(week, placed):
    """Swaps two lessons of different days while that puts the same subject on one day less often."""
    count = Counter((day, subject.id) for (day, _n), (subject, _t) in placed.items()) + Counter((day, s) for (day, _n), s in week.taken.items())
    crowded = [slot for slot, (subject, _t) in placed.items() if count[(slot[0], subject.id)] > 1]
    for slot in crowded:
        subject, teacher = placed[slot]
        if count[(slot[0], subject.id)] < 2:
            continue
        for other, (lesson, taker) in placed.items():
            if other[0] == slot[0] or lesson.id == subject.id:
                continue
            here, there = slot[0], other[0]
            gain = count[(here, subject.id)] - 1 - count[(there, subject.id)] + count[(there, lesson.id)] - 1 - count[(here, lesson.id)]
            if gain > 0 and week.free(teacher, *other) and week.free(taker, *slot):
                placed[slot], placed[other] = (lesson, taker), (subject, teacher)
                count.update({(here, lesson.id): 1, (there, subject.id): 1})
                count.subtract({(here, subject.id): 1, (there, lesson.id): 1})
                break
    return placed


def plan(week):
    """{(day, period index): (Subject, teacher id)} for every empty period that somebody can take."""
    open_slots = [(day, n) for day in week.days for n in range(len(week.periods)) if (day, n) not in week.taken]
    if not open_slots or not week.subjects:
        return {}
    target = shares(week.subjects, Counter(week.taken.values()), len(open_slots))
    best = max((_one_week(week, target, open_slots, random.Random(seed)) for seed in range(TRIES)), key=lambda result: result[0])
    return _spread(week, _fill_gaps(week, target, best[1], open_slots))


def fill_section(school_id, section, year_id=None):
    """Creates the missing timetable entries of a section. Returns (created, empty, waiting): the periods still
    empty and the subjects without a teacher, both as readable names."""
    grade = section.school_class
    years = AcademicYear.objects.filter(school_id=school_id)
    year = years.filter(pk=year_id).first() if year_id else years.filter(is_current=True).first()
    if year_id and not year:
        raise CannotPlan("This academic year was not found.")
    in_year = Q(academic_year=year) | Q(academic_year__isnull=True) if year else Q()

    catalogue = {}
    for entry in ClassSubjectEntry.objects.filter(school_id=school_id, school_class=grade, active_status=True):
        for word in (entry.name, entry.code):
            if word:
                catalogue.setdefault(word.strip().lower(), entry)
    subjects, listed = {}, set()
    for row in ClassSubjectAssignment.objects.filter(in_year, Q(section=section) | Q(section__isnull=True), school_id=school_id, school_class=grade,
                                                     active_status=True).select_related("subject", "teacher").order_by("subject__name", "id"):
        entry = catalogue.get(row.subject.name.strip().lower()) or catalogue.get((row.subject.code or "").strip().lower())
        subject = subjects.setdefault(row.subject_id, Subject(
            row.subject_id, row.subject.name, [], entry.periods_per_week if entry else USUAL_PERIODS,
            entry.subject_type in LIGHT_TYPES if entry else bool(LIGHT_NAMES.search(row.subject.name))))
        if entry:
            listed.add(entry.id)
        if row.teacher and row.teacher.is_active and row.teacher_id not in subject.teachers:
            subject.teachers.append(row.teacher_id)
        if row.is_optional and not subject.teachers:
            subject.weekly = 0  # not every section offers it
    # Compulsory subjects of the class that nobody was assigned to at all; they have no subject record to use, so -id.
    for entry in {e.id: e for e in catalogue.values()}.values():
        if entry.subject_type == ClassSubjectEntry.TYPE_CORE and entry.id not in listed:
            subjects[-entry.id] = Subject(-entry.id, entry.name, [], entry.periods_per_week)
    subjects = [s for s in subjects.values() if s.weekly > 0]
    waiting = [s.name for s in subjects if not s.teachers]
    if len(waiting) == len(subjects):
        raise CannotPlan("No teacher is assigned to a subject of this section yet. Do this in Staff Assignment first.")

    level = LevelScheduleConfig.objects.filter(school_id=school_id, academic_year=year, level_group=grade.level).first() if year and getattr(grade, "level", None) else None
    periods = list(ClassPeriod.objects.filter(school_id=school_id, period_type="class", is_break=False).order_by("start_time"))
    if level and level.periods_per_day:
        periods = periods[: level.periods_per_day]
    if not periods:
        raise CannotPlan("No class periods are set up for this school yet.")
    days = [DAY_NAMES[d] for d in (level.working_days if level and level.working_days else ["mon", "tue", "wed", "thu", "fri"]) if d in DAY_NAMES]

    slots = ClassRoutineSlot.objects.filter(in_year, school_id=school_id, active_status=True)
    taken = {}
    for slot in slots.filter(school_class=grade, section=section):
        for n, period in enumerate(periods):
            if slot.start_time < period.end_time and slot.end_time > period.start_time:
                taken[(slot.day, n)] = slot.subject_id
    busy = defaultdict(list)
    everyone = {t for s in subjects for t in s.teachers}
    for teacher, day, start, end in slots.filter(teacher_id__in=everyone).exclude(school_class=grade, section=section).values_list("teacher_id", "day", "start_time", "end_time"):
        busy[(teacher, day)].append((start, end))
    head = ClassTeacherAssignment.objects.filter(in_year, school_id=school_id, school_class=grade, section=section, active_status=True).values_list("teacher_id", flat=True).first()

    week = Week(days, periods, subjects, busy, taken, head)
    chosen = plan(week)
    created = ClassRoutineSlot.objects.bulk_create([
        ClassRoutineSlot(school_id=school_id, academic_year=year, school_class=grade, section=section, subject_id=subject.id, teacher_id=teacher,
                         day=day, period=periods[n], start_time=periods[n].start_time, end_time=periods[n].end_time)
        for (day, n), (subject, teacher) in sorted(chosen.items(), key=lambda item: (days.index(item[0][0]), item[0][1]))
    ])
    empty = [f"{day.title()}, {periods[n].period}" for day in days for n in range(len(periods)) if (day, n) not in taken and (day, n) not in chosen]
    return created, empty, waiting
