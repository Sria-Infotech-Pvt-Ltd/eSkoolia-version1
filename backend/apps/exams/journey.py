"""An exam from start to finish, as the few steps the office takes: what is done, what is next, and where to do it."""
from datetime import timedelta

from django.db.models import Max, Min
from django.utils import timezone

from . import clashes
from .models import AdmitCard, Exam, ExamResultPublish, ExamRoutine, ExamSetup, ExamType
from .overview import ExamBook, progress

SETUP, TIMETABLE, CARDS = "/exams/setup", "/exams/schedule?step=1", "/exams/schedule?step=2"
CONDUCT, MARKS, RESULTS = "/exams/marks-register-create?step=1", "/exams/marks-register-create?step=2", "/exams/result-publish?step=2"


RECENT = timedelta(days=60)  # an exam left unfinished longer than this no longer comes before the next one


def _unpublished(term):
    """Whether a class that writes this exam still waits for its results."""
    written = ExamSetup.objects.filter(exam_term=term).order_by().values_list("school_class_id", "section_id").distinct()
    out = ExamResultPublish.objects.filter(exam_term=term, is_published=True).values_list("school_class_id", "section_id")
    return bool(set(written) - set(out))


def _many(count, one, many=None):
    return f"{count} {one if count == 1 else many or one + 's'}"


def exams_of(school_id):
    """This year's exams with their days, and the one to look at: running today, else held and not finished, else the next, else the last held."""
    spans = {row["exam_term_id"]: (row["first"], row["last"]) for row in ExamRoutine.objects.filter(
        school_id=school_id).order_by().values("exam_term_id").annotate(first=Min("exam_date"), last=Max("exam_date"))}
    rows = list(ExamType.objects.filter(school_id=school_id, active_status=True).order_by("id"))
    today = timezone.localdate()
    dated = [(spans[row.pk], row) for row in rows if row.pk in spans]
    running = [row for (first, last), row in dated if first <= today <= last]
    coming = [row for _, row in sorted(((span[0], row.pk), row) for span, row in dated if span[0] > today)]
    held = [row for _, row in sorted((((span[1], row.pk), row) for span, row in dated if span[1] < today), reverse=True)]
    open_still = [row for row in held if today - spans[row.pk][1] <= RECENT and _unpublished(row)]
    chosen = next(iter(running + open_still + coming + held + rows[::-1]), None)
    return [{"id": row.pk, "title": row.title, "first": spans.get(row.pk, (None, None))[0], "last": spans.get(row.pk, (None, None))[1]} for row in rows], chosen


def _step(key, title, state, text, button, link, *, done=0, total=0):
    """state: done | now (can be worked on) | later (waits for an earlier step or for the exam day)"""
    return {"key": key, "title": title, "state": state, "text": text, "button": button, "link": link, "done": done, "total": total}


def next_step(steps):
    """The step to work on. Once marks come in, they matter more than a roll call that was missed."""
    open_steps = [one["key"] for one in steps if one["state"] == "now"]
    if "marks" in open_steps and next(one["done"] for one in steps if one["key"] == "marks"):
        open_steps = [key for key in open_steps if key != "roll"]
    return next(iter(open_steps), None)


def journey(school_id, term):
    """(steps, attention, board, days) of one exam."""
    book, today = ExamBook(school_id, term.pk), timezone.localdate()
    sections = [book.summary(where) for where in book.places]
    papers = [paper for one in sections for paper in one["papers"] if paper["status"] != "no_setup"]
    crossed = clashes.find(school_id, exam_term_id=term.pk, suggest=False)
    classes = ExamSetup.objects.filter(school_id=school_id, exam_term=term).values("school_class").distinct().count()
    dated = [paper for paper in papers if paper["exam_date"]]
    held = [paper for paper in dated if paper["held"]]
    over = bool(dated) and max(paper["exam_date"] for paper in dated) < today.isoformat()
    students = sum(one["students"] for one in sections if one["subjects"])
    attention, steps = [], []
    exam_classes = [one for one in sections if one["subjects"]]
    out = sum(one["published"] for one in exam_classes)
    finished = bool(exam_classes) and out == len(exam_classes)  # a student who joins afterwards does not open it again

    steps.append(_step("setup", "Set up", "done" if classes else "now",
                       f"{_many(classes, 'class', 'classes')}, {_many(len({p['subject_id'] for p in papers}), 'subject')}" if classes else "Choose the classes, subjects and marks",
                       "Change" if classes else "Set it up", SETUP, done=classes, total=classes))

    whole = bool(papers) and len(dated) == len(papers)
    steps.append(_step("timetable", "Timetable", "later" if not papers else "done" if whole and not crossed else "now",
                       "After the setup" if not papers else f"{_many(len(crossed), 'clash', 'clashes')} to settle" if crossed
                       else "Every subject has its day" if whole else f"{_many(len(papers) - len(dated), 'subject')} without a day",
                       "Settle the clashes" if crossed else "Look at it" if whole else "Make the timetable", TIMETABLE, done=len(dated), total=len(papers)))
    attention += [{"severity": "danger", "title": one["title"], "detail": one["detail"], "link": TIMETABLE} for one in crossed[:4]]

    cards = AdmitCard.objects.filter(school_id=school_id, exam_term=term).values("student").distinct().count()
    steps.append(_step("cards", "Admit cards", "done" if over or (cards and cards >= students) else "now" if dated else "later",
                       f"{_many(students - cards, 'student')} still without a card" if cards and cards < students and not over else f"Made for {_many(cards, 'student')}" if cards else "The exam is over" if over else "Not made yet" if dated else "After the timetable",
                       "Look at them" if cards and (over or cards >= students) else "Make the rest" if cards else "Make the cards", CARDS, done=min(cards, students), total=students))

    called = [paper for paper in held if paper["called"] >= paper["students"]]
    steps.append(_step("roll", "Roll calls", "later" if not held else "done" if finished else "now" if len(called) < len(held) else "done" if over else "later",
                       "On the exam days" if not held else f"{len(called)} of {len(held)} taken", "Take a roll call", CONDUCT, done=len(called), total=len(held)))

    marks = progress(book)
    is_open = Exam.objects.filter(school_id=school_id, exam_type=term, status=Exam.STATUS_MARKS_OPEN).exists()
    entered, expected = marks["total_entered"], marks["total_expected"]
    complete = finished or bool(expected) and entered >= expected
    can_enter = bool(held) or is_open or entered
    steps.append(_step("marks", "Marks", "done" if complete else "now" if can_enter else "later",
                       "All in" if complete else "After the first exam" if not can_enter else f"{marks['percent']}% in" if is_open or entered else "Not open for teachers yet",
                       "Look at them" if complete else "See who is missing" if is_open or entered else "Open for teachers", MARKS if is_open or entered else SETUP, done=entered, total=expected))
    late = {(p["teacher_name"] or f"{p['subject_name']}, {p['class_name']}-{p['section_name']}") for p in papers if p["held"] and p["status"] != "complete"}
    if is_open and late:
        attention.append({"severity": "warn", "title": f"{_many(len(late), 'teacher')} still to hand in marks", "detail": ", ".join(sorted(late)[:3]) + (" and others" if len(late) > 3 else ""), "link": MARKS})

    flags = sum(one["flags"] + one["given_back"] for one in exam_classes)
    ready = sum(one["state"] in ("ready", "sign_off", "check") for one in exam_classes)
    steps.append(_step("results", "Results", "done" if finished else "now" if ready else "later",
                       f"{out} of {len(exam_classes)} published" if out else f"{_many(ready, 'class', 'classes')} ready to check" if ready else "When the marks are in",
                       "Look at them" if out and not ready else "Check and publish", RESULTS, done=out, total=len(exam_classes)))
    if flags:
        attention.append({"severity": "info", "title": f"{_many(flags, 'mark')} to check before results go out", "detail": term.title, "link": RESULTS})
    return steps, attention, [_tile(one) for one in exam_classes], _days(papers, crossed)


STATE_WORDS = {"published": "Published", "ready": "Ready to publish", "sign_off": "Ready to check", "check": "Marks to check"}


def _tile(one):
    """One class on the board: how far it is, in one word and one number."""
    papers = [paper for paper in one["papers"] if paper["status"] != "no_setup"]
    entered, expected = sum(paper["entered"] for paper in papers), sum(paper["total"] for paper in papers)
    dated = sum(bool(paper["exam_date"]) for paper in papers)
    started = entered or any(paper["held"] for paper in papers)
    state = one["state"] if one["state"] != "marks" else "marks" if started else "planned" if dated == len(papers) else "undated"
    return {
        **{name: one[name] for name in ("class_id", "class_name", "section_id", "section_name", "class_teacher", "students", "average", "average_before", "pass_rate")},
        "state": state, "percent": entered * 100 // expected if expected else 0,
        "text": STATE_WORDS.get(state) or (f"{entered * 100 // expected if expected else 0}% of marks in" if state == "marks" else "Timetable ready" if state == "planned" else f"{_many(len(papers) - dated, 'subject')} without a day"),
    }


def _days(papers, crossed):
    """Every exam day with the classes writing that day."""
    clashes_on, days = {one["exam_date"] for one in crossed}, {}
    for paper in papers:
        if paper["exam_date"]:
            days.setdefault(paper["exam_date"], []).append(paper)
    return [{
        "date": date, "classes": len({(p["class_id"], p["section_id"]) for p in rows}), "students": sum(p["students"] for p in rows),
        "subjects": sorted({p["subject_name"] for p in rows}), "clash": date in clashes_on, "held": rows[0]["held"],
        "called": sum(p["called"] >= p["students"] for p in rows), "papers": len(rows),
    } for date, rows in sorted(days.items())]
