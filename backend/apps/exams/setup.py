"""Which classes sit an exam, in which subjects, and how each is marked (its parts, such as Theory 80 + Practical 20).

`plan` gives the whole exam with a ready suggestion for every class, so the office only changes what is different;
`save_plan` makes the exam exactly that, all or nothing. Marks hang on these rows, so a part that stays is updated in
place, and one that has marks can neither be removed nor be given a highest mark below one already entered.
"""
from collections import Counter
from decimal import Decimal, InvalidOperation

from django.db.models import Max, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.academics.models import ClassSubjectAssignment
from apps.core.models import Class, Section, Subject
from apps.students.models import Student

from . import boards
from .models import ExamMarkRegisterPart, ExamSetup, ExamType

# ── Changing ─────────────────────────────────────────────────────────────────

def _why(row, reason):
    return f"{row.exam_title} in {row.subject.name}, {row.school_class.name}, {reason}"


def _change(school, academic_year, user, exam_term_id, rows, wanted):
    """Turn `rows` into `wanted` ({(class, section, subject): [(title, highest mark)]}). Call inside a transaction."""
    for parts in wanted.values():
        titles = [title.casefold() for title, _ in parts]
        if len(set(titles)) != len(titles):
            raise ValidationError({"exam_title": "Give each part of the exam a different name."})
    want = {(*where, title): highest for where, parts in wanted.items() for title, highest in parts}
    now = {(row.school_class_id, row.section_id, row.subject_id, row.exam_title): row
           for row in rows.select_for_update(of=("self",)).select_related("subject", "school_class")}

    gone = [row for key, row in now.items() if key not in want]
    changed = [row for key, row in now.items() if key in want and row.exam_mark != want[key]]
    entered = dict(ExamMarkRegisterPart.objects.filter(exam_setup__in=[*gone, *changed]).order_by().values_list("exam_setup").annotate(Max("marks")))
    for row in gone:
        if row.pk in entered:
            raise ValidationError({"exam_title": _why(row, "cannot be removed, because marks are already entered for it.")})
    for row in changed:
        highest = want[(row.school_class_id, row.section_id, row.subject_id, row.exam_title)]
        if (entered.get(row.pk) or 0) > highest:
            raise ValidationError({"exam_mark": _why(row, f"cannot be out of {highest:g}, because a higher mark is already entered.")})
        row.exam_mark, row.updated_at = highest, timezone.now()

    ExamSetup.objects.filter(pk__in=[row.pk for row in gone]).delete()
    ExamSetup.objects.bulk_update(changed, ["exam_mark", "updated_at"], batch_size=500)
    ExamSetup.objects.bulk_create([
        ExamSetup(school=school, academic_year=academic_year, exam_term_id=exam_term_id, school_class_id=class_id, section_id=section_id,
                  subject_id=subject_id, exam_title=title, exam_mark=highest, created_by=user)
        for (class_id, section_id, subject_id, title), highest in want.items() if (class_id, section_id, subject_id, title) not in now], batch_size=500)


def set_parts(school, academic_year, user, exam_term_id, class_id, section_id, subject_id, parts):
    """Make `parts` ([(title, highest mark)]) the exam's parts for one class and subject. Call inside a transaction."""
    rows = ExamSetup.objects.filter(school=school, exam_term_id=exam_term_id, school_class_id=class_id, section_id=section_id, subject_id=subject_id)
    _change(school, academic_year, user, exam_term_id, rows, {(class_id, section_id, subject_id): parts})


def remove_setup(rows):
    if ExamMarkRegisterPart.objects.filter(exam_setup__in=rows).exists():
        raise ValidationError({"detail": "This exam's setup cannot be deleted, because marks are already entered for it."})
    rows.delete()


# ── The whole exam at once ───────────────────────────────────────────────────

def _blocks(rows):
    """[{class_id, section_ids, subjects}]: sections of a class that are set up alike stand together."""
    found = {}
    for row in rows:
        found.setdefault((row.school_class_id, row.section_id), {}).setdefault(row.subject_id, []).append((row.exam_title, row.exam_mark))
    groups = {}
    for (class_id, section_id), subjects in found.items():
        alike = tuple(sorted((subject_id, tuple(parts)) for subject_id, parts in subjects.items()))
        groups.setdefault((class_id, alike), []).append(section_id)
    return [_block(class_id, sorted(section_ids), subjects) for (class_id, subjects), section_ids in groups.items()]


def _block(class_id, section_ids, subjects):
    return {"class_id": class_id, "section_ids": section_ids, "subjects": [
        {"subject_id": subject_id, "parts": [{"name": title, "marks": f"{highest.normalize():f}"} for title, highest in parts]} for subject_id, parts in subjects]}


def _token(rows):
    """Changes whenever the setup does, so an old page cannot overwrite somebody else's work."""
    last = rows.aggregate(last=Max("updated_at"))["last"]
    return f"{rows.count()}-{last.isoformat() if last else ''}"


def _studied(school_id, year):
    """{class: subjects taught there}"""
    found = {}
    for class_id, subject_id in ClassSubjectAssignment.objects.filter(
            Q(academic_year=year) | Q(academic_year__isnull=True), school_id=school_id, active_status=True).order_by("subject__name").values_list("school_class_id", "subject_id"):
        found.setdefault(class_id, {})[subject_id] = True
    return {class_id: list(subjects) for class_id, subjects in found.items()}


def plan(school, exam, year, like=None):
    """Everything the page needs in one answer. `like`: the exam to start from; None picks one, 0 starts afresh."""
    mine = ExamSetup.objects.filter(school=school, exam_term=exam)
    others = list(ExamType.objects.filter(school=school, setup_items__isnull=False).exclude(pk=exam.pk).select_related("academic_year").distinct().order_by("-id"))
    if like is None:
        # The same exam of an earlier year, else the last one that was set up.
        source = next((one for one in others if one.title.casefold() == exam.title.casefold()), None) or next(iter(others), None)
    else:
        source = next((one for one in others if one.pk == like), None)

    students = Counter(Student.objects.filter(school=school, is_active=True, is_deleted=False, current_section__isnull=False).values_list("current_section_id", flat=True))
    classes = list(Class.objects.filter(school=school).order_by("numeric_order", "name"))
    sections = {}
    for one in Section.objects.filter(school_class__school=school).order_by("name"):
        sections.setdefault(one.school_class_id, []).append({"id": one.pk, "name": one.name, "students": students[one.pk]})

    standard = boards.first_pattern(year)  # only without an earlier exam to copy
    studied, copied = _studied(school.pk, year), {}
    if source:
        for block in _blocks(ExamSetup.objects.filter(school=school, exam_term=source).order_by("id")):
            copied.setdefault(block["class_id"], []).append(block)
    suggested = []
    for one in classes:
        here = [s["id"] for s in sections.get(one.pk, []) if s["students"]] or [s["id"] for s in sections.get(one.pk, [])]
        if one.pk in copied:
            # A section opened since then joins the first group.
            known = {section_id for block in copied[one.pk] for section_id in block["section_ids"]}
            copied[one.pk][0]["section_ids"] = sorted({*copied[one.pk][0]["section_ids"], *(set(here) - known)})
            suggested += [{**block, "sits": True} for block in copied[one.pk]]
        elif here:
            subjects = [(subject_id, standard) for subject_id in studied.get(one.pk, [])]
            suggested.append({**_block(one.pk, here, subjects), "sits": source is None and bool(subjects) and any(students[pk] for pk in here)})

    return {
        "exam": {"id": exam.pk, "title": exam.title}, "token": _token(mine),
        "classes": [{"id": one.pk, "name": one.name, "sections": sections.get(one.pk, []), "studied": studied.get(one.pk, [])} for one in classes],
        "subjects": [{"id": pk, "name": name} for pk, name in Subject.objects.filter(school=school).order_by("name").values_list("id", "name")],
        "saved": _blocks(mine.order_by("id")), "suggested": suggested,
        "source": {"id": source.pk, "title": source.title} if source else None,
        "sources": [{"id": one.pk, "title": one.title, "year": one.academic_year.name if one.academic_year_id else ""} for one in others],
        "board": boards.board_of(year), "boards": boards.listed(),
        "has_marks": ExamMarkRegisterPart.objects.filter(exam_setup__in=mine).exists(),
    }


def _read(school, blocks):
    """{(class, section, subject): parts} out of what the page sent, or a refusal that names the class."""
    if not isinstance(blocks, list) or not blocks:
        raise ValidationError({"detail": "Pick at least one class."})
    names = dict(Class.objects.filter(school=school).values_list("id", "name"))
    of_class = dict(Section.objects.filter(school_class__school=school).values_list("id", "school_class_id"))
    subject_names = dict(Subject.objects.filter(school=school).values_list("id", "name"))
    wanted, seen = {}, set()
    try:
        for block in blocks:
            class_id, section_ids, subjects = block["class_id"], block["section_ids"], block["subjects"]
            name = names.get(class_id)
            if name is None:
                raise ValidationError({"detail": "Choose classes of your school."})
            if not section_ids:
                raise ValidationError({"detail": f"Pick a section for {name}, or take the class out."})
            if not subjects:
                raise ValidationError({"detail": f"Pick a subject for {name}, or take the class out."})
            for section_id in section_ids:
                if of_class.get(section_id) != class_id or section_id in seen:
                    raise ValidationError({"detail": f"A section of {name} is not right. Please open the page again."})
                seen.add(section_id)
            for subject in subjects:
                if subject["subject_id"] not in subject_names:
                    raise ValidationError({"detail": "Choose subjects of your school."})
                place = f"{subject_names[subject['subject_id']]}, {name}"
                parts = [(str(part["name"]).strip(), Decimal(str(part["marks"])).quantize(Decimal("0.01"))) for part in subject["parts"]]
                if not parts:
                    raise ValidationError({"detail": f"{place}: say what it is marked out of."})
                if any(not title or len(title) > 120 for title, _ in parts):
                    raise ValidationError({"detail": f"{place}: give every part a short name."})
                if any(not 0 < highest <= 1000 for _, highest in parts):
                    raise ValidationError({"detail": f"{place}: marks go from 1 to 1000."})
                for section_id in section_ids:
                    wanted[(class_id, section_id, subject["subject_id"])] = parts
    except (KeyError, TypeError, AttributeError, InvalidOperation):
        raise ValidationError({"detail": "This could not be read. Please open the page again."}) from None
    return wanted


def save_plan(school, exam, year, user, blocks, token):
    """Call inside a transaction."""
    ExamType.objects.select_for_update().get(pk=exam.pk)
    rows = ExamSetup.objects.filter(school=school, exam_term=exam)
    if token != _token(rows):
        raise ValidationError({"detail": "Somebody changed this exam while the page was open. Please open the page again."})
    _change(school, year, user, exam.pk, rows, _read(school, blocks))
