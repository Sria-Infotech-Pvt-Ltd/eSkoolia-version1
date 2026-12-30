"""Exams as a teacher sees them: the timetable, the roll call on the day, and the class teacher's own class."""
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.exams import overview, report_card, roll_call
from apps.exams.clashes import person
from apps.exams.marks import results_of
from apps.exams.models import ExamMarkRegister, ExamRoutine, ExamType, ReportCardComment
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication

from .permissions import IsTeacherPortalUser
from .utils import get_attendance_scope, get_current_academic_year, get_student_view_scope, get_subject_scope


class _TeacherView(APIView):
    authentication_classes = [JWTAuthentication]
    permission_classes = [IsTeacherPortalUser]


def _callable(user, slot, own, taught):
    """The sections of this exam whose roll call the teacher takes: all of them on duty, else their own class or subject. None means all."""
    if slot.teacher_id == user.pk:
        return None if slot.section_id is None else {slot.section_id}
    mine = {section for class_id, section in own if class_id == slot.school_class_id}
    mine |= {section for class_id, section, subject in taught if (class_id, subject) == (slot.school_class_id, slot.subject_id)}
    return mine if slot.section_id is None else mine & {slot.section_id}


class TeacherExamTimetableView(_TeacherView):
    """GET /api/v1/teacher/exam-timetable/ : this year's exams of the teacher's classes and their own duties."""

    def get(self, request):
        user, school = request.user, request.user.school
        seen, own, taught, year = get_student_view_scope(user), get_attendance_scope(user), get_subject_scope(user), get_current_academic_year(school)
        slots = ExamRoutine.objects.filter(
            Q(teacher=user) | Q(school_class_id__in={one for one, _ in seen}), school=school, exam_term__active_status=True,
        ).select_related("exam_term", "school_class", "section", "subject", "teacher")
        if year:
            slots = slots.filter(exam_date__range=(year.start_date, year.end_date))
        today, rows = timezone.localdate(), []
        for slot in slots.order_by("exam_date", "start_time", "school_class__numeric_order", "section__name"):
            duty = slot.teacher_id == user.pk
            if not duty and slot.section_id and (slot.school_class_id, slot.section_id) not in seen:
                continue
            sections = _callable(user, slot, own, taught)
            rows.append({
                "id": slot.pk, "exam_id": slot.exam_term_id, "exam": slot.exam_term.title, "date": slot.exam_date.isoformat(),
                "start_time": f"{slot.start_time:%H:%M}", "end_time": f"{slot.end_time:%H:%M}", "class_name": slot.school_class.name,
                "section_name": slot.section.name if slot.section_id else "All", "subject": slot.subject.name, "room": slot.room,
                "invigilator": person(slot.teacher) if slot.teacher_id else "", "my_duty": duty,
                "my_subject": any((class_id, subject) == (slot.school_class_id, slot.subject_id) and slot.section_id in (None, section) for class_id, section, subject in taught),
                "can_call": (sections is None or bool(sections)) and slot.exam_date <= today,
            })
        return Response({"today": today.isoformat(), "rows": rows})


class TeacherExamRollCallView(_TeacherView):
    """GET, POST /api/v1/teacher/exam-roll-call/<slot>/ {called: {student id: "P" or "A"}}"""

    def _slot(self, request, pk):
        slot = get_object_or_404(ExamRoutine.objects.select_related("exam_term", "school_class", "section", "subject"), pk=pk, school=request.user.school)
        sections = _callable(request.user, slot, get_attendance_scope(request.user), get_subject_scope(request.user))
        if sections is not None and not sections:
            raise PermissionDenied("The roll call is taken by the invigilator, the class teacher or the subject teacher.")
        if slot.exam_date > timezone.localdate():
            raise ValidationError({"detail": f"This exam is on {slot.exam_date:%d/%m/%Y}. The roll call opens on that day."})
        rows = [(one, kind) for one, kind in roll_call.sheet(slot.school_id, slot.exam_term_id, slot.school_class_id, slot.subject_id, slot.section_id)
                if sections is None or one.current_section_id in sections]
        handed_in = ExamMarkRegister.objects.filter(
            school_id=slot.school_id, exam_term_id=slot.exam_term_id, subject_id=slot.subject_id, student__in=[one.pk for one, _ in rows], is_locked=True).exists()
        return slot, rows, handed_in

    def get(self, request, pk):
        slot, rows, handed_in = self._slot(request, pk)
        return Response({
            "id": slot.pk, "exam": slot.exam_term.title, "subject": slot.subject.name, "date": slot.exam_date.isoformat(), "room": slot.room,
            "class_name": f"{slot.school_class.name}-{slot.section.name if slot.section_id else 'All'}", "handed_in": handed_in,
            "students": [{"id": one.pk, "name": f"{one.first_name} {one.last_name}".strip(), "roll_no": one.roll_no or "", "called": kind} for one, kind in rows],
        })

    def post(self, request, pk):
        slot, rows, handed_in = self._slot(request, pk)
        if handed_in:
            raise ValidationError({"detail": "The marks of this exam are already handed in. Ask the office to change the roll call."})
        asked = request.data.get("called")
        called = {one.pk: asked.get(str(one.pk)) for one, _ in rows if asked.get(str(one.pk))} if isinstance(asked, dict) else {}
        if not called:
            raise ValidationError({"detail": "Mark at least one student Present or Absent."})
        saved = roll_call.save(
            school=slot.school, academic_year=slot.academic_year or get_current_academic_year(slot.school), exam_term_id=slot.exam_term_id,
            class_id=slot.school_class_id, subject_id=slot.subject_id, section_id=slot.section_id, called=called)
        return Response({"saved": saved, "present": sum(kind == "P" for kind in called.values())})


class TeacherExamClassView(_TeacherView):
    """
    The class teacher's own class in one exam.

    GET  /api/v1/teacher/exam-class/?exam_id=<exam type>&class_id=&section_id=[&suggest=1]
    POST {exam_id, class_id, section_id, comments: [{student, overall, improvement}]}
    """

    def _where(self, request, asked):
        own, school = get_attendance_scope(request.user), request.user.school
        try:
            where, exam_id = (int(asked["class_id"]), int(asked["section_id"])), int(asked["exam_id"])
        except (KeyError, TypeError, ValueError):
            raise ValidationError({"detail": "Choose an exam and a class."})
        if where not in own:
            raise PermissionDenied("Only the class teacher sees the results of the whole class here.")
        return where, get_object_or_404(ExamType, pk=exam_id, school=school), get_current_academic_year(school)

    def get(self, request):
        if not request.query_params.get("exam_id"):
            return self._choices(request)
        where, term, year = self._where(request, request.query_params)
        book = overview.ExamBook(term.school_id, term.pk, class_id=where[0], section_id=where[1])
        if where not in book.students:
            raise ValidationError({"detail": "This exam is not set up for your class yet."})
        written = {one.student_id: one for one in ReportCardComment.objects.filter(exam_term=term, academic_year=year, student__in=book.students[where])}
        setting, answer = report_card.setting_for(term.school_id), {"section": book.summary(where), **book.sheet(where)}
        students = {one.pk: one for one in book.students[where]} if request.query_params.get("suggest") else {}
        for row in answer["rows"]:
            one = written.get(row["student_id"])
            row["overall"], row["improvement"] = (one.overall, one.improvement) if one else ("", "")
            if students and row["percent"] is not None:
                marks = [mark for mark in results_of(students[row["student_id"]], published_only=False)
                         if mark["exam_term_id"] == term.pk and mark["academic_year_id"] in (None, year.pk if year else None)]
                row["suggested_overall"], row["suggested_improvement"] = (text[:500] for text in report_card.suggested(students[row["student_id"]], marks))
        answer["asks"] = {"overall": setting.include_overall_notes, "improvement": setting.include_improvement}
        return Response(answer)

    def _choices(self, request):
        from apps.exams.models import ExamSetup

        own, year = get_attendance_scope(request.user), get_current_academic_year(request.user.school)
        slots = ExamRoutine.objects.filter(school=request.user.school, school_class_id__in={one for one, _ in own})
        if year:
            slots = slots.filter(exam_date__range=(year.start_date, year.end_date))
        last = {}
        for term_id, day in slots.order_by("exam_date").values_list("exam_term_id", "exam_date"):
            last[term_id] = day
        ready = set(ExamSetup.objects.filter(school=request.user.school, exam_term_id__in=last, school_class_id__in={one for one, _ in own}).values_list("exam_term_id", flat=True))
        terms, today = ExamType.objects.filter(pk__in=ready, active_status=True), timezone.localdate()
        from apps.core.models import Section

        return Response({
            # The exam that was held last is the one whose results are being made now.
            "exams": [{"id": one.pk, "title": one.title} for one in sorted(terms, key=lambda one: (last[one.pk] > today, abs((today - last[one.pk]).days)))],
            "classes": [{"class_id": one.school_class_id, "section_id": one.pk, "name": f"{one.school_class.name}-{one.name}"}
                        for one in Section.objects.filter(pk__in={section for _, section in own}).select_related("school_class")],
        })

    def post(self, request):
        where, term, year = self._where(request, request.data)
        rows = request.data.get("comments")
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValidationError({"detail": "There is nothing to save."})
        book = overview.ExamBook(term.school_id, term.pk, class_id=where[0], section_id=where[1])
        if where in book.students and book.summary(where)["published"]:
            raise ValidationError({"detail": "These results are already with the parents, so the report cards cannot be changed here any more."})
        students, saved = {one.pk for one in book.students.get(where, [])}, 0
        with transaction.atomic():
            for row in rows:
                if not str(row.get("student") or "").isdigit() or int(row["student"]) not in students:
                    continue
                overall, improvement = (" ".join(str(row.get(name) or "").split()) for name in ("overall", "improvement"))
                if max(len(overall), len(improvement)) > 500:
                    raise ValidationError({"detail": "A comment can have up to 500 letters. Nothing was saved."})
                scope = {"exam_term": term, "academic_year": year, "student_id": int(row["student"])}
                if overall or improvement:
                    ReportCardComment.objects.update_or_create(
                        **scope, defaults={"school_id": term.school_id, "overall": overall, "improvement": improvement, "written_by": request.user})
                    saved += 1
                else:
                    ReportCardComment.objects.filter(**scope).delete()  # emptied: the card shows the text from the marks again
        return Response({"saved": saved})
