from django.db import migrations

from apps.access_control.private_details import STAFF_PRIVATE, STUDENT_PRIVATE
from apps.access_control.write_codes import EXTRA_PERMISSIONS

# Whoever fills in these records today goes on seeing them. Everyone else must be given the permission.
ENTERED_BY = {
    STUDENT_PRIVATE: ["student_info.add_student.add", "student_info.add_student.edit"],
    STAFF_PRIVATE: ["human_resource.staff.add", "human_resource.staff.edit"],
}


def seed(apps, schema_editor):
    Permission = apps.get_model("access_control", "Permission")
    RolePermission = apps.get_model("access_control", "RolePermission")
    Role = apps.get_model("access_control", "Role")
    names = {code: (name, module) for code, name, module in EXTRA_PERMISSIONS}
    for code, entered_by in ENTERED_BY.items():
        name, module = names[code]
        permission, _ = Permission.objects.get_or_create(code=code, defaults={"name": name, "module": module})
        roles = set(RolePermission.objects.filter(permission__code__in=entered_by).values_list("role_id", flat=True))
        # A principal looks up staff without entering them.
        roles |= set(
            Role.objects.filter(name__iexact="Principal", role_permissions__permission__code=code.replace("private_details", "staff"))
            .values_list("id", flat=True)
        )
        for role_id in roles:
            RolePermission.objects.get_or_create(role_id=role_id, permission=permission)


class Migration(migrations.Migration):
    dependencies = [("access_control", "0024_seed_sick_bay")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
