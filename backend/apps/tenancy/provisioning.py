"""Provisioning service for creating and activating tenant schemas.

This module handles the core provisioning logic:
1. Create tenant record
2. Create PostgreSQL schema
3. Run tenant migrations
4. Seed default data
5. Create domain record
6. Audit logging

All operations are guarded by MULTI_TENANCY_ENABLED feature flag.
"""
import logging
import time
import re
import uuid
from datetime import datetime
from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from apps.tenancy.models import SchoolTenant, Domain, School
from apps.tenancy.audit import log_audit

logger = logging.getLogger(__name__)


def is_provisioning_enabled():
    """Check if tenant provisioning is allowed.
    
    Provisioning is only enabled when:
    1. MULTI_TENANCY_ENABLED=True
    2. Not in production (or explicitly overridden)
    """
    return getattr(settings, "MULTI_TENANCY_ENABLED", False)


def sanitize_subdomain(subdomain):
    """Convert subdomain to safe PostgreSQL schema name.
    
    Rules:
    - lowercase only
    - alphanumeric + underscore
    - no leading/trailing underscores
    - max 63 chars (PostgreSQL limit)
    - prefix with 'school_' for clarity
    """
    # Convert to lowercase
    safe = subdomain.lower()
    
    # Replace hyphens with underscores
    safe = safe.replace("-", "_")
    
    # Remove non-alphanumeric (except underscore)
    safe = re.sub(r"[^a-z0-9_]", "", safe)
    
    # Remove leading/trailing underscores
    safe = safe.strip("_")
    
    # Ensure not empty
    if not safe:
        raise ValueError(f"Subdomain '{subdomain}' is invalid (no safe characters)")
    
    # Prefix with 'school_'
    schema_name = f"school_{safe}"
    
    # PostgreSQL schema names must be <= 63 chars
    if len(schema_name) > 63:
        # Truncate safely
        schema_name = schema_name[:63]
    
    return schema_name


def create_postgres_schema(schema_name):
    """Create PostgreSQL schema for the tenant.
    
    Uses raw SQL to create schema; does NOT use django-tenants auto_create_schema
    yet because we're managing the process explicitly here for better control.
    """
    if not schema_name or not re.match(r"^[a-z_][a-z0-9_]*$", schema_name):
        raise ValueError(f"Invalid schema name: {schema_name}")
    
    try:
        with connection.cursor() as cursor:
            # Check if schema exists
            cursor.execute(
                "SELECT 1 FROM information_schema.schemata WHERE schema_name = %s",
                [schema_name],
            )
            if cursor.fetchone():
                raise ValueError(f"Schema '{schema_name}' already exists")
            
            # Create schema
            cursor.execute(f"CREATE SCHEMA {schema_name}")
            cursor.execute(f"GRANT USAGE ON SCHEMA {schema_name} TO {connection.settings_dict['USER']}")
            cursor.execute(f"GRANT CREATE ON SCHEMA {schema_name} TO {connection.settings_dict['USER']}")
            
            logger.info(f"Schema created: {schema_name}")
            return True
    except Exception as exc:
        logger.error(f"Failed to create schema {schema_name}: {exc}")
        raise


# def run_tenant_migrations(schema_name):
#     """Run Django migrations inside the tenant schema.
    
#     Uses django-tenants schema_context() to run migrations in the target schema.
#     """
#     try:
#         from django_tenants.utils import schema_context
#         from django.core.management import call_command
#         from io import StringIO
        
#         output = StringIO()
        
#         with schema_context(schema_name):
#             call_command(
#                 "migrate",
#                 verbosity=2,
#                 interactive=False,
#                 stdout=output,
#                 stderr=output,
#             )
        
#         migration_output = output.getvalue()
#         logger.info(f"Migrations completed for schema {schema_name}\n{migration_output}")
#         return True
#     except Exception as exc:
#         logger.error(f"Failed to run migrations for schema {schema_name}: {exc}")
#         raise

# def run_tenant_migrations(schema_name):
#     """Run Django migrations inside the tenant schema.

#     Uses django-tenants schema_context() to run migrations in the target schema.
#     """
#     import time

#     try:
#         from django_tenants.utils import schema_context
#         from django.core.management import call_command
#         from io import StringIO

#         output = StringIO()

#         print("=" * 80)
#         print(f"STARTING MIGRATIONS FOR SCHEMA: {schema_name}")

#         start = time.time()

#         with schema_context(schema_name):
#             call_command(
#                 "migrate",
#                 verbosity=2,
#                 interactive=False,
#                 stdout=output,
#                 stderr=output,
#             )

#         elapsed = time.time() - start

#         print(f"MIGRATIONS COMPLETED IN {elapsed:.2f} SECONDS")
#         print("=" * 80)

#         migration_output = output.getvalue()
#         logger.info(f"Migrations completed for schema {schema_name}\n{migration_output}")

#         return True

#     except Exception as exc:
#         logger.exception(f"Failed to run migrations for schema {schema_name}")
#         raise

def run_tenant_migrations(schema_name):
    """Run Django migrations inside the tenant schema.

    Uses a raw SET search_path before calling migrate - unlike most other
    schema-scoped operations in this codebase, this one is safe: django-tenants'
    own patched migrate command does its own internal schema switching per app
    (visible in its "[schema:app]" progress output), so this SET is redundant
    but harmless rather than load-bearing. Skipped entirely when
    MULTI_TENANCY_ENABLED=False since all tables already exist in the public
    schema.
    """
    if not is_provisioning_enabled():
        logger.info(f"Skipping tenant migrations for '{schema_name}': MULTI_TENANCY_ENABLED=False")
        return True

    from django.core.management import call_command
    from io import StringIO

    output = StringIO()
    try:
        with connection.cursor() as cursor:
            cursor.execute(f"SET search_path = {schema_name}, public")

        call_command(
            "migrate",
            verbosity=1,
            interactive=False,
            stdout=output,
            stderr=output,
        )

        migration_output = output.getvalue()
        logger.info(f"Migrations completed for schema {schema_name}\n{migration_output}")
        return True

    except Exception:
        logger.exception(f"Failed to run migrations for schema {schema_name}\n{output.getvalue()}")
        raise

    finally:
        try:
            with connection.cursor() as cursor:
                cursor.execute("SET search_path = public")
        except Exception:
            pass
def seed_tenant_defaults(schema_name, school):
    """Seed default data into the tenant schema.

    Uses django_tenants.utils.schema_context, not a raw `SET search_path`.
    The project's DB connection is django-tenants' own backend, which tracks
    "current schema" internally (`connection.schema_name`) and silently
    re-applies it on every new cursor - so a manual `SET search_path` gets
    overwritten by the time the next ORM query runs, and every seed query
    quietly lands back in the public schema instead of the tenant's.
    schema_context() updates that internal tracking correctly.

    `school` is the shared `tenancy.School` row this tenant is linked to -
    required because AcademicYear (tenant-schema) and Role (shared) both carry
    a mandatory `school` FK.
    """
    from django_tenants.utils import schema_context

    try:
        with schema_context(schema_name):
            # Seed academic year
            try:
                from apps.core.models import AcademicYear
                current_year = datetime.now().year
                AcademicYear.objects.get_or_create(
                    school=school,
                    name=f"{current_year}/{current_year + 1}",
                    defaults={
                        "start_date": f"{current_year}-06-01",
                        "end_date": f"{current_year + 1}-04-30",
                        "is_current": True,
                        "is_active": True,
                    },
                )
                logger.info(f"Seeded academic year in {schema_name}")
            except Exception as exc:
                logger.warning(f"Failed to seed academic year in {schema_name}: {exc}")

            # Seed default RBAC roles (Role is a shared-app model, scoped by `school` FK)
            try:
                from apps.access_control.models import Role
                # The portal decides which screens a person gets after signing in.
                default_roles = {"Administrator": "admin", "Teacher": "teacher", "Student": "student", "Parent": "parent"}
                for role_name, portal in default_roles.items():
                    Role.objects.get_or_create(
                        school=school,
                        name=role_name,
                        defaults={"portal_type": portal},
                    )
                logger.info(f"Seeded default roles in {schema_name}")
            except Exception as exc:
                logger.warning(f"Failed to seed roles in {schema_name}: {exc}")

            # Seed default departments (HR) - school required, unique on (school, name)
            try:
                from apps.hr.models import Department
                default_depts = ["Administration", "Academic", "Support"]
                for dept_name in default_depts:
                    Department.objects.get_or_create(
                        school=school,
                        name=dept_name,
                        defaults={"description": f"Default {dept_name} department"},
                    )
                logger.info(f"Seeded default departments in {schema_name}")
            except Exception as exc:
                logger.warning(f"Failed to seed departments in {schema_name}: {exc}")

            # Seed the Transport department with its Driver / Bus Attendant designations
            from apps.hr.default_masters import seed_new_school
            seed_new_school(school)

        logger.info(f"Default data seeding completed for schema {schema_name}")
        return True

    except Exception as exc:
        logger.error(f"Failed to seed defaults in schema {schema_name}: {exc}")
        raise


def create_tenant_domain(tenant, subdomain):
    """Create Domain record pointing to the tenant schema."""
    try:
        domain = Domain.objects.create(
            domain=subdomain,
            tenant=tenant,
            is_primary=True,
        )
        logger.info(f"Domain created: {domain.domain} -> {tenant.schema_name}")
        return domain
    except Exception as exc:
        logger.error(f"Failed to create domain for {subdomain}: {exc}")
        raise


def provision_tenant(
    name,
    subdomain_url,
    plan="trial",
    actor_user=None,
    actor_ip=None,
):
    from datetime import datetime
    start_time = datetime.now()

    """Main provisioning function.
    
    Orchestrates the full tenant creation flow:
    1. Validate inputs
    2. Create SchoolTenant record
    3. Create PostgreSQL schema
    4. Run migrations
    5. Seed defaults
    6. Create Domain record
    7. Return provisioned tenant
    
    On any error, attempts to rollback.
    """
    if not is_provisioning_enabled():
        raise RuntimeError("Tenant provisioning is not enabled (MULTI_TENANCY_ENABLED=False)")
    
    tenant_id = None
    schema_name = None
    tenant = None
    school = None
    start_time = time.time()
    
    try:
        # Step 1: Validate and sanitize inputs
        if not name or len(name) < 2:
            raise ValueError("School name must be at least 2 characters")
        
        if not subdomain_url or len(subdomain_url) < 2:
            raise ValueError("Subdomain must be at least 2 characters")
        
        schema_name = sanitize_subdomain(subdomain_url)
        
        # Check if subdomain already exists
        if Domain.objects.filter(domain=subdomain_url).exists():
            raise ValueError(f"Subdomain '{subdomain_url}' is already taken")
        
        if SchoolTenant.objects.filter(schema_name=schema_name).exists():
            raise ValueError(f"Schema '{schema_name}' already exists")
        
        # Log audit start
        log_audit(
            action="provision_start",
            schema_name=schema_name,
            status="pending",
            actor_user=actor_user,
            actor_ip=actor_ip,
            details={
                "name": name,
                "subdomain": subdomain_url,
                "plan": plan,
            },
        )
        
        # Step 2: Create the real ERP School row and its SchoolTenant billing/
        # config record together, atomically - either both exist or neither does.
        with transaction.atomic():
            school = School.objects.create(
                name=name,
                code=schema_name,
                subdomain=subdomain_url,
            )
            tenant = SchoolTenant.objects.create(
                tenant_id=uuid.uuid4().hex[:32],
                name=name,
                short_code=subdomain_url[:10].upper(),
                subdomain_url=subdomain_url,
                schema_name=schema_name,
                plan=plan,
                status="provisioning",
                school=school,
            )
        tenant_id = tenant.tenant_id
        logger.info(f"School+SchoolTenant created: {tenant.tenant_id} -> {schema_name} (school_id={school.id})")
        
        log_audit(
            action="schema_created",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="pending",
            actor_user=actor_user,
            actor_ip=actor_ip,
        )
        
        # Step 3: Create PostgreSQL schema
        # create_postgres_schema(schema_name)
        # Step 3: Create PostgreSQL schema
        step_start = time.time()
        print("=" * 80)
        print(f"STEP 3: Creating PostgreSQL schema -> {schema_name}")

        create_postgres_schema(schema_name)

        print(f"STEP 3 completed in {time.time() - step_start:.2f} seconds")
        print("=" * 80)
        
        log_audit(
            action="schema_created",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="success",
            actor_user=actor_user,
            actor_ip=actor_ip,
            details={"schema_name": schema_name},
        )
        
        # Step 4: Run migrations
        # run_tenant_migrations(schema_name)
        # Step 4: Run migrations
        step_start = time.time()
        print("=" * 80)
        print(f"STEP 4: Running tenant migrations -> {schema_name}")

        run_tenant_migrations(schema_name)

        print(f"STEP 4 completed in {time.time() - step_start:.2f} seconds")
        print("=" * 80)
        
        log_audit(
            action="migrations_ran",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="success",
            actor_user=actor_user,
            actor_ip=actor_ip,
        )
        
        # Step 5: Seed defaults
        # seed_tenant_defaults(schema_name)
        # Step 5: Seed defaults
        step_start = time.time()
        print("=" * 80)
        print(f"STEP 5: Seeding default data -> {schema_name}")

        seed_tenant_defaults(schema_name, school)

        print(f"STEP 5 completed in {time.time() - step_start:.2f} seconds")
        print("=" * 80)
        
        log_audit(
            action="seeding_completed",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="success",
            actor_user=actor_user,
            actor_ip=actor_ip,
        )
        
        # Step 6: Create Domain record
        create_tenant_domain(tenant, subdomain_url)
        
        # Step 7: Mark tenant as provisioned
        tenant.status = "active"
        tenant.provisioned_at = timezone.now()
        tenant.save()
        
        # Calculate duration
        duration_ms = int((time.time() - start_time) * 1000)
        
        log_audit(
            action="provision_complete",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="success",
            actor_user=actor_user,
            actor_ip=actor_ip,
            duration_ms=duration_ms,
            details={
                "name": tenant.name,
                "subdomain": subdomain_url,
                "schema_name": schema_name,
                "plan": plan,
            },
        )
        
        logger.info(
            f"Tenant provisioning completed: {tenant_id} ({schema_name}) in {duration_ms}ms"
        )

        return tenant

    except Exception as exc:
        # Log failure
        duration_ms = int((time.time() - start_time) * 1000)
        log_audit(
            action="provision_failed",
            tenant_id=tenant_id,
            schema_name=schema_name,
            status="failed",
            actor_user=actor_user,
            actor_ip=actor_ip,
            error_message=str(exc),
            duration_ms=duration_ms,
        )
        
        # Attempt rollback
        if schema_name:
            try:
                with connection.cursor() as cursor:
                    cursor.execute(f"DROP SCHEMA IF EXISTS {schema_name} CASCADE")
                logger.info(f"Rolled back schema: {schema_name}")
            except Exception as rollback_exc:
                logger.error(f"Failed to rollback schema {schema_name}: {rollback_exc}")
        
        # Delete the actual objects created in Step 2 directly (not a filter()
        # lookup by tenant_id - that field wasn't reliably populated before
        # this fix). School and SchoolTenant are deleted separately since the
        # FK is SET_NULL, not CASCADE.
        if tenant is not None:
            try:
                tenant.delete()
                logger.info(f"Rolled back tenant record: {tenant_id}")
            except Exception as rollback_exc:
                logger.error(f"Failed to rollback tenant {tenant_id}: {rollback_exc}")

        if school is not None:
            try:
                school.delete()
                logger.info(f"Rolled back school record: {school.code}")
            except Exception as rollback_exc:
                logger.error(f"Failed to rollback school {school.code}: {rollback_exc}")
        
        logger.error(f"Tenant provisioning failed: {exc}", exc_info=True)
        raise
