"""Bell reminders for the week planner."""
from datetime import datetime, timedelta

from celery import shared_task
from django.utils import timezone


@shared_task(name="assistant.send_planner_reminders")
def send_planner_reminders(minutes=30):
    """Every 5 minutes: ring for unfinished planner entries that start within half an hour. Once per entry."""
    from apps.communication.school_mail import notify_user

    from .models import PersonalCalendarEvent, planner_week

    now = timezone.localtime()
    until = now + timedelta(minutes=minutes)
    week = [now.date() - timedelta(days=8), now.date() + timedelta(days=1)]
    for event in PersonalCalendarEvent.objects.filter(done=False, week_start_date__range=week).select_related("user", "school"):
        monday = planner_week(event.week_start_date)
        try:
            clock = datetime.strptime(event.time, "%H:%M").time()
        except ValueError:
            continue
        starts = timezone.make_aware(datetime.combine(monday + timedelta(days=event.day_index), clock))
        if now <= starts <= until:
            notify_user(event.school, event.user, f"Reminder: {event.title}", f"In your planner today at {event.time}.",
                        event="planner_reminder", link_url="/home", email=False, dedupe_key=f"plan:{event.pk}")
