"""The school's own details (address, phones, logo, registration numbers), kept in its SchoolTenant record."""
import uuid

from .models import SchoolTenant
from .provisioning import sanitize_subdomain


def school_profile(school) -> SchoolTenant:
    """The record behind Settings > School Info, made on first use for a school that was added without one."""
    profile = SchoolTenant.objects.filter(school=school).first()
    if profile:
        return profile
    base = sanitize_subdomain(school.subdomain or school.code or f"school{school.id}")
    schema_name, suffix = base, 1
    while SchoolTenant.objects.filter(schema_name=schema_name).exists():
        suffix += 1
        schema_name = f"{base[:58]}_{suffix}"
    return SchoolTenant.objects.create(
        tenant_id=f"TNT{uuid.uuid4().hex[:12].upper()}", schema_name=schema_name, school=school, name=school.name, status="active",
    )
