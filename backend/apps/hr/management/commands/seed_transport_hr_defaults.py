"""Add the default Transport department and Driver / Bus Attendant designations to existing schools.

Only creates what is missing; existing records are never changed. Safe to repeat.
Nothing is written unless --apply is given.

Usage:
    python manage.py seed_transport_hr_defaults --all                   # preview
    python manage.py seed_transport_hr_defaults --school-id 5 --apply
    python manage.py seed_transport_hr_defaults --all --apply
"""
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection

from apps.hr.default_masters import ensure_transport_hr_defaults
from apps.tenancy.models import School


class Command(BaseCommand):
    help = "Add missing default Transport HR department and designations to existing schools (dry run by default)"

    def add_arguments(self, parser):
        target = parser.add_mutually_exclusive_group(required=True)
        target.add_argument("--school-id", type=int, help="Only this school.")
        target.add_argument("--all", action="store_true", help="Every school.")
        parser.add_argument("--apply", action="store_true", help="Write the changes. Without it, only report them.")

    def handle(self, *args, **options):
        if getattr(settings, "MULTI_TENANCY_ENABLED", False):
            raise CommandError("This command supports single-schema mode only (MULTI_TENANCY_ENABLED is on).")

        schools = School.objects.order_by("id")
        if options["school_id"] is not None:
            schools = schools.filter(pk=options["school_id"])
            if not schools.exists():
                raise CommandError(f"School {options['school_id']} not found.")

        apply = options["apply"]
        database = connection.settings_dict
        self.stdout.write(f"Database: {database.get('HOST') or 'local'} / {database['NAME']}")
        created = 0
        for school in schools:
            result = ensure_transport_hr_defaults(school, dry_run=not apply)
            created += len(result.created)
            verb = "created" if apply else "would create"
            self.stdout.write(f"School {school.pk} ({school.name}): {verb} {', '.join(result.created) or 'nothing'}")
            for warning in result.warnings:
                self.stdout.write(self.style.WARNING(f"  Note: {warning}"))
        self.stdout.write(self.style.SUCCESS(f"{'Created' if apply else 'Would create'}: {created}"))
        if not apply:
            self.stdout.write("Dry run - no changes written. Re-run with --apply to write them.")
