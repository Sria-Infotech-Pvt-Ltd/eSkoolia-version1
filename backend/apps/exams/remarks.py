"""Ready remarks for a marks sheet, one child at a time, for the teacher to choose from and change.

Each one is written from the child's own facts: this mark, the change since the last exam in the subject,
attendance and homework. Nothing is saved here; the teacher saves the sheet.
"""
from decimal import Decimal, InvalidOperation

from django.db.models import Count, Q

from apps.academics.models import HomeworkSubmission
from apps.attendance.models import StudentAttendance
from apps.attendance.rates import attended_percent, count_types
from apps.core.models import AcademicYear, Subject
from apps.core.smart_text import join_within, pick

from .marks import _setups, students_in
from .models import ExamMarkRegister, ExamSetup

CHOICES = 3
LIMIT = 255  # the size of the remarks box

OPENINGS = {
    90: ["Outstanding work in {subject}, {name}.", "{name} has a complete command of {subject}.", "An excellent result in {subject}. Well done, {name}.", "{name} works with care and it shows in {subject}."],
    75: ["Very good work in {subject}, {name}.", "{name} understands {subject} well.", "A strong result in {subject}. Well done, {name}.", "{name} is confident in {subject}."],
    60: ["Good work in {subject}, {name}.", "{name} has a sound grasp of {subject}.", "A good result in {subject} for {name}.", "{name} keeps up well in {subject}."],
    45: ["{name} knows the basics of {subject}.", "A fair result in {subject} for {name}.", "{name} can do more in {subject}.", "{name} is on the way in {subject}."],
    33: ["{name} has passed {subject} and needs more practice.", "{subject} needs more time from {name}.", "{name} finds parts of {subject} difficult.", "{name} needs a firmer base in {subject}."],
    0: ["{name} needs extra help in {subject}.", "{subject} is hard for {name} at the moment.", "{name} did not reach the pass mark in {subject} this time.", "{name} and {subject} need a fresh start together."],
}
NEXT_STEPS = {
    90: ["Try some harder problems to keep the interest high.", "Helping classmates will deepen this further.", "Keep up this standard.", "An olympiad or a project would be a good next step."],
    75: ["A little more care with details will bring the top marks.", "Regular revision will take this to excellent.", "Keep going like this.", "Attempting extra questions will help."],
    60: ["Daily practice will raise this further.", "Going over mistakes after each test will help.", "Asking questions in class will clear the last doubts.", "Neat, complete answers will bring more marks."],
    45: ["Twenty minutes of practice a day will make a clear difference.", "Solving past papers will build confidence.", "Revising each lesson on the same day will help.", "Please ask whenever something is not clear."],
    33: ["Let us start with the basics and practise a little every day.", "Extra practice at home will help.", "Please meet me to plan the next weeks.", "Short, regular study works best here."],
    0: ["Please meet me so that we can plan extra help.", "We will go over the basics together, step by step.", "Extra classes and daily practice are advised.", "With regular help at home and in school this can improve."],
}
ABSENT = [
    "{name} was absent for the {subject} exam. Please collect the paper and go through it at home.",
    "Absent for the {subject} exam. {name} can come to me with any questions on the paper.",
    "{name} missed the {subject} exam. The portion should be revised before the next one.",
]


def band(percent):
    return next(low for low in OPENINGS if percent >= low)


def observations(percent, before, attendance, homework):
    """What stands out about this child, most useful first."""
    found = []
    if before is not None and percent - before >= 8:
        found.append(f"A clear step up from {before:.0f}% to {percent:.0f}%.")
    if before is not None and before - percent >= 8:
        found.append(f"This is lower than the last exam ({before:.0f}% then, {percent:.0f}% now).")
    if attendance is not None and attendance < 80:
        found.append(f"Attendance is {attendance:.0f}%; coming every day will help.")
    if homework is not None and homework < 60:
        found.append("Several homework tasks were not completed.")
    if homework is not None and homework >= 90:
        found.append("Homework is always done.")
    if attendance is not None and attendance >= 95:
        found.append("Attendance is excellent.")
    return found


def remarks_for(name, subject, seed, *, percent=None, absent=False, before=None, attendance=None, homework=None):
    """The choices for one child; none while there is no mark yet."""
    words = {"name": name, "subject": subject}
    if absent:
        return [pick(ABSENT, *seed, turn=turn).format(**words) for turn in range(CHOICES)]
    if percent is None:
        return []
    level, noticed = band(percent), observations(percent, before, attendance, homework)
    return [
        join_within(
            LIMIT,
            pick(OPENINGS[level], *seed, "opening", turn=turn).format(**words),
            noticed[turn % len(noticed)] if noticed else "",
            pick(NEXT_STEPS[level], *seed, "next", turn=turn),
        )
        for turn in range(CHOICES)
    ]


def _number(value):
    try:
        number = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None
    return number if number.is_finite() else None


def suggest(school_id, exam_term_id, class_id, subject_id, section_id, rows):
    """{student id: [remark, ...]} for the marks as they are on the screen now, saved or not."""
    typed = {str(row.get("student")): row for row in rows if isinstance(row, dict)}
    students = [s for s in students_in(school_id, class_id, section_id) if str(s.id) in typed]
    ids = [s.id for s in students]
    subject = Subject.objects.filter(pk=subject_id, school_id=school_id).values_list("name", flat=True).first()
    if not students or not subject:
        return {}
    full = {str(setup.id): setup.exam_mark for setup in _setups(school_id, exam_term_id, class_id, subject_id)}

    # The last exam before this one in the subject, as a percentage of what that exam was marked out of.
    out_of = {}
    for setup in ExamSetup.objects.filter(school_id=school_id, subject_id=subject_id).exclude(exam_term_id=exam_term_id):
        key = (setup.exam_term_id, setup.school_class_id, setup.section_id)
        out_of[key] = out_of.get(key, 0) + setup.exam_mark
    earlier = {}
    for register in ExamMarkRegister.objects.filter(
        school_id=school_id, subject_id=subject_id, student_id__in=ids, is_absent=False,
    ).exclude(exam_term_id=exam_term_id).order_by("created_at"):
        whole = out_of.get((register.exam_term_id, register.school_class_id, register.section_id))
        if whole:
            earlier[register.student_id] = register.total_marks * 100 / whole

    year = AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
    came = StudentAttendance.objects.filter(school_id=school_id, student_id__in=ids)
    work = HomeworkSubmission.objects.filter(student_id__in=ids, homework__school_id=school_id, homework__subject_id_ref=subject_id)
    if year:
        came = came.filter(attendance_date__range=(year.start_date, year.end_date))
        work = work.filter(homework__academic_year=year)
    came = {row["student_id"]: attended_percent(**{k: v for k, v in row.items() if k != "student_id"}) for row in came.values("student_id").annotate(**count_types())}
    # Fewer than three tasks say nothing about a child.
    work = {row["student_id"]: row["done"] * 100 / row["given"] for row in work.values("student_id").annotate(
        given=Count("id", filter=~Q(complete_status="P")), done=Count("id", filter=Q(complete_status="C"))) if row["given"] >= 3}

    answer = {}
    for student in students:
        row = typed[str(student.id)]
        marks = row.get("marks") if isinstance(row.get("marks"), dict) else {}
        entered = {key: _number(mark) for key, mark in marks.items() if key in full}
        entered = {key: mark for key, mark in entered.items() if mark is not None and 0 <= mark <= full[key]}
        whole = sum(full[key] for key in entered)
        answer[student.id] = remarks_for(
            student.first_name.strip() or "The student", subject, (student.id, exam_term_id, subject_id),
            percent=float(sum(entered.values()) * 100 / whole) if whole else None, absent=bool(row.get("absent")),
            before=float(earlier[student.id]) if student.id in earlier else None,
            attendance=came.get(student.id), homework=work.get(student.id),
        )
    return answer
