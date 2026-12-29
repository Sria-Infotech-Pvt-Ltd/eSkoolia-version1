"""Moving the school into its next year: nobody is lost, nobody moves twice."""
from datetime import timedelta

import pytest

from apps.core.models import AcademicYear, Class, Section
from apps.students.models import PromotionBatch, PromotionRecord, Student, StudentPromotionHistory

from .test_student_leaving import TODAY, Place, client

pytestmark = pytest.mark.django_db
URL = "/api/v1/students/promotion-batches/"


@pytest.fixture
def place():
    place = Place("UP")
    place.next = AcademicYear.objects.create(school=place.school, name="Z", start_date=TODAY + timedelta(days=201), end_date=TODAY + timedelta(days=500))
    place.low = [place.student(name, 1, roll_no=roll) for name, roll in (("Asha", "1"), ("Bala", "2"))]
    place.mid = [place.student(name, 2, roll_no=roll) for name, roll in (("Charu", "1"), ("Dev", "2"))]
    place.top = place.student("Esha", 3, roll_no="1")
    return place


def load(place):
    answer = place.api().post(f"{URL}create-or-get/", {"academic_year": place.year.pk, "target_year": place.next.pk}, format="json")
    assert answer.status_code == 200, answer.data
    return answer.data


def decide(place, plan, students, action="promote"):
    ids = [row["id"] for row in plan["records"] if row["student"] in [one.pk for one in students]]
    answer = place.api().post(f"{URL}{plan['id']}/bulk-update/", {"action": action, "scope": "selection", "record_ids": ids}, format="json")
    if answer.status_code == 200:  # the page draws what comes back
        now = {"promote": "promote", "skip": "not_promoted", "reset": "pending"}[action]
        assert {row["status"] for row in answer.data["batch"]["records"] if row["id"] in ids} <= {now}
    return answer


def confirm(place, plan):
    return place.api().post(f"{URL}{plan['id']}/confirm/", {}, format="json")


def where(student):
    student.refresh_from_db()
    return student.current_class.name, student.current_section and student.current_section.name, student.academic_year.name, student.roll_no


def test_everyone_gets_the_right_class_section_year_and_roll_number(place):
    plan = load(place)
    decide(place, plan, [*place.low, place.mid[0]])
    decide(place, plan, [place.mid[1]], "skip")
    answer = confirm(place, plan)
    assert answer.status_code == 200, answer.data
    assert where(place.low[0]) == ("Grade 2", "A", "Z", "1")
    assert where(place.mid[1]) == ("Grade 2", "A", "Z", "2")  # repeats, keeps the number
    assert where(place.low[1]) == ("Grade 2", "A", "Z", "3")  # 2 was taken
    assert where(place.top) == ("Grade 3", "A", "Y", "1")  # last class passes out by another way
    assert where(place.mid[0]) == ("Grade 3", "A", "Z", "2")
    assert "2 got a new roll number" in answer.data["message"]
    assert StudentPromotionHistory.objects.count() == 4
    assert StudentPromotionHistory.objects.get(student=place.mid[1]).note.startswith("Repeats the class")


def test_a_year_is_promoted_only_once(place):
    plan = load(place)
    decide(place, plan, [*place.low, *place.mid])
    assert confirm(place, plan).status_code == 200
    before = [where(one) for one in place.low]
    assert confirm(place, plan).status_code == 400
    assert decide(place, plan, place.low, "reset").status_code == 400
    assert len(load(place)["records"]) == 5  # the finished list stays readable
    assert [where(one) for one in place.low] == before and StudentPromotionHistory.objects.count() == 4


def test_nothing_moves_while_someone_is_undecided_or_has_no_section(place):
    plan = load(place)
    decide(place, plan, place.low)
    answer = confirm(place, plan)
    assert answer.status_code == 400 and "Charu T" in str(answer.data)

    Section.objects.filter(school_class__name="Grade 3").update(name="Red")
    Section.objects.create(school_class=Class.objects.get(name="Grade 3"), name="Blue")
    PromotionRecord.objects.update(to_section=None)
    decide(place, plan, place.mid)
    answer = confirm(place, plan)
    assert answer.status_code == 400 and "section" in str(answer.data)
    assert where(place.low[0])[0] == "Grade 1" and not StudentPromotionHistory.objects.exists()


def test_the_plan_follows_students_who_join_move_or_leave(place):
    load(place)
    late = place.student("Farah", 1, roll_no="9")
    Student.objects.filter(pk=place.low[0].pk).update(status="transferred")
    Student.objects.filter(pk=place.low[1].pk).update(current_class=place.mid[0].current_class, current_section=place.mid[0].current_section)
    rows = {row["student"]: row for row in load(place)["records"]}
    assert late.pk in rows and place.low[0].pk not in rows
    assert rows[place.low[1].pk]["to_class_name"] == "Grade 3"


def test_staff_can_choose_another_section(place):
    blue = Section.objects.create(school_class=Class.objects.get(name="Grade 2"), name="Blue")
    plan = load(place)
    row = next(one for one in plan["records"] if one["student"] == place.low[0].pk)
    answer = place.api().post(f"{URL}{plan['id']}/update-record/", {"record_id": row["id"], "status": "promote", "to_section": blue.pk}, format="json")
    assert answer.status_code == 200, answer.data
    decide(place, load(place), [place.low[1], *place.mid])
    assert confirm(place, plan).status_code == 200
    assert where(place.low[0])[:2] == ("Grade 2", "Blue")


def test_another_school_and_an_earlier_year_are_refused(place):
    plan, other = load(place), Place("OT")
    assert client(other.admin).post(f"{URL}{plan['id']}/confirm/", {}, format="json").status_code == 404
    assert client(other.admin).post(f"{URL}create-or-get/", {"academic_year": place.year.pk, "target_year": place.next.pk}, format="json").status_code == 400
    assert place.api().post(f"{URL}create-or-get/", {"academic_year": place.next.pk, "target_year": place.year.pk}, format="json").status_code == 400
    assert place.api().delete(f"{URL}{plan['id']}/").status_code == 405 and PromotionBatch.objects.count() == 1
