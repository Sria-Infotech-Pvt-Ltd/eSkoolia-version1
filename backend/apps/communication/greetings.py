"""Birthday and festival wishes, once a day, school by school."""
import logging
import re
from datetime import date

from celery import shared_task
from django.db.models import Q
from django.utils import timezone

from .school_mail import notify_user

logger = logging.getLogger(__name__)
FESTIVAL_TYPES = ("religious", "national")  # exam breaks, term holidays ("school", "public") get no wishes
# Days of mourning or remembrance: nobody should be wished a happy one.
SOLEMN = re.compile(r"good friday|muharram|ashura|martyr|shaheed|punyatithi|punya tithi|death anniversary|remembrance|mourning|condolence|ash wednesday", re.I)


def _birthday_q(day):
    q = Q(date_of_birth__month=day.month, date_of_birth__day=day.day)
    if (day.month, day.day) == (2, 28) and day.replace(day=28).toordinal() + 1 == date(day.year, 3, 1).toordinal():
        q |= Q(date_of_birth__month=2, date_of_birth__day=29)  # 29 February birthdays in ordinary years
    return q


def greet_school(school, day):
    from apps.core.models import Holiday
    from apps.hr.models import Staff
    from apps.students.models import Student

    students = Student.objects.filter(school=school, status="active").select_related("user", "guardian__user")
    staff = Staff.objects.filter(school=school, status="active", user__isnull=False).select_related("user")

    for s in students.filter(_birthday_q(day)):
        text = f"{school.name} wishes {s.first_name} a very happy birthday!"
        for user in filter(None, [s.user, s.guardian.user if s.guardian else None]):
            notify_user(school, user, f"Happy birthday, {s.first_name}!", text, event="birthday", dedupe_key=f"bday:{s.pk}:{day.year}")
    for p in staff.filter(_birthday_q(day)):
        notify_user(school, p.user, f"Happy birthday, {p.first_name}!", f"{school.name} wishes you a very happy birthday!", event="birthday", dedupe_key=f"bday-staff:{p.pk}:{day.year}")

    festivals = Holiday.objects.filter(Q(school=school) | Q(school__isnull=True), date=day, active_status=True, holiday_type__in=FESTIVAL_TYPES)
    for h in festivals:
        if SOLEMN.search(h.name):
            continue
        users = {p.user_id: p.user for p in staff}
        if h.audience == Holiday.AUDIENCE_ALL:
            for s in students:
                for user in filter(None, [s.user, s.guardian.user if s.guardian else None]):
                    users[user.pk] = user
        for user in users.values():  # bell only: one e-mail per parent would use up a mailbox's daily limit
            notify_user(school, user, f"{h.name} greetings", f"{school.name} wishes you and your family a happy {h.name}.", event="festival", email=False, dedupe_key=f"fest:{h.pk}")


@shared_task(name="communication.send_daily_greetings")
def send_daily_greetings():
    from apps.tenancy.models import School

    day = timezone.localdate()
    for school in School.objects.filter(is_active=True):
        try:
            greet_school(school, day)
        except Exception:  # noqa: BLE001 - one school's problem must not stop the others
            logger.exception("Greetings failed for school %s", school.pk)
