from django.db import IntegrityError, transaction

from apps.core.models import Class
from apps.library.models import LibrarySettings

# D6: the junior fee group is stored as a list of class ids, filled once with every class up to the fourth year.
LAST_JUNIOR_POSITION = Class.position_of("Grade 4")


def default_junior_class_ids(school):
    return sorted(Class.objects.filter(school=school, numeric_order__lte=LAST_JUNIOR_POSITION).values_list("id", flat=True))


def get_settings(school):
    """Return the school's settings row, creating it with the D1 to D6 defaults on first use."""
    existing = LibrarySettings.objects.filter(school=school).first()
    if existing:
        return existing
    try:
        with transaction.atomic():
            return LibrarySettings.objects.create(
                school=school,
                junior_class_ids=default_junior_class_ids(school),
            )
    except IntegrityError:
        # A concurrent request created the row first (uq_library_settings_school).
        return LibrarySettings.objects.get(school=school)
