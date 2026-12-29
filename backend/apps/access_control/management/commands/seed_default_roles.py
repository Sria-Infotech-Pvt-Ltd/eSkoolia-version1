"""python manage.py seed_default_roles --school-code CODE [--create-missing]

Gives the usual roles (Accountant, Receptionist, Librarian ...) sensible starting
permissions. Only roles that have no permissions yet are filled. Parent logins that
were made without a role get theirs, so they can open the parent portal.
"""
from django.core.management.base import BaseCommand, CommandError

from apps.access_control.default_roles import fill_empty_roles, give_parent_logins_their_role
from apps.tenancy.models import School


class Command(BaseCommand):
    help = "Fill the usual roles of one school that have no permissions yet."

    def add_arguments(self, parser):
        parser.add_argument("--school-code", required=True)
        parser.add_argument("--create-missing", action="store_true", help="Also create the usual roles this school lacks.")

    def handle(self, *args, **options):
        school = School.objects.filter(code=options["school_code"]).first()
        if school is None:
            raise CommandError("No school has that code.")
        filled = fill_empty_roles(school, create_missing=options["create_missing"])
        self.stdout.write(self.style.SUCCESS(f"Filled {len(filled)} role(s): {', '.join(filled) or 'none needed it'}"))
        self.stdout.write(self.style.SUCCESS(f"Parent logins given their role: {give_parent_logins_their_role(school)}"))
