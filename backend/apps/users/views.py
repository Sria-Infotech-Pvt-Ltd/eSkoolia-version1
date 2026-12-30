from django.db.models import Q
from rest_framework import permissions, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from apps.core.client_ip import client_ip
from apps.users.authentication import SchoolJWTAuthentication as JWTAuthentication, login_allowed
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.mail import send_mail
from django.conf import settings
import hashlib
import logging
import secrets
from .handoff import use_code
from .models import UserLoginLog
from .passwords import check_new_password
from .serializers import LoginTokenObtainPairSerializer, SessionRefreshSerializer, UserSerializer


class HealthView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        return Response({"status": "ok", "service": "backend"})


class LoginView(TokenObtainPairView):
    serializer_class = LoginTokenObtainPairSerializer

    def post(self, request, *args, **kwargs):
        ip_address = client_ip(request) or None
        user_agent = request.META.get("HTTP_USER_AGENT", "")[:1000]
        login_value = (request.data.get("username") or "").strip()
        # Wrong passwords for one login from one place, for one login from anywhere, and from one place for any
        # login (a school shares one address, so that last limit is wide).
        limits = [
            (f"login-miss:{hashlib.sha256(who.encode()).hexdigest()}", most)
            for who, most in ((f"{login_value.lower()}|{ip_address}", 10), (f"{login_value.lower()}|", 40), (f"|{ip_address}", 300))
        ]
        if any(cache.get(key, 0) >= most for key, most in limits):
            return Response({"detail": "Too many attempts. Please try again in 15 minutes."}, status=status.HTTP_429_TOO_MANY_REQUESTS)

        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            response = Response(serializer.validated_data, status=status.HTTP_200_OK)
            try:
                user = getattr(serializer, "authenticated_user", None)
                UserLoginLog.objects.create(
                    user=user,
                    school_id=getattr(user, "school_id", None) if user else None,
                    attempted_username=login_value,
                    status="SUCCESS",
                    portal_type=user.resolve_portal_type() if user else "",
                    ip_address=ip_address,
                    user_agent=user_agent
                )
            except Exception:
                logging.getLogger(__name__).exception("Failed to log successful login")
            return response
        except Exception as e:
            for key, _most in limits:
                cache.add(key, 0, timeout=900)
                try:
                    cache.incr(key)
                except ValueError:
                    pass
            try:
                UserLoginLog.objects.create(
                    user=None,
                    school_id=None,
                    attempted_username=login_value,
                    status="FAILED",
                    portal_type="",
                    ip_address=ip_address,
                    user_agent=user_agent
                )
            except Exception:
                logging.getLogger(__name__).exception("Failed to log failed login")
            raise e


class HandoffView(APIView):
    """Swaps the platform console's one-minute code for a session in the school."""
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        content = use_code(str(request.data.get("code") or ""))
        user = content and get_user_model().objects.filter(pk=content["user"]).first()
        if not user or not login_allowed(user):
            return Response({"detail": "This link has expired. Please open the school again from the platform console."}, status=status.HTTP_400_BAD_REQUEST)
        refresh = RefreshToken.for_user(user)
        refresh["impersonated_by"] = content["by"]
        return Response({"access": str(refresh.access_token), "refresh": str(refresh)})


class RefreshView(TokenRefreshView):
    serializer_class = SessionRefreshSerializer


class LogoutView(APIView):
    # No authentication required — the refresh token in the POST body is its own
    # credential. Requiring IsAuthenticated blocks logout when the access token
    # has expired but the refresh is still valid, leaving the refresh token alive
    # after the user "logged out" (security bug).
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        refresh_token = request.data.get("refresh")
        if not refresh_token:
            return Response({"detail": "Refresh token is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            token = RefreshToken(refresh_token)
            token.blacklist()
        except Exception:
            return Response({"detail": "Invalid refresh token."}, status=status.HTTP_400_BAD_REQUEST)

        return Response({"detail": "Logout successful."}, status=status.HTTP_200_OK)


class MeView(APIView):
    # Use standard JWTAuthentication (not TenantAware) — this endpoint runs
    # in the public-schema path where no tenant context is set.
    authentication_classes = [JWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user = request.user
        role_rows = user.user_roles.select_related("role").filter(role__is_active=True)
        role_names = [row.role.name for row in role_rows if row.role]
        role_ids = [row.role_id for row in role_rows if row.role_id]

        portal_type = user.resolve_portal_type()

        school = user.school
        school_name = school.name if school else None
        # Super admins have no school — grant them LLM access for preview
        llm_enabled = school.llm_enabled if school else True

        # School branding — only fields that exist on the School model
        school_branding = {
            "name": school_name,
            "brand_color": None,
            "logo_url": None,
        }
        # If SchoolTenant exists for this school, pull richer branding and
        # the tenant's ABAC feature list (plan-based module gating).
        enabled_features = None
        if school:
            try:
                from apps.tenancy.models import SchoolTenant
                tenant = SchoolTenant.objects.filter(
                    subdomain_url__iexact=school.subdomain
                ).first() if school.subdomain else None
                if tenant:
                    school_branding["brand_color"] = getattr(tenant, "brand_color", None)
                    school_branding["logo_url"] = getattr(tenant, "logo_url", None)
                    from apps.tenancy.feature_flags import get_tenant_features
                    features = get_tenant_features(tenant_id=tenant.tenant_id)
                    enabled_features = [fid for fid, info in features.items() if info.get("enabled")]
            except Exception:
                pass  # SchoolTenant/feature lookup not available — fall back below
        if enabled_features is None:
            # No SchoolTenant/plan record resolvable — fail open (matches
            # is_feature_enabled()'s own "monolithic mode: all features
            # available" behavior in apps/tenancy/feature_flags.py) rather
            # than silently hiding every module for un-provisioned schools.
            from apps.tenancy.feature_flags import DEFAULT_FEATURES
            enabled_features = list(DEFAULT_FEATURES["enterprise"].keys())

        class_section = None
        try:
            student = user.student_profile
            if student.current_class and student.current_section:
                class_section = f"{student.current_class.name}{student.current_section.name}"
        except Exception:
            pass

        return Response(
            {
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "first_name": user.first_name,
                "last_name": user.last_name,
                "school_id": user.school_id,
                "school_name": school_name,
                "portal_type": portal_type,
                "school_branding": school_branding,
                "is_superuser": bool(user.is_superuser),
                "is_school_admin": bool(getattr(user, "is_school_admin", False)),
                "role_ids": role_ids,
                "role_names": role_names,
                "permission_codes": sorted(user.get_permission_codes()),
                "must_change_password": bool(getattr(user, "must_change_password", False)),
                "llm_enabled": llm_enabled,
                "class_section": class_section,
                "enabled_features": enabled_features,
            },
            status=status.HTTP_200_OK,
        )


class ChangePasswordView(APIView):
    # Use standard JWTAuthentication (not TenantAware) — this endpoint runs
    # in the public-schema path where no tenant context is set.
    authentication_classes = [JWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        user = request.user
        old_password = str(request.data.get("old_password") or "")
        new_password = str(request.data.get("new_password") or "")

        if not old_password:
            return Response({"detail": "old_password is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not new_password.strip():
            return Response({"detail": "new_password is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not user.check_password(old_password):
            return Response({"detail": "Current password is incorrect."}, status=status.HTTP_400_BAD_REQUEST)
        if old_password == new_password:
            return Response({"detail": "New password must be different from the current password."}, status=status.HTTP_400_BAD_REQUEST)

        check_new_password(new_password, user)

        user.set_password(new_password)
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        # Every other session ends with the old password; this one goes on with these.
        refresh = LoginTokenObtainPairSerializer.get_token(user)
        return Response(
            {"ok": True, "message": "Password changed successfully.", "refresh": str(refresh), "access": str(refresh.access_token)},
            status=status.HTTP_200_OK,
        )


class MyAccountView(APIView):
    """The signed-in person's own login: who it belongs to, how it is reached and when it was used."""

    authentication_classes = [JWTAuthentication]
    permission_classes = [permissions.IsAuthenticated]

    def _kept_by(self, user):
        """Whose record holds this person's email and phone. "" when only the login has them."""
        for relation, record in (("staff_profile", "staff"), ("guardian_profile", "parent"), ("student_profile", "student")):
            if hasattr(user, relation):
                return record
        return ""

    def get(self, request):
        user = request.user
        mine = Q(user=user) | Q(user__isnull=True, status="FAILED", attempted_username__iexact=user.username)
        if user.email:
            mine |= Q(user__isnull=True, status="FAILED", attempted_username__iexact=user.email)
        return Response({
            "username": user.username,
            "name": user.get_full_name() or user.username,
            "email": user.email,
            "phone": user.phone,
            "school": user.school.name if user.school else "",
            "roles": list(user.user_roles.filter(role__is_active=True).values_list("role__name", flat=True)) or (["School admin"] if user.is_school_admin else []),
            "kept_by": self._kept_by(user),
            "sign_ins": list(UserLoginLog.objects.filter(mine).values("status", "created_at", "ip_address", "user_agent")[:10]),
        })

    def patch(self, request):
        user = request.user
        if self._kept_by(user):
            raise ValidationError({"detail": "Your email and phone are kept in your school record. Ask the school office to change them."})
        if not user.check_password(request.data.get("current_password") or ""):
            raise ValidationError({"detail": "Current password is incorrect."})
        changes = {name: (request.data.get(name) or "").strip() for name in ("email", "phone") if name in request.data}
        serializer = UserSerializer(user, data=changes, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return self.get(request)


User = get_user_model()
_OTP_TTL = 600  # 10 minutes
_OTP_KEY = "pwd_reset_otp_{email}"
_OTP_MAX_MISSES = 5
_RESET_SENT = "If an account uses this email address, a reset code has been sent to it."


def _hit(kind, value, limit, seconds):
    """Count one event. True when the limit has been passed."""
    key = f"{kind}:{hashlib.sha256(str(value).lower().encode()).hexdigest()}"
    cache.add(key, 0, timeout=seconds)
    try:
        return cache.incr(key) > limit
    except ValueError:  # expired between the two calls
        cache.set(key, 1, timeout=seconds)
        return False


def _code_is_valid(email, code):
    """Compare the reset code; after 5 misses the code is cancelled."""
    key = _OTP_KEY.format(email=email)
    stored = cache.get(key)
    if not stored:
        return False
    if secrets.compare_digest(str(stored).encode(), str(code).encode()):
        return True
    if _hit("otp-miss", f"{email}|{stored}", _OTP_MAX_MISSES - 1, _OTP_TTL):
        cache.delete(key)
    return False


class ForgotPasswordView(APIView):
    """
    POST /api/v1/auth/forgot-password/
    Body: { "email": "user@example.com" }
    Generates a 6-digit OTP, stores it in cache for 10 min, and emails it.
    """
    authentication_classes = []
    permission_classes = []

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        if not email:
            return Response({"detail": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)

        if _hit("otp-request", email, 5, 3600):
            return Response({"detail": "Too many requests. Please try again in an hour."}, status=status.HTTP_429_TOO_MANY_REQUESTS)

        user = User.objects.filter(email__iexact=email, is_active=True).first()
        if not user:
            return Response({"ok": True, "message": _RESET_SENT}, status=status.HTTP_200_OK)

        otp = str(secrets.randbelow(900000) + 100000)
        cache.set(_OTP_KEY.format(email=email), otp, timeout=_OTP_TTL)

        from apps.communication.school_mail import smtp_for

        subject = "eSkoolia – Your Password Reset Code"
        message = (
            f"Hello {user.get_full_name() or user.username},\n\n"
            f"Your 6-digit password reset code is:\n\n"
            f"    {otp}\n\n"
            f"Enter this code on the reset page. It expires in 10 minutes.\n\n"
            f"If you did not request this, please ignore this email.\n\n"
            f"– The eSkoolia Team"
        )
        try:
            connection, sender, _ = smtp_for(user.school)  # the school's own mailbox when it has one
            send_mail(subject, message, sender, [user.email], fail_silently=False, connection=connection)
        except Exception:
            # Same reply as for an unknown address; the cause is in the server log.
            logging.getLogger(__name__).exception("Password reset email failed for user %s", user.pk)

        return Response({"ok": True, "message": _RESET_SENT}, status=status.HTTP_200_OK)


class VerifyResetCodeView(APIView):
    """
    POST /api/v1/auth/verify-reset-code/
    Body: { "email": "...", "code": "123456" }
    Validates the OTP without consuming it.
    """
    authentication_classes = []
    permission_classes = []

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        code = (request.data.get("code") or "").strip()

        if not email or not code:
            return Response({"detail": "email and code are required."}, status=status.HTTP_400_BAD_REQUEST)

        if not _code_is_valid(email, code):
            return Response(
                {"detail": "Invalid or expired code. Please request a new one."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response({"ok": True, "message": "Code verified."}, status=status.HTTP_200_OK)


class ResetPasswordView(APIView):
    """
    POST /api/v1/auth/reset-password/
    Body: { "email": "...", "code": "123456", "new_password": "..." }
    Validates OTP, resets password, then deletes OTP from cache.
    """
    authentication_classes = []
    permission_classes = []

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        code = (request.data.get("code") or "").strip()
        new_password = str(request.data.get("new_password") or "")

        if not email or not code or not new_password:
            return Response(
                {"detail": "email, code, and new_password are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not _code_is_valid(email, code):
            return Response(
                {"detail": "Invalid or expired code. Please request a new one."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = User.objects.filter(email__iexact=email, is_active=True).first()
        if not user:
            return Response({"detail": "Invalid request."}, status=status.HTTP_400_BAD_REQUEST)

        if user.check_password(new_password):
            return Response(
                {"detail": "New password must be different from your current password."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        check_new_password(new_password, user)

        user.set_password(new_password)
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        cache.delete(_OTP_KEY.format(email=email))

        return Response({"ok": True, "message": "Password reset successfully."}, status=status.HTTP_200_OK)
