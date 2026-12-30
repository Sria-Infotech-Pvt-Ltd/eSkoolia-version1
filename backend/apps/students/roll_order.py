"""Class lists in roll number order. Roll numbers are text, so sorting them plainly gives 1, 10, 11, 2."""

from django.db.models import Case, IntegerField, Value, When
from django.db.models.functions import Length


def by_roll(path=""):
    """For .order_by(*by_roll()): 1, 2, 10, with students without a number last. `path` leads to the student: "student__"."""
    roll = f"{path}roll_no"
    no_number = Case(When(**{roll: ""}, then=Value(1)), default=Value(0), output_field=IntegerField())
    return no_number, Length(roll), roll
