from celery import shared_task


@shared_task(name="attendance.mark_reported_absences")
def mark_reported_absences_task():
    from .absence import mark_reported_absences

    mark_reported_absences()
