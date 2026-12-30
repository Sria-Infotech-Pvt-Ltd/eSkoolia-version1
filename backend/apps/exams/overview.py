"""One exam, class by class: who was called, whose marks are in, and how far each result is.

`ExamBook` reads the whole exam (or a few classes) once; the office's monitor, the class teacher's page,
the reminders and the publishing checks all take their numbers from it, so they cannot disagree.
"""
from collections import Counter
from decimal import Decimal

from django.db.models import Count, F, Q
from django.utils import timezone

from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
from apps.core.models import AcademicYear, Class, Section
from apps.students.models import Student

from .clashes import person
from .marks import HUNDRED, grade_for, in_roll_order, scales_of
from .models import (
    Exam,
    ExamAttendanceChild,
    ExamGradeScaleGroup,
    ExamMarkRegister,
    ExamResultModerationFlag,
    ExamResultPublish,
    ExamRoutine,
    ExamSetup,
)


def _mean(numbers):
    return round(float(sum(numbers) / len(numbers)), 1) if numbers else None


def pass_percent_of(school_id):
    group = ExamGradeScaleGroup.objects.filter(school_id=school_id).order_by("-is_default", "id").first()
    return group.min_pass_percent if group else Decimal("33")


class ExamBook:
    def __init__(self, school_id, exam_term_id, *, class_id=None, section_id=None, places=None):
        """`places`: only these (class, section) pairs, for a teacher."""
        self.school_id, self.term_id = school_id, exam_term_id
        self.year = AcademicYear.objects.filter(school_id=school_id, is_current=True).order_by("-start_date").first()
        here = {"school_id": school_id, "exam_term_id": exam_term_id}
        if class_id:
            here["school_class_id"] = class_id
        elif places is not None:
            here["school_class_id__in"] = {one for one, _ in places}

        self.columns, self.full, self.subjects = Counter(), Counter(), {}
        for setup in ExamSetup.objects.filter(**here).select_related("subject"):
            key = (setup.school_class_id, setup.section_id, setup.subject_id)
            self.columns[key] += 1
            self.full[key] += setup.exam_mark
            self.subjects[setup.subject_id] = setup.subject.name
        self.slots = {}
        for slot in ExamRoutine.objects.filter(**here).select_related("subject").order_by("-exam_date"):
            self.slots[(slot.school_class_id, slot.section_id, slot.subject_id)] = slot
            self.subjects[slot.subject_id] = slot.subject.name

        classes = {key[0] for key in (*self.columns, *self.slots)}
        students = Student.objects.filter(school_id=school_id, current_class_id__in=classes, is_active=True, is_deleted=False)
        if section_id:
            students = students.filter(current_section_id=section_id)
        self.students = {}
        for student in in_roll_order(students.only("id", "first_name", "last_name", "roll_no", "admission_no", "current_class_id", "current_section_id")):
            where = (student.current_class_id, student.current_section_id)
            if places is None or where in places:
                self.students.setdefault(where, []).append(student)
        self.class_names = {row.pk: (row.numeric_order or 0, row.name) for row in Class.objects.filter(pk__in=classes)}
        self.section_names = dict(Section.objects.filter(school_class_id__in=classes).values_list("id", "name"))
        self.places = sorted(self.students, key=lambda one: (*self.class_names[one[0]], self.section_names.get(one[1], "")))

        ids = [student.pk for group in self.students.values() for student in group]
        self.registers = {
            (one.student_id, one.subject_id): one
            for one in ExamMarkRegister.objects.filter(school_id=school_id, exam_term_id=exam_term_id, student_id__in=ids).annotate(entered=Count("parts")).order_by("id")}
        self.called = {}
        for student_id, subject_id, kind in ExamAttendanceChild.objects.filter(
                attendance__school_id=school_id, attendance__exam_term_id=exam_term_id, student_id__in=ids,
        ).order_by("id").values_list("student_id", "attendance__subject_id", "attendance_type"):
            self.called[(student_id, subject_id)] = kind

        this_year = Q(academic_year=self.year) | Q(academic_year__isnull=True)
        self.teachers = {}
        for row in ClassSubjectAssignment.objects.filter(
                this_year, school_id=school_id, school_class_id__in=classes, active_status=True, teacher__is_active=True).select_related("teacher").order_by("-id"):
            self.teachers[(row.school_class_id, row.section_id, row.subject_id)] = row.teacher
        self.class_teachers = {}
        for row in ClassTeacherAssignment.objects.filter(
                this_year, school_id=school_id, school_class_id__in=classes, active_status=True, teacher__is_active=True).select_related("teacher").order_by("-id"):
            self.class_teachers[(row.school_class_id, row.section_id)] = row.teacher

    # ── one subject of one class ─────────────────────────────────────────────
    def _slot(self, where, subject_id):
        return self.slots.get((*where, subject_id)) or self.slots.get((where[0], None, subject_id))

    def teacher_of(self, where, subject_id):
        return self.teachers.get((*where, subject_id)) or self.teachers.get((where[0], None, subject_id))

    def _done(self, register, columns):
        """Absent, every box filled, or a total that was brought in without boxes."""
        return bool(register) and (register.is_absent or register.entered == columns or (register.entered == 0 and register.total_marks > 0))

    def percent(self, student, subject_id):
        """None when there is no full mark to read."""
        key = (student.current_class_id, student.current_section_id, subject_id)
        register = self.registers.get((student.pk, subject_id))
        if not self.full[key] or not self._done(register, self.columns[key]) or register.is_absent:
            return None
        return register.total_marks * HUNDRED / self.full[key]

    def _not_failed(self, student, subject_id):
        """True while a mark is still to come; an absence is not a pass."""
        register, percent = self.registers.get((student.pk, subject_id)), self.percent(student, subject_id)
        return not (register and register.is_absent) and (percent is None or percent >= self.pass_percent)

    def subject_ids(self, where):
        found = {key[2] for key in self.columns if key[:2] == where}
        found |= {key[2] for key in self.slots if key[0] == where[0] and key[1] in (where[1], None)}
        return sorted(found, key=lambda one: self.subjects[one])

    def papers(self, where):
        rows, students = [], self.students[where]
        for subject_id in self.subject_ids(where):
            columns, slot, teacher = self.columns[(*where, subject_id)], self._slot(where, subject_id), self.teacher_of(where, subject_id)
            registers = [self.registers.get((one.pk, subject_id)) for one in students]
            entered = sum(self._done(one, columns) for one in registers) if columns else 0
            called = [self.called[(one.pk, subject_id)] for one in students if (one.pk, subject_id) in self.called]
            rows.append({
                "subject_id": subject_id, "subject_name": self.subjects[subject_id],
                "class_id": where[0], "class_name": self.class_names[where[0]][1],
                "section_id": where[1], "section_name": self.section_names.get(where[1], ""),
                "teacher_id": teacher.pk if teacher else None, "teacher_name": person(teacher) if teacher else "",
                "entered": entered, "total": len(students) if columns else 0,
                "status": "no_setup" if not columns else "complete" if entered >= len(students) else "in_progress" if any(registers) else "not_started",
                "handed_in": bool(columns) and all(one and one.is_locked for one in registers),
                "average": _mean([p for one in students if (p := self.percent(one, subject_id)) is not None]),
                "exam_date": slot.exam_date.isoformat() if slot else None, "start_time": f"{slot.start_time:%H:%M}" if slot else "",
                "room": slot.room if slot else "", "held": bool(slot) and slot.exam_date <= timezone.localdate(),
                "called": len(called), "present": called.count("P"), "students": len(students),
            })
        return rows

    # ── one class ────────────────────────────────────────────────────────────
    def averages(self, where, subject_ids):
        """{student id: overall percent of the marks that are in}"""
        found = {}
        for student in self.students[where]:
            got = out_of = Decimal("0")
            for subject_id in subject_ids:
                if self.percent(student, subject_id) is not None:
                    got += self.registers[(student.pk, subject_id)].total_marks
                    out_of += self.full[(*where, subject_id)]
            if out_of:
                found[student.pk] = got * HUNDRED / out_of
        return found

    def _extras(self):
        """Flags, publishing, the pass mark and the exam before; read once, and only for a summary."""
        if hasattr(self, "flags"):
            return
        self.pass_percent, scope = pass_percent_of(self.school_id), {"school_id": self.school_id, "exam_term_id": self.term_id}
        flags = ExamResultModerationFlag.objects.filter(**scope)
        self.flags = Counter(flags.filter(status=ExamResultModerationFlag.STATUS_PENDING).values_list("school_class_id", "section_id"))
        self.given_back = Counter(flags.filter(
            mark_register__updated_at__lte=F("resolved_at"), status=ExamResultModerationFlag.STATUS_REJECTED).values_list("school_class_id", "section_id"))
        self.publishes = {(one.school_class_id, one.section_id): one for one in ExamResultPublish.objects.filter(**scope)}
        self.before = self._exam_before()

    def _exam_before(self):
        """{(class, section): average percent} of the last exam this year that these classes have marks for."""
        earlier = ExamMarkRegister.objects.filter(
            school_id=self.school_id, exam_term_id__lt=self.term_id, academic_year=self.year, school_class_id__in={one for one, _ in self.places}, is_absent=False)
        last = earlier.order_by("-exam_term_id").values_list("exam_term_id", flat=True).first() if self.year and self.places else None
        if not last:
            return {}
        full = Counter()
        for setup in ExamSetup.objects.filter(school_id=self.school_id, exam_term_id=last):
            full[(setup.school_class_id, setup.section_id, setup.subject_id)] += setup.exam_mark
        got, out_of = {}, {}
        for class_id, section_id, subject_id, student_id, marks in earlier.filter(exam_term_id=last).values_list(
                "school_class_id", "section_id", "subject_id", "student_id", "total_marks"):
            if full[(class_id, section_id, subject_id)]:
                one = (class_id, section_id, student_id)
                got[one] = got.get(one, 0) + marks
                out_of[one] = out_of.get(one, 0) + full[(class_id, section_id, subject_id)]
        groups = {}
        for one, marks in got.items():
            groups.setdefault(one[:2], []).append(marks * HUNDRED / out_of[one])
        return {where: _mean(all_) for where, all_ in groups.items()}

    def summary(self, where):
        self._extras()
        papers, students = self.papers(where), self.students[where]
        marked = [one for one in papers if one["status"] != "no_setup"]
        subject_ids = [one["subject_id"] for one in marked]
        ready = sum(one["status"] == "complete" for one in marked)
        averages = self.averages(where, subject_ids)
        passed = sum(all(self._not_failed(one, sid) for sid in subject_ids) for one in students if one.pk in averages)
        weakest = min((one for one in marked if one["average"] is not None), key=lambda one: one["average"], default=None)
        publish = self.publishes.get(where) or self.publishes.get((where[0], None))
        flags, back = self.flags[where], self.given_back[where]
        published, signed = bool(publish and publish.is_published), bool(publish and publish.principal_signoff)
        teacher = self.class_teachers.get(where)
        return {
            "class_id": where[0], "class_name": self.class_names[where[0]][1], "section_id": where[1], "section_name": self.section_names.get(where[1], ""),
            "class_teacher": person(teacher) if teacher else "", "students": len(students),
            "students_ready": sum(all(self._done(self.registers.get((one.pk, sid)), self.columns[(*where, sid)]) for sid in subject_ids) for one in students) if subject_ids else 0,
            "subjects": len(marked), "subjects_ready": ready, "average": _mean(list(averages.values())), "average_before": self.before.get(where),
            "pass_rate": round(passed * 100 / len(averages)) if averages else None,
            "weakest": {"subject": weakest["subject_name"], "average": weakest["average"]} if weakest and len(marked) > 1 else None,
            "flags": flags, "given_back": back, "signed_off": signed, "published": published,
            "state": "published" if published else "marks" if not marked or ready < len(marked) else "check" if flags or back else "ready" if signed else "sign_off",
            "papers": papers,
        }

    def sheet(self, where):
        """Every student against every subject, with the class's spread of grades and its best three."""
        scales, papers = scales_of(self.school_id), self.papers(where)
        subject_ids = [one["subject_id"] for one in papers if one["status"] != "no_setup"]
        averages, rows = self.averages(where, subject_ids), []
        for student in self.students[where]:
            cells = {}
            for subject_id in subject_ids:
                register, percent = self.registers.get((student.pk, subject_id)), self.percent(student, subject_id)
                grade = grade_for(scales, percent) if percent is not None else None
                cells[subject_id] = {
                    "marks": None if register is None or register.is_absent else f"{register.total_marks.normalize():f}",
                    "grade": grade.name if grade else "", "absent": bool(register and register.is_absent),
                    "partly": bool(register) and not self._done(register, self.columns[(*where, subject_id)]), "called": self.called.get((student.pk, subject_id), ""),
                }
            overall = averages.get(student.pk)
            grade = grade_for(scales, overall) if overall is not None else None
            rows.append({
                "student_id": student.pk, "roll_no": student.roll_no or "", "admission_no": student.admission_no, "name": f"{student.first_name} {student.last_name}".strip(),
                "cells": cells, "percent": round(float(overall), 1) if overall is not None else None, "grade": grade.name if grade else "",
            })
        spread = Counter(row["grade"] for row in rows if row["grade"])
        order = [band.name for band in sorted(scales, key=lambda band: -band.min_percent)]
        best = sorted((row for row in rows if row["percent"] is not None), key=lambda row: -row["percent"])
        return {
            "papers": papers, "rows": rows,
            "grades": [{"grade": name, "students": spread[name]} for name in dict.fromkeys(order)] if spread else [],
            "top": [{"name": row["name"], "percent": row["percent"], "place": 1 + sum(other["percent"] > row["percent"] for other in best)} for row in best[:3]],
        }


def progress(book):
    rows = [paper for where in book.places for paper in book.papers(where)]
    entered, expected = sum(row["entered"] for row in rows), sum(row["total"] for row in rows)
    # Rounded down: 100% must mean that nothing is missing.
    return {"rows": rows, "total_entered": entered, "total_expected": expected, "percent": entered * 100 // expected if expected else 0}


def missing_marks(book):
    """"Telugu, Grade 3-A (12 of 20)" for every subject that is not complete."""
    return [f"{paper['subject_name']}, {paper['class_name']}-{paper['section_name']} ({paper['entered']} of {paper['total']})"
            for where in book.places for paper in book.papers(where) if paper["status"] not in ("complete", "no_setup")]


def remind(school, book, *, by, subject_id=None):
    """Tell every teacher which marks are still missing: one message each, however many classes. Today's reminder is not repeated."""
    from apps.communication import events

    missing, nobody = {}, []
    for where in book.places:
        for paper in book.papers(where):
            if paper["status"] in ("complete", "no_setup") or (subject_id and paper["subject_id"] != subject_id) or (paper["exam_date"] and not paper["held"]):
                continue
            line = f"{paper['subject_name']}, {paper['class_name']}-{paper['section_name']} ({paper['entered']} of {paper['total']} entered)"
            teacher = book.teacher_of(where, paper["subject_id"])
            if teacher:
                missing.setdefault(teacher.pk, (teacher, []))[1].append(line)
            else:
                nobody.append(line)
    exam = Exam.objects.filter(school=school, exam_type_id=book.term_id).select_related("exam_type").order_by("-id").first()
    if missing and not (exam and exam.status == Exam.STATUS_MARKS_OPEN):
        return {"reminded": [], "without_teacher": nobody, "closed": True}
    for teacher, lines in missing.values():
        events.marks_missing(school, exam, teacher, lines, by=by)
    return {"reminded": sorted(person(teacher) for teacher, _ in missing.values()), "without_teacher": nobody, "closed": False}
