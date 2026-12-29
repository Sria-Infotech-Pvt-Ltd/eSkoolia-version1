"""A competition that has a team can be listed and opened."""
import datetime

import pytest
from rest_framework.test import APIClient

from apps.competitions.models import Competition, Team
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db


def test_competition_with_a_team_opens(django_user_model):
    school = School.objects.create(name="One", code="ONE", subdomain="one")
    admin = django_user_model.objects.create_user("adm", password="x12345678", school=school, is_school_admin=True)
    client = APIClient()
    client.force_authenticate(admin)
    competition = Competition.objects.create(
        school=school, name="Quiz", date=datetime.date(2026, 12, 1), created_by=admin)
    Team.objects.create(competition=competition, name="Red")

    listed = client.get("/api/v1/competitions/competitions/")
    assert listed.status_code == 200
    opened = client.get(f"/api/v1/competitions/competitions/{competition.pk}/")
    assert opened.data["teams"][0]["name"] == "Red"
