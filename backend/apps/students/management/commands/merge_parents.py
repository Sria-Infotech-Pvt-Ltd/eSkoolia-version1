"""python manage.py merge_parents --school-code CODE [--fix]

Finds parents entered more than once (same mobile number and first name) and joins them, so one
login shows all their children. Without --fix it only lists them. Run it once after an update.
"""
from django.core.management.base import BaseCommand, CommandError

from apps.students.families import doubles, merge
from apps.students.models import Student
from apps.tenancy.models import School


class Command(BaseCommand):
    help = "Join double parent records of one school."

    def add_arguments(self, parser):
        parser.add_argument("--school-code", required=True)
        parser.add_argument("--fix", action="store_true", help="Really join them.")

    def handle(self, *args, **options):
        school = School.objects.filter(code=options["school_code"]).first()
        if school is None:
            raise CommandError("No school has that code.")
        joined = 0
        for keep, extras in doubles(school):
            for extra in extras:
                children = Student.objects.filter(guardian=extra).count()
                if keep.user_id and extra.user_id:
                    self.stdout.write(self.style.WARNING(f"Guardian {extra.pk} and {keep.pk} both have a login: please check them by hand."))
                    continue
                self.stdout.write(f"Guardian {extra.pk} ({children} children) joins guardian {keep.pk}")
                if options["fix"]:
                    keep = merge(keep, extra)
                joined += 1
        self.stdout.write(self.style.SUCCESS(f"{joined} double record(s) {'joined' if options['fix'] else 'found. Run again with --fix to join them'}"))
