from django.db import migrations, models


def mark_finished(apps, schema_editor):
    """Events that already have results are finished; the rest stay drafts."""
    Competition = apps.get_model("competitions", "Competition")
    Competition.objects.filter(results__isnull=False).distinct().update(status="final")


class Migration(migrations.Migration):
    dependencies = [("competitions", "0001_initial")]
    operations = [
        migrations.AddField("competition", "status", models.CharField(
            choices=[("draft", "Draft"), ("final", "Final")], db_index=True, default="draft", max_length=10)),
        migrations.AddField("competition", "finalised_at", models.DateTimeField(blank=True, null=True)),
        migrations.AddField("competition", "details", models.JSONField(blank=True, default=dict)),
        migrations.AddField("result", "details", models.JSONField(blank=True, default=dict)),
        migrations.AlterField("competition", "level", models.CharField(
            choices=[("intra_class", "Intra-Class"), ("inter_class", "Inter-Class"), ("intra_school", "Intra-School"),
                     ("inter_house", "Inter-House"), ("inter_school", "Inter-School"), ("district", "District"),
                     ("state", "State"), ("national", "National"), ("international", "International")],
            default="intra_school", max_length=30)),
        migrations.AlterField("result", "position", models.CharField(
            blank=True, choices=[("1st", "1st Place"), ("2nd", "2nd Place"), ("3rd", "3rd Place"),
                     ("consolation", "Consolation"), ("participation", "Participation"),
                     ("not_participated", "Not Participated")], max_length=20)),
        migrations.RunPython(mark_finished, migrations.RunPython.noop),
    ]
