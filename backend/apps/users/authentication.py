from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication


def login_allowed(user) -> bool:
    """The same switches the login page checks (Login Permission, Due Fees Login Permission)."""
    if user is None or not user.is_active:
        return False
    return user.is_superuser or (
        getattr(user, "access_status", True) and not getattr(user, "due_fees_login_blocked", False)
    )


ACCOUNT_PATHS = "/api/v1/auth/"  # signing in and out, the own account and the password itself


class SchoolJWTAuthentication(JWTAuthentication):
    """JWT sign-in that also stops people whose login was blocked after they signed in, and lets somebody with a
    first or reset password do nothing but choose their own."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result and result[0].must_change_password and not request.path.startswith(ACCOUNT_PATHS):
            raise PermissionDenied("Choose your own password first.", code="password_change_required")
        return result

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if not login_allowed(user):
            raise AuthenticationFailed("Login is blocked for this account.", code="login_blocked")
        return user
