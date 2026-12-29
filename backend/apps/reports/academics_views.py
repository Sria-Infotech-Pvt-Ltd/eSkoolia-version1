"""
Academics > Reports: syllabus coverage, homework evaluation and the timetable.

Data sources are all existing Academics models (Lesson, LessonTopicDetail,
Homework, HomeworkSubmission, ClassRoutineSlot) — this module only adds
the aggregation layer, reusing apps/reports/export_utils.py's existing
reportlab/openpyxl pipeline for downloads rather than a new dependency.
"""

from django.db.models import Avg, Count, Q
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import CodeByMethod
from apps.academics.models import DAY_CHOICES, ClassRoutineSlot, Homework, Lesson, LessonTopicDetail
from apps.core.models import Class as SchoolClass

from .export_utils import build_export_response


class AcademicsReportsBaseView(APIView):
    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = ("academics.lesson.view", "academics.homework_evaluation_report.view")

    def get_school_id(self, request):
        return getattr(request.user, "school_id", None)


class AcademicsReportsSummaryView(AcademicsReportsBaseView):
    """The four stat tiles on the Reports dashboard."""

    def get(self, request):
        school_id = self.get_school_id(request)
        if not school_id:
            return Response({"success": False, "message": "School context is required."}, status=400)

        academic_year_id = request.query_params.get("academic_year_id")

        topic_qs = LessonTopicDetail.objects.filter(lesson__school_id=school_id)
        lesson_qs = Lesson.objects.filter(school_id=school_id, active_status=True)
        if academic_year_id:
            lesson_qs = lesson_qs.filter(academic_year_id=academic_year_id)
            topic_qs = topic_qs.filter(lesson__academic_year_id=academic_year_id)

        total_topics = topic_qs.count()
        done_topics = topic_qs.filter(completed_status="Completed").count()
        avg_coverage_pct = round((done_topics / total_topics) * 100) if total_topics else 0

        # Count assignments, not individual submissions, so this tile agrees
        # with the "Homework Evaluation Tracker" table's STATUS column right
        # below it — an assignment with zero submissions yet is still
        # "awaiting eval", same as one with unevaluated submissions.
        homework_rows = AcademicsHomeworkEvaluationView().get(request).data.get("data", [])
        hw_pending = sum(1 for row in homework_rows if row["status"] == "Pending")

        return Response({
            "success": True,
            "message": "Summary retrieved successfully",
            "data": {
                "avg_coverage_pct": avg_coverage_pct,
                "lessons_done_count": lesson_qs.count(),
                "hw_pending_count": hw_pending,
                "reports_ready_count": len(DOWNLOAD_CATALOG),
            },
        })


class AcademicsSyllabusProgressView(AcademicsReportsBaseView):
    """Per-class syllabus coverage %, for the 'Syllabus Progress by Class' card."""

    def get(self, request):
        school_id = self.get_school_id(request)
        if not school_id:
            return Response({"success": False, "message": "School context is required."}, status=400)
        academic_year_id = request.query_params.get("academic_year_id")

        classes = SchoolClass.objects.filter(school_id=school_id, is_active=True).order_by("numeric_order", "name")
        rows = []
        for school_class in classes:
            topic_qs = LessonTopicDetail.objects.filter(lesson__school_id=school_id, lesson__school_class=school_class)
            if academic_year_id:
                topic_qs = topic_qs.filter(lesson__academic_year_id=academic_year_id)
            total = topic_qs.count()
            if not total:
                continue
            done = topic_qs.filter(completed_status="Completed").count()
            rows.append({
                "class_id": school_class.id,
                "class_name": school_class.name,
                "done": done,
                "total": total,
                "pct": round((done / total) * 100),
            })

        return Response({"success": True, "message": "Syllabus progress retrieved successfully", "data": rows})


class AcademicsHomeworkEvaluationView(AcademicsReportsBaseView):
    """Row-per-homework tracker: submissions, evaluation status, average score."""

    def get(self, request):
        school_id = self.get_school_id(request)
        if not school_id:
            return Response({"success": False, "message": "School context is required."}, status=400)
        academic_year_id = request.query_params.get("academic_year_id")

        homeworks = Homework.objects.filter(school_id=school_id, active_status=True).select_related(
            "class_id_ref", "section_id_ref", "subject_id_ref"
        ).annotate(
            handed_in=Count("evaluations", filter=~Q(evaluations__complete_status="I")),
            # Marks start at 0, so 0 only counts as a mark once the work has been looked at.
            average=Avg("evaluations__marks", filter=~Q(evaluations__complete_status="P")),
        ).order_by("-homework_date", "-id")
        if academic_year_id:
            homeworks = homeworks.filter(academic_year_id=academic_year_id)

        rows = []
        for hw in homeworks:
            avg_score = round(float(hw.average) / float(hw.marks) * 100) if hw.average is not None and hw.marks else None
            rows.append({
                "id": hw.id,
                "title": hw.description[:80] if hw.description else f"Homework #{hw.id}",
                "class_name": getattr(hw.class_id_ref, "name", ""),
                "section_name": getattr(hw.section_id_ref, "name", "") if hw.section_id_ref_id else "",
                "subject_name": getattr(hw.subject_id_ref, "name", ""),
                "due_date": hw.submission_date,
                "submitted_count": hw.handed_in,
                "status": "Evaluated" if hw.evaluation_date else "Pending",
                "avg_score_pct": avg_score,
            })

        return Response({"success": True, "message": "Homework evaluation data retrieved successfully", "data": rows})


DOWNLOAD_CATALOG = [
    {"key": "timetable", "name": "Timetable — All Classes", "description": "Complete weekly schedule", "format": "pdf"},
    {"key": "syllabus-progress", "name": "Syllabus Progress Report", "description": "Term-wise coverage by class", "format": "pdf"},
    {"key": "homework-evaluation", "name": "Homework Evaluation Summary", "description": "Submission rates and scores", "format": "pdf"},
]


class AcademicsReportsDownloadsView(AcademicsReportsBaseView):
    """Metadata list of canned reports available for download."""

    def get(self, request):
        return Response({"success": True, "message": "Downloads retrieved successfully", "data": DOWNLOAD_CATALOG})


class AcademicsReportsDownloadFileView(AcademicsReportsBaseView):
    """Generates and streams one of the canned reports above."""

    def get(self, request, key):
        school_id = self.get_school_id(request)
        if not school_id:
            return Response({"success": False, "message": "School context is required."}, status=400)
        export_format = request.query_params.get("export", "pdf")
        academic_year_id = request.query_params.get("academic_year_id")

        if key == "timetable":
            slots = ClassRoutineSlot.objects.filter(school_id=school_id, is_break=False, active_status=True).select_related(
                "school_class", "section", "subject", "teacher"
            )
            if academic_year_id:
                slots = slots.filter(academic_year_id=academic_year_id)
            weekday = {day: number for number, (day, _) in enumerate(DAY_CHOICES)}
            slots = sorted(slots, key=lambda s: (
                s.school_class.numeric_order or 0, s.school_class.name, s.section.name if s.section_id else "", weekday.get(s.day, 9), s.start_time))
            rows = [{
                "class_name": getattr(s.school_class, "name", ""),
                "section_name": getattr(s.section, "name", "") if s.section_id else "",
                "day": s.get_day_display(),
                "start_time": f"{s.start_time:%H:%M} - {s.end_time:%H:%M}",
                "subject_name": getattr(s.subject, "name", "") if s.subject_id else "Free",
                "teacher_name": (s.teacher.get_full_name() or s.teacher.username) if s.teacher_id else "",
            } for s in slots]
            columns = [
                ("Class", "class_name"), ("Section", "section_name"), ("Day", "day"),
                ("Time", "start_time"), ("Subject", "subject_name"), ("Teacher", "teacher_name"),
            ]
            return build_export_response(export_format, rows, columns, "timetable_all_classes", "Timetable — All Classes", school=request.user.school)

        if key == "syllabus-progress":
            view = AcademicsSyllabusProgressView()
            data = view.get(request).data.get("data", [])
            rows = [{"class_name": r["class_name"], "done": r["done"], "total": r["total"], "pct": f"{r['pct']}%"} for r in data]
            columns = [("Class", "class_name"), ("Lessons Done", "done"), ("Total Lessons", "total"), ("Coverage", "pct")]
            return build_export_response(export_format, rows, columns, "syllabus_progress_report", "Syllabus Progress Report", school=request.user.school)

        if key == "homework-evaluation":
            view = AcademicsHomeworkEvaluationView()
            data = view.get(request).data.get("data", [])
            rows = [{
                "title": r["title"], "class_name": r["class_name"], "subject_name": r["subject_name"],
                "submitted_count": r["submitted_count"], "status": r["status"],
                "avg_score_pct": f"{r['avg_score_pct']}%" if r["avg_score_pct"] is not None else "—",
            } for r in data]
            columns = [
                ("Assignment", "title"), ("Class", "class_name"), ("Subject", "subject_name"),
                ("Submitted", "submitted_count"), ("Status", "status"), ("Avg Score", "avg_score_pct"),
            ]
            return build_export_response(export_format, rows, columns, "homework_evaluation_summary", "Homework Evaluation Summary", school=request.user.school)

        return Response({"success": False, "message": f"Unknown report key '{key}'."}, status=404)
