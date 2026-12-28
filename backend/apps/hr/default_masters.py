"""
Default HR master records every school needs for Transport Staff.

Transport > Staff > Add Staff only offers employees whose HR department is named
"Transport" and whose designation contains "Driver" / "Attendant"
(apps/transport/services/staff_eligibility.py). Providing those records by default
means administrators select them during onboarding instead of typing them.

New schools get them when the school is created. Existing schools get them only
through `manage.py seed_transport_hr_defaults` (dry run unless --apply is given);
they are deliberately NOT created on page reads, so deploying this code never
writes to an existing school and never brings back a record a school deleted.

These are job titles only: no access role or permission is created or assigned.
"""
import logging
from dataclasses import dataclass, field

from django.db import transaction
from django.db.models.functions import Lower, Trim

from apps.tenancy.models import School

from .models import Department, Designation

logger = logging.getLogger(__name__)

TRANSPORT_DEPARTMENT_NAME = "Transport"
TRANSPORT_DESIGNATION_NAMES = ("Driver", "Bus Attendant")


@dataclass
class SeedResult:
    created: list = field(default_factory=list)
    existing: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def _named(queryset, name):
    """Rows whose name matches ignoring case and surrounding spaces (same rule as staff eligibility)."""
    return queryset.annotate(_clean_name=Lower(Trim("name"))).filter(_clean_name=name.lower())


@transaction.atomic
def ensure_transport_hr_defaults(school, *, dry_run=False):
    """
    Create the missing Transport department / Driver / Bus Attendant designations of one school.

    Idempotent. Existing rows are reused exactly as they are: never renamed,
    reactivated or otherwise edited. With dry_run nothing is written.
    """
    result = SeedResult()
    # Serialise concurrent runs for the same school so they cannot both insert.
    School.objects.select_for_update().get(pk=school.pk)

    # A school may already hold case variants ("Transport", "TRANSPORT"); prefer an active one.
    departments = list(_named(Department.objects.filter(school=school), TRANSPORT_DEPARTMENT_NAME).order_by("-is_active", "id"))
    if departments:
        department = departments[0]
        result.existing.append(f"department {department.name!r}")
        if len(departments) > 1:
            result.warnings.append(f"{len(departments)} departments match {TRANSPORT_DEPARTMENT_NAME!r}; using id {department.pk}")
        if not department.is_active:
            result.warnings.append(f"department {department.name!r} is inactive; left unchanged")
    else:
        department = Department(
            school=school, name=TRANSPORT_DEPARTMENT_NAME, dept_type="Transport", description="Default Transport department",
        )
        if not dry_run:
            department.save()
        result.created.append(f"department {TRANSPORT_DEPARTMENT_NAME!r}")

    for name in TRANSPORT_DESIGNATION_NAMES:
        match = _named(Designation.objects.filter(school=school, department__in=departments), name).order_by("-is_active", "id").first()
        if match:
            result.existing.append(f"designation {match.name!r}")
            if not match.is_active:
                result.warnings.append(f"designation {match.name!r} is inactive; left unchanged")
            continue
        if not dry_run:
            # role_template must be explicit: the model default is "Teacher", which would add
            # drivers and attendants to "Teachers" broadcasts (apps/communication/broadcast.py).
            Designation.objects.create(school=school, department=department, name=name, role_template="Transport")
        result.created.append(f"designation {name!r}")
    return result


def seed_new_school(school):
    """Best-effort call for school creation: a failure is logged and never blocks the new school."""
    try:
        ensure_transport_hr_defaults(school)
    except Exception:
        logger.exception("Failed to seed Transport HR defaults for school %s", school.pk)
