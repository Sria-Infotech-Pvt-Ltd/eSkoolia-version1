from django.db import migrations

from apps.access_control.write_codes import write_permissions


def seed(apps, schema_editor):
    Permission = apps.get_model("access_control", "Permission")
    for code, name, module in write_permissions():
        if code.startswith("student_info.sick_bay."):
            Permission.objects.get_or_create(code=code, defaults={"name": name, "module": module})


class Migration(migrations.Migration):
    dependencies = [("access_control", "0023_seed_write_permissions")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
