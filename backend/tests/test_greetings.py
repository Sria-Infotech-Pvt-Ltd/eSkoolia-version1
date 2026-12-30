"""Birthday and festival wishes reach the right people once, and a day of mourning is never called a happy one."""
from datetime import date

import pytest

from apps.communication.greetings import greet_school
from apps.communication.models import CommunicationNotification
from apps.core.models import Holiday
from apps.hr.models import Staff
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
DAY = date(2026, 11, 8)


@pytest.fixture
def people(django_user_model):
    found = {}
    for code in ("ONE", "TWO"):
        school = School.objects.create(name=f"School {code}", code=code)
        user = django_user_model.objects.create_user(username=code, password="x", school=school)
        Staff.objects.create(school=school, staff_no=code, first_name="Asha", user=user, status="active", date_of_birth=date(1990, 11, 8), join_date=date(2020, 6, 1))
        found[code] = (school, user)
    return found


def titles(user):
    return sorted(CommunicationNotification.objects.filter(recipient=user).values_list("title", flat=True))


def test_wishes_go_out_once_and_stay_in_the_school(people):
    (one, asha), (_two, other) = people["ONE"], people["TWO"]
    Holiday.objects.create(school=one, name="Diwali", date=DAY, holiday_type="religious")
    greet_school(one, DAY)
    greet_school(one, DAY)  # the job may run twice
    assert titles(asha) == ["Diwali greetings", "Happy birthday, Asha!"]
    assert titles(other) == []


@pytest.mark.parametrize("name", ["Good Friday", "Muharram / Ashura", "Martyrs' Day"])
def test_a_day_of_mourning_gets_no_happy_wish(people, name):
    one, asha = people["ONE"]
    Staff.objects.update(date_of_birth=date(1990, 1, 1))
    Holiday.objects.create(school=one, name=name, date=DAY, holiday_type="religious")
    greet_school(one, DAY)
    assert titles(asha) == []
