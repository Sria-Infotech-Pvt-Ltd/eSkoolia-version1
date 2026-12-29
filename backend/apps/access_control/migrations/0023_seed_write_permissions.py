from django.db import migrations

from apps.access_control.write_codes import write_permissions


def seed(apps, schema_editor):
    Permission = apps.get_model("access_control", "Permission")
    for code, name, module in write_permissions():
        Permission.objects.get_or_create(code=code, defaults={"name": name, "module": module})


class Migration(migrations.Migration):
    dependencies = [("access_control", "0022_seed_core_setup_write")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
