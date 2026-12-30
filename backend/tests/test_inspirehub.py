"""InspireHub keeps one version of an event: the window that saw the latest one may save, an older one may not."""
import pytest

from apps.competitions.models import Competition
from apps.core.models import Class
from apps.students.models import Student

pytestmark = pytest.mark.django_db
HUB = "/api/v1/competitions/competitions/hub/"


def test_an_event_is_saved_again_and_again_until_it_is_final(school, admin_client):
    child = Student.objects.create(school=school, admission_no="1", first_name="Meera",
                                   current_class=Class.objects.create(school=school, name="Class 3"))
    event = {"name": "House Quiz", "date": "2026-12-30", "level": "inter_house", "comp_type": "academic", "status": "draft", "details": {}}
    first = admin_client.post(HUB, event, format="json").json()

    def save(seen, **changes):
        row = {"student_id": child.pk, "position": "1st", "points": 10, "personal_contribution": "", "ai_response": "Well done.", "details": {}}
        return admin_client.post(HUB, {**event, "id": first["id"], "seen": seen, "results": [row], **changes}, format="json")

    second = save(first["updated_at"])  # the stamp exactly as the browser received it
    assert second.status_code == 200, second.json()
    assert save(admin_client.get(HUB).json()[0]["updated_at"], status="final").status_code == 200
    stale = save(first["updated_at"], name="Older copy")
    assert stale.status_code == 409
    saved = Competition.objects.get()
    assert (saved.name, saved.status, saved.results.get().ai_response) == ("House Quiz", "final", "Well done.")
