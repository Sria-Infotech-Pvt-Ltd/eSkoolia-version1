"""Refusing a delete that would take other people's records with it.

Many foreign keys are declared CASCADE, so deleting one class or exam type could silently wipe
thousands of marks. A view that must keep such records mixes in `KeepsRecords`.
"""
from collections import Counter

from django.db import router
from django.db.models.deletion import Collector, ProtectedError, RestrictedError
from rest_framework.exceptions import ValidationError

NAMES = {
    "exams.ExamMark": "marks", "exams.ExamMarkRegister": "marks", "exams.ExamMarkRegisterPart": "marks",
    "exams.ExamRoutine": "exam timetable entries", "exams.ExamSchedule": "exam timetable entries",
    "exams.ExamAttendance": "exam attendance records", "exams.ExamAttendanceChild": "exam attendance records",
    "hr.StaffAttendance": "attendance records", "hr.PayrollRecord": "salary records",
    "attendance.StudentAttendance": "attendance records", "academics.ClassRoutineSlot": "timetable periods",
    "transport.BusRoutePickupUpdate": "trip records", "transport.StopArrival": "trip records",
    "transport.RoutePerformanceLog": "trip records", "transport.FuelEntry": "fuel records",
    "transport.VehicleDriverAssignment": "driver changes", "transport.AssignVehicle": "assigned vehicles",
    "students.StudentGuardian": "students", "students.StudentSubjectAssignment": "chosen subjects",
    "academics.LessonPlanner": "lesson plans", "academics.LessonPlanTopic": "lesson plans",
    "academics.LessonPlanApprovalLog": "lesson plan approvals", "academics.HomeworkSubmission": "handed-in homeworks",
    "exams.ExamType": "exams",
}


def used_by(instance, parts=(), links=()):
    """Counts of the records that would be lost (or, for `links`, left without `instance`), by name."""
    collector = Collector(using=router.db_for_write(type(instance), instance=instance), origin=instance)
    counts = Counter()

    def add(model, number):
        label = model._meta.label
        if number and model is not type(instance) and label not in parts:
            name = NAMES.get(label, str(model._meta.verbose_name_plural))
            counts[name] = max(counts[name], number)  # one mark is several rows: do not count it twice

    try:
        collector.collect([instance])
    except (ProtectedError, RestrictedError) as blocked:
        rows = getattr(blocked, "protected_objects", None) or blocked.restricted_objects
        for row in rows:
            add(type(row), 1)
    else:
        for model, rows in collector.data.items():
            add(model, len(rows))
        for rows in collector.fast_deletes:
            add(rows.model, rows.count())
    for name in links:
        counts[link_name(instance, name)] = getattr(instance, name).count()
    return +counts


def link_name(instance, name):
    return NAMES.get(getattr(instance, name).model._meta.label, name.replace("_", " "))


class KeepsRecords:
    """Mix in before the viewset class. `deletes_with`: models that are only parts of the record ("app.Model")."""

    deletes_with = ()
    #: Related managers whose rows stay but would lose their link, such as a class's students.
    keeps_links = ()
    instead = ""

    def perform_destroy(self, instance):
        counts = used_by(instance, self.deletes_with, self.keeps_links)
        if counts:
            links = dict.fromkeys(link_name(instance, name) for name in self.keeps_links)
            first = [name for name in links if counts[name]]
            names = first + [name for name, _ in counts.most_common() if name not in first]
            found = ", ".join(f"{counts[name]} {name}" for name in names[:3])
            title = "This" if " object (" in str(instance) else str(instance)
            raise ValidationError({"detail": f"{title} cannot be deleted because it is in use: {found}. {self.instead}".strip()})
        super().perform_destroy(instance)
