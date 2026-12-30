import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("students", "0030_sick_bay"),
        ("tenancy", "0023_backfill_missing_schooltenant_rows"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="SickBayNote",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "kind",
                    models.CharField(
                        choices=[
                            ("arrived", "Arrived"),
                            ("status", "Status"),
                            ("care", "Care"),
                            ("parent", "Parent"),
                        ],
                        max_length=7,
                    ),
                ),
                ("text", models.CharField(blank=True, max_length=400)),
                (
                    "temperature",
                    models.DecimalField(
                        blank=True, decimal_places=1, max_digits=4, null=True
                    ),
                ),
                ("at", models.DateTimeField(default=django.utils.timezone.now)),
            ],
            options={
                "db_table": "student_sick_bay_notes",
                "ordering": ["at", "id"],
            },
        ),
        migrations.AddField(
            model_name="sickbayvisit",
            name="parent_told_by",
            field=models.CharField(
                blank=True,
                choices=[("message", "Message"), ("call", "Phone call")],
                max_length=7,
            ),
        ),
        migrations.AddIndex(
            model_name="sickbayvisit",
            index=models.Index(
                fields=["school", "-arrived_at"], name="idx_sick_bay_school_arrived"
            ),
        ),
        migrations.AddField(
            model_name="sickbaynote",
            name="by",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="+",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddField(
            model_name="sickbaynote",
            name="visit",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="notes",
                to="students.sickbayvisit",
            ),
        ),
    ]
