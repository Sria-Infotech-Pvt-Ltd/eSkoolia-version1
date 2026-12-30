from rest_framework import permissions, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.core.models import AcademicYear

from .models import School
from .profile import school_profile
from .serializers import SchoolSerializer


class SchoolViewSet(viewsets.ModelViewSet):
    serializer_class = SchoolSerializer
    permission_classes = [permissions.IsAuthenticated]

    def _require_admin(self):
        user = self.request.user
        if not (user.is_superuser or getattr(user, "is_school_admin", False)):
            raise PermissionDenied("You do not have permission to manage schools.")

    def get_queryset(self):
        self._require_admin()
        user = self.request.user
        queryset = School.objects.all().order_by("name")
        if user.is_superuser:
            return queryset
        if user.school_id:
            return queryset.filter(id=user.school_id)
        return queryset.none()

    def perform_create(self, serializer):
        user = self.request.user
        if not user.is_superuser:
            raise PermissionDenied("Only superusers can add schools.")
        school = serializer.save()
        school_profile(school)
        from apps.hr.default_masters import seed_new_school
        seed_new_school(school)

    def perform_destroy(self, instance):
        user = self.request.user
        if not user.is_superuser:
            raise PermissionDenied("Only superusers can delete schools.")
        super().perform_destroy(instance)


@api_view(["GET"])
@permission_classes([AllowAny])
def school_info_view(request):
    """Public endpoint — returns school branding info for the login page.

    Called by the frontend BEFORE the user logs in so the login page can
    display the correct school name, logo, and brand colour.

    Query params:
        subdomain (required) — e.g. ?subdomain=springdale
    """
    subdomain = request.query_params.get("subdomain", "").strip().lower()
    if not subdomain:
        return Response({"error": "subdomain query parameter is required"}, status=400)

    try:
        from apps.tenancy.models import Domain
        
        # First try exact match (subdomain stored as-is)
        domain = Domain.objects.select_related("tenant").filter(domain=subdomain).first()
        # Fall back to prefix match for full FQDNs like "testschool.eskoolia.local"
        if domain is None:
            domain = Domain.objects.select_related("tenant").filter(
                domain__startswith=f"{subdomain}."
            ).first()
        if domain is None:
            return Response({"error": "School not found"}, status=404)
        tenant = domain.tenant
        year = AcademicYear.objects.filter(school_id=tenant.school_id, is_current=True).first() if tenant.school_id else None
        return Response({
            "academic_year": year.name if year else "",
            # The office's own contact details, which the school enters to be shown. Never the principal's.
            "email": tenant.school_email,
            "phone": tenant.school_phone,
            "name": tenant.name,
            "subdomain": tenant.subdomain_url,
            "logo_url": tenant.logo_url or None,
            "brand_color": tenant.brand_color or "#0d9488",
            "status": tenant.status,
        })
    except Exception:
        return Response({"error": "School not found"}, status=404)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def my_school_info_view(request):
    """Authenticated endpoint — returns the current user's school details for receipts and documents."""
    school_id = getattr(request.user, "school_id", None)
    if not school_id:
        return Response({"error": "No school associated with this account"}, status=404)
    try:
        school = School.objects.get(id=school_id)
        # Address/contact fields live on SchoolTenant, not School. Prefer the
        # explicit FK (school.tenant_record) added in migration
        # 0019_schooltenant_school; fall back to the legacy subdomain match
        # only for tenants provisioned before that migration and never
        # backfilled (see backfill_schooltenant_school_links command).
        tenant = getattr(school, "tenant_record", None)
        if tenant is None and school.subdomain:
            try:
                from apps.tenancy.models import SchoolTenant
                tenant = SchoolTenant.objects.filter(subdomain_url__iexact=school.subdomain).first()
            except Exception:
                pass
        address_parts = []
        campus_address = getattr(tenant, "campus_address", None) or ""
        city = getattr(tenant, "city", None) or ""
        pin_code = getattr(tenant, "pin_code", None) or ""
        if campus_address:
            address_parts.append(campus_address.strip())
        if city:
            address_parts.append(city)
        if pin_code:
            address_parts.append(pin_code)
        return Response({
            "name": school.name,
            "address": ", ".join(address_parts),
            "email": getattr(tenant, "principal_email", None) or "",
            "phone": getattr(tenant, "principal_phone", None) or "",
            "logo_url": getattr(tenant, "logo_url", None) or "",
        })
    except School.DoesNotExist:
        return Response({"error": "School not found"}, status=404)


@api_view(["GET"])
@permission_classes([AllowAny])
def whoami_view(request):
    """Public diagnostic — reflects how TenantMainMiddleware resolved *this*
    request (driven purely by the Host header it received). No auth needed,
    since the point is to check routing before a session exists - e.g.
    confirming a given subdomain reaches the right tenant end-to-end through
    Nginx and the frontend's server-side proxying."""
    tenant = getattr(request, "tenant", None)
    return Response({
        "host": request.get_host(),
        "resolved_tenant": tenant.name if tenant else None,
        "schema_name": getattr(request, "schema_name", None),
    })
