"""Every way of marking attendance (office, teacher, import, assistant) saves this record,
so the parent is told from here, once the save has really happened."""
from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import StudentAttendance


@receiver(post_save, sender=StudentAttendance, dispatch_uid="tell_parent_of_absence")
def tell_parent_of_absence(sender, instance, raw=False, **kwargs):
    if raw or instance.attendance_type != "A":
        return
    from apps.communication import events

    transaction.on_commit(lambda: events.student_absent(instance))
