"""
Management command: python manage.py seed_role_templates

Creates the default school role templates.
Safe to re-run — uses update_or_create.
"""
from django.core.management.base import BaseCommand
from apps.access_control.models import RoleTemplate

TEMPLATES = [
    {
        "name": "Subject Teacher",
        "description": "Suitable for subject teachers. Academics and attendance access only.",
        "module_tiers": {
            "academics": "operate",
            "student_info": "view",
            "fees": "none",
            "human_resource": "none",
            "transport": "none",
            "admin_section": "none",
            "library": "view",
            "inventory": "none",
            "examination": "operate",
            "behaviour": "none",
        },
    },
    {
        "name": "Class Teacher",
        "description": "Can manage attendance and behaviour for their class. Extends Subject Teacher.",
        "module_tiers": {
            "academics": "operate",
            "student_info": "operate",
            "fees": "none",
            "human_resource": "none",
            "transport": "none",
            "admin_section": "none",
            "library": "view",
            "inventory": "none",
            "examination": "operate",
            "behaviour": "manage",
        },
    },
    {
        "name": "Staff Coordinator",
        "description": "Supervisory role. Manages academics and staff scheduling.",
        "module_tiers": {
            "academics": "manage",
            "student_info": "manage",
            "fees": "view",
            "human_resource": "view",
            "transport": "operate",
            "admin_section": "none",
            "library": "operate",
            "inventory": "operate",
            "examination": "manage",
            "behaviour": "manage",
        },
    },
    {
        "name": "Accountant",
        "description": "Full access to fees and financial reports. No academic modules.",
        "module_tiers": {
            "academics": "none",
            "student_info": "view",
            "fees": "full",
            "human_resource": "none",
            "transport": "none",
            "admin_section": "none",
            "library": "none",
            "inventory": "none",
            "examination": "none",
            "behaviour": "none",
        },
    },
    {
        "name": "HR Staff",
        "description": "Full HR module access. No student or fee access.",
        "module_tiers": {
            "academics": "none",
            "student_info": "none",
            "fees": "none",
            "human_resource": "full",
            "transport": "none",
            "admin_section": "none",
            "library": "none",
            "inventory": "none",
            "examination": "none",
            "behaviour": "none",
        },
    },
    {
        "name": "Driver",
        "description": "View-only access to transport schedule. Nothing else.",
        "module_tiers": {
            "academics": "none",
            "student_info": "none",
            "fees": "none",
            "human_resource": "none",
            "transport": "view",
            "admin_section": "none",
            "library": "none",
            "inventory": "none",
            "examination": "none",
            "behaviour": "none",
        },
    },
    {
        "name": "Librarian",
        "description": "Full library access. View students for issue/return lookup.",
        "module_tiers": {
            "academics": "none",
            "student_info": "view",
            "fees": "none",
            "human_resource": "none",
            "transport": "none",
            "admin_section": "none",
            "library": "full",
            "inventory": "operate",
            "examination": "none",
            "behaviour": "none",
        },
    },
    {
        "name": "Receptionist",
        "description": "Admissions, visitor management, certificates. No fees or HR.",
        "module_tiers": {
            "academics": "none",
            "student_info": "view",
            "fees": "none",
            "human_resource": "none",
            "transport": "none",
            "admin_section": "operate",
            "library": "none",
            "inventory": "none",
            "examination": "none",
            "behaviour": "none",
        },
    },
]


class Command(BaseCommand):
    help = "Seed default role templates for Eskoolia."

    def handle(self, *args, **options):
        for t in TEMPLATES:
            obj, created = RoleTemplate.objects.update_or_create(
                name=t["name"],
                defaults={"description": t["description"], "module_tiers": t["module_tiers"]},
            )
            verb = "Created" if created else "Updated"
            self.stdout.write(f"{verb}: {obj.name}")
        self.stdout.write(self.style.SUCCESS(f"\n✅ {len(TEMPLATES)} role templates seeded."))
