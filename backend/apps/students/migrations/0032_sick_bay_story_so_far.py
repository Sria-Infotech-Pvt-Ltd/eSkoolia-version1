from django.db import migrations


def tell_the_story_so_far(apps, schema_editor):
    """Visits recorded before this change get the lines that can be read from the visit itself."""
    Visit, Note = apps.get_model("students", "SickBayVisit"), apps.get_model("students", "SickBayNote")
    lines = []
    for visit in Visit.objects.iterator():
        by = visit.recorded_by_id
        lines.append(Note(visit=visit, kind="arrived", text=visit.complaint, by_id=by, at=visit.arrived_at))
        if visit.care_given:
            lines.append(Note(visit=visit, kind="care", text=visit.care_given, by_id=by, at=visit.arrived_at))
        if visit.parent_told_at:
            lines.append(Note(visit=visit, kind="parent", text="Parent told", at=visit.parent_told_at))
        if visit.closed_at:
            lines.append(Note(visit=visit, kind="status", text="Sent home" if visit.status == "sent_home" else "Back in class", at=visit.closed_at))
    Note.objects.bulk_create(lines, batch_size=500)
    Visit.objects.filter(parent_told_at__isnull=False, parent_told_by="").update(parent_told_by="message")


class Migration(migrations.Migration):
    dependencies = [("students", "0031_sick_bay_story")]
    operations = [migrations.RunPython(tell_the_story_so_far, migrations.RunPython.noop)]
