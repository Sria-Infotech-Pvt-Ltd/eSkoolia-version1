from django.db import connection
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import SAFE_METHODS, BasePermission

from apps.tenancy.context import get_current_tenant


# A ".view" code only ever allows reading. When the same page is asked to change
# something, the matching ".add" / ".edit" / ".delete" code is needed instead.
CORE_SETUP = "academics.core_setup"  # may be granted whole (".write") or as add / edit / delete

# These POSTs only look something up or draw a preview; they save nothing.
READ_ONLY_POST_ENDINGS = (
    "search", "/preview", "/filled-form", "/ai-recommendation", "/competitions/ai/review",
    "/admit-card-fee-check",
)


class ExactCode(str):
    """A code that is checked as written, for actions that have their own stricter check."""


def write_code_for(method: str, path: str, code: str, *, is_detail: bool = False) -> str:
    """The code needed to run `method` on a page guarded by `code`."""
    method = (method or "GET").upper()
    if method in SAFE_METHODS or isinstance(code, ExactCode) or not code.endswith(".view"):
        return code
    path = (path or "").rstrip("/")
    if method == "POST" and path.endswith(READ_ONLY_POST_ENDINGS):
        return code
    last = path.rsplit("/", 1)[-1]
    if method == "DELETE" or "delete" in last:
        action = "delete"
    elif method in ("PUT", "PATCH") or is_detail or "update" in last:
        action = "edit"
    else:
        action = "add"
    return f"{code[:-len('.view')]}.{action}"


def user_may(request, code) -> bool:
    """True when the signed-in user holds what this request needs (any one of several codes)."""
    user = getattr(request, "user", None)
    if not user or not user.is_authenticated or not hasattr(user, "has_permission_code"):
        return False
    if user.is_superuser or getattr(user, "is_school_admin", False):
        return True
    kwargs = (getattr(request, "parser_context", None) or {}).get("kwargs") or {}
    codes = (code,) if isinstance(code, str) else (code or ())
    held = user.get_permission_codes()
    if "*" in held:
        return True
    for one in codes:
        if one == f"{CORE_SETUP}.write":
            one = f"{CORE_SETUP}.view"
        needed = write_code_for(request.method, request.path, one, is_detail=bool(kwargs))
        if needed in held:
            return True
        if needed != one and needed.startswith(f"{CORE_SETUP}.") and f"{CORE_SETUP}.write" in held:
            return True
    return False


class IsSuperAdmin(BasePermission):
    """
    Strict super-admin permission class for Sprint 1 Super Admin Console.

    Rules:
    - ONLY Django superusers can access super-admin APIs
    - Tenant users must be rejected with 403
    - Public-schema isolation for super-admins only
    - No fallback to permission codes
    """

    message = "Super Admin access required. Tenant users are not authorized."

    def has_permission(self, request, view):
        user = getattr(request, "user", None)

        if not user or not user.is_authenticated:
            return False

        if not user.is_superuser:
            return False

        # NOTE: We intentionally do NOT reject is_superuser users that also
        # carry a school FK.  In this codebase the seed/test `superuser`
        # account can end up bound to a school via provisioning flows; that
        # binding does not weaken security because the two checks below
        # (public schema + no tenant in the request) are the actual
        # isolation boundary for super-admin APIs.

        schema_name = getattr(connection, "schema_name", "public") or "public"
        if schema_name != "public":
            raise PermissionDenied("Super-admin APIs are only available in public schema context.")

        if getattr(request, "tenant", None) is not None or get_current_tenant() is not None:
            raise PermissionDenied("Tenant-scoped sessions cannot call super-admin APIs.")

        return True


class IsSchoolAdminOrSuperuser(BasePermission):
    """
    Restricts access to school admins and superusers.

    For whole-school aggregate views (e.g. Reports) that have no individually
    grantable permission code yet — until such codes exist, only admin-level
    users may call these endpoints. Ordinary school-user roles (teacher,
    parent, custom) are rejected even though they pass IsAuthenticated,
    matching the frontend's isAdminLike gate in lib/portal-modules.ts.
    """

    message = "School admin access required."

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            return False
        return bool(user.is_superuser or user.is_school_admin)


class HasPermissionCode(BasePermission):
    required_code = ""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        return user.has_permission_code(self.required_code)


class CanViewPermissions(HasPermissionCode):
    required_code = "access_control.permission.read"


class CanManageRoles(HasPermissionCode):
    required_code = "access_control.role.manage"


class CanManageUserRoles(HasPermissionCode):
    required_code = "access_control.user_role.manage"


class CodeByMethod(BasePermission):
    """
    Permission codes for views that only checked "is signed in".

    The view sets `read_code` and `write_code`: a code, or a tuple meaning "any one of".
      read_code = None  -> every signed-in user of the school may read
      write_code unset  -> nobody but a school admin / superuser may write
    """

    message = "You do not have permission to perform this action."

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            return False
        if request.method in SAFE_METHODS:
            codes = getattr(view, "read_code", None)
            if codes is None:
                return True
        else:
            codes = getattr(view, "write_code", None)
            if codes is None:
                return bool(user.is_superuser or user.is_school_admin)
        return user_may(request, codes)
