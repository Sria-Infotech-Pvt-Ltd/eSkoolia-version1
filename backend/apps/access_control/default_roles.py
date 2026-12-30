"""Starting permissions for the usual school roles.

A role is filled only while it has no permissions at all, so nothing an admin has
chosen is ever changed. Admins can adjust every role afterwards on Roles & Permissions.
"""
from .models import Permission, Role, RolePermission, UserRole

VIEW, EDIT, FULL = "view", "edit", "full"

# role name -> {module or module.feature: level}. The longest matching key wins; None = nothing.
DEFAULT_ROLES = {
    "Principal": {
        "dashboard": VIEW, "academics": FULL, "examination": FULL, "student_info": FULL, "behaviour": FULL,
        "admin_section": FULL, "human_resource": VIEW, "human_resource.apply_leave": EDIT, "fees": VIEW, "accounts": VIEW,
        "library": VIEW, "transport": VIEW, "inventory": VIEW, "utilities": EDIT, "settings.holidays": VIEW,
        "settings.school_info": VIEW,
    },
    "Vice Principal": {
        "dashboard": VIEW, "academics": FULL, "examination": FULL, "student_info": EDIT, "behaviour": FULL,
        "admin_section": EDIT, "human_resource": VIEW, "human_resource.payroll": None, "human_resource.apply_leave": EDIT,
        "human_resource.private_details": None,
        "library": VIEW, "transport": VIEW, "utilities": EDIT, "settings.holidays": VIEW,
    },
    "Office Administrator": {
        "admin_section": EDIT, "student_info": EDIT, "academics": VIEW, "utilities": EDIT, "settings.holidays": VIEW,
    },
    "Receptionist": {"admin_section": EDIT, "student_info.student_list": VIEW, "student_info.sick_bay": EDIT},
    "Librarian": {"library": FULL},
    "HR Executive": {
        "human_resource": FULL, "settings.holidays": EDIT, "settings.leave_policy": EDIT,
        "settings.attendance_rules": EDIT, "settings.staff_profile": VIEW,
    },
    "School Nurse": {"student_info.student_list": VIEW, "student_info.student_attendance": VIEW, "student_info.sick_bay": FULL},
    "Lab Assistant": {"inventory": EDIT},
    "Accountant": {"fees": FULL, "accounts": FULL, "human_resource.payroll": VIEW},
    "Fee Cashier": {"fees": VIEW, "fees.fees_collection": EDIT, "fees.fees_due": EDIT},
    "Transport Staff": {"transport": VIEW, "transport.attendance": EDIT, "transport.tracking": EDIT},
}

READ_ACTIONS = {"view", "read"}
# Actions that remove things, or that decide for others, need FULL.
FULL_ONLY_ACTIONS = {"delete", "manage", "withdraw", "waive", "waive_fine", "resolve", "review", "import", "export"}


def _level_for(code, rules):
    best, level = -1, None
    for key, value in rules.items():
        if (code == key or code.startswith(f"{key}.")) and len(key) > best:
            best, level = len(key), value
    return level


def codes_for(rules, all_codes):
    picked = set()
    for code in all_codes:
        level, action = _level_for(code, rules), code.rsplit(".", 1)[-1]
        if level == FULL or (level and action in READ_ACTIONS) or (level == EDIT and action not in FULL_ONLY_ACTIONS):
            picked.add(code)
    return picked


def portal_role(school, portal):
    """The school's role that opens the student, parent or teacher portal. Made when the school has none."""
    role = Role.objects.filter(school=school, portal_type=portal, is_active=True).order_by("id").first()
    if role is None:
        role, made = Role.objects.get_or_create(school=school, name=portal.title(), defaults={"portal_type": portal, "is_system": True})
        if not made:  # the right name, but it opened the office portal or was switched off
            role.portal_type, role.is_active = portal, True
            role.save(update_fields=["portal_type", "is_active", "updated_at"])
    return role


def give_parent_logins_their_role(school):
    """Parent logins made before they were given a role. Returns how many were repaired."""
    from apps.students.models import Guardian

    users = set(Guardian.objects.filter(school=school, user__isnull=False).values_list("user_id", flat=True))
    users -= set(UserRole.objects.filter(user_id__in=users, role__portal_type="parent", role__is_active=True).values_list("user_id", flat=True))
    if users:
        role = portal_role(school, "parent")
        UserRole.objects.bulk_create([UserRole(user_id=pk, role=role) for pk in sorted(users)], ignore_conflicts=True)
    return len(users)


def fill_empty_roles(school, *, create_missing=False):
    """Give the usual roles of one school their starting permissions. Returns the role names filled."""
    permissions = dict(Permission.objects.exclude(code="*").values_list("code", "id"))
    filled = []
    for name, rules in DEFAULT_ROLES.items():
        role = Role.objects.filter(school=school, name__iexact=name).first()
        if role is None:
            if not create_missing:
                continue
            role = Role.objects.create(school=school, name=name, portal_type="admin")
        if role.role_permissions.exists():
            continue
        RolePermission.objects.bulk_create(
            [RolePermission(role=role, permission_id=permissions[code]) for code in sorted(codes_for(rules, permissions))],
            ignore_conflicts=True,
        )
        filled.append(role.name)
    return filled
