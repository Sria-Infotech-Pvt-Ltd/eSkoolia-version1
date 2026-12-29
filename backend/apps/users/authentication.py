from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication


def login_allowed(user) -> bool:
    """The same switches the login page checks (Login Permission, Due Fees Login Permission)."""
    if user is None or not user.is_active:
        return False
    return user.is_superuser or (
        getattr(user, "access_status", True) and not getattr(user, "due_fees_login_blocked", False)
    )


class SchoolJWTAuthentication(JWTAuthentication):
    """JWT sign-in that also stops people whose login was blocked after they signed in."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        if not login_allowed(user):
            raise AuthenticationFailed("Login is blocked for this account.", code="login_blocked")
        return user
