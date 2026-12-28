from django.db import migrations


def seed(apps, schema_editor):
    apps.get_model("access_control", "Permission").objects.update_or_create(
        code="academics.core_setup.write", defaults={"name": "Core Setup Edit", "module": "academics"}
    )


class Migration(migrations.Migration):
    dependencies = [("access_control", "0020_seed_transport_settings_permissions")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
