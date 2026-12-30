"""Students return a book in their class's very next library period (was: at least 10 days away)."""
from django.db import migrations, models


def follow_the_new_default(apps, schema_editor):
    """Schools that never saved their library settings still hold the old default; a chosen number is kept."""
    apps.get_model("library", "LibrarySettings").objects.filter(
        student_min_due_days=10, updated_by__isnull=True).update(student_min_due_days=1)


class Migration(migrations.Migration):
    dependencies = [("library", "0014_drop_deprecated_quantities")]

    operations = [
        migrations.AlterField("librarysettings", "student_min_due_days", models.PositiveSmallIntegerField(default=1)),
        migrations.RunPython(follow_the_new_default, migrations.RunPython.noop),
    ]
