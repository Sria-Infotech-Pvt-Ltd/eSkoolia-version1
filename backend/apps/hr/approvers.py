"""Who approves one person's leave, whom they can turn to, and approvers an admin picks for that person alone."""
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers

from .approval_chain import get_policy_for_staff, post_of, resolve_l1_approver, resolve_l2_approver
from .models import ApprovalChainPolicy, Staff

User = get_user_model()
HEAD_POSTS = ("Principal", "Vice Principal")
HR_POSTS = ("HR Executive", "HR Manager", "HR Admin", "HR")


def people_in_post(school_id, posts):
    """Active logins whose role or designation is one of these."""
    wanted = Q()
    for name in posts:
        wanted |= Q(user_roles__role__name__iexact=name) | Q(staff_profile__designation__name__iexact=name) | Q(staff_profile__role__name__iexact=name)
    return User.objects.filter(wanted, school_id=school_id, is_active=True).distinct().order_by("id")


def school_admins(school_id):
    return User.objects.filter(school_id=school_id, is_active=True, is_school_admin=True).order_by("id")


def contact(person, post=""):
    staff = Staff.objects.filter(user=person, school_id=person.school_id).select_related("designation").first()
    return {
        "id": person.pk,
        "name": person.get_full_name() or person.username,
        "post": post or post_of(person),
        "phone": (staff.phone if staff else "") or person.phone,
        "email": (staff.email if staff else "") or person.email,
    }


def staff_logins(school_id):
    """Everyone who could approve: active logins with a staff record, and the school's admins."""
    return User.objects.filter(
        Q(staff_profile__status=Staff.STATUS_ACTIVE) | Q(is_school_admin=True), school_id=school_id, is_active=True,
    ).distinct().order_by("first_name", "last_name", "username")


class OwnApproversSerializer(serializers.ModelSerializer):
    """`staff` in the context is the person the approvers are for."""

    l1_approver = serializers.PrimaryKeyRelatedField(queryset=User.objects.all())
    l2_approver = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), required=False, allow_null=True)
    l2_trigger_days = serializers.IntegerField(min_value=1, max_value=365, required=False)

    class Meta:
        model = ApprovalChainPolicy
        fields = ["l1_approver", "l2_approver", "l2_trigger_days", "response_window_days", "valid_until"]

    def _approver(self, person):
        staff = self.context["staff"]
        if person is None:
            return None
        if person.pk == staff.user_id:
            raise serializers.ValidationError("Nobody can approve their own leave.")
        if not staff_logins(staff.school_id).filter(pk=person.pk).exists():
            raise serializers.ValidationError("Pick someone who works at your school and can sign in.")
        return person

    validate_l1_approver = validate_l2_approver = _approver

    def validate_valid_until(self, value):
        if value and value < timezone.localdate():
            raise serializers.ValidationError("Pick today or a later day.")
        return value

    def validate(self, attrs):
        if attrs.get("l2_approver") and attrs["l2_approver"] == attrs["l1_approver"]:
            raise serializers.ValidationError({"l2_approver": "Pick a different person for each level."})
        attrs["l2_trigger_days"] = attrs.get("l2_trigger_days") or 1 if attrs.get("l2_approver") else 0
        attrs.setdefault("l2_approver", None)
        attrs.setdefault("valid_until", None)
        return attrs

    def save(self, **kwargs):
        staff = self.context["staff"]
        return ApprovalChainPolicy.objects.update_or_create(
            staff=staff, defaults={**self.validated_data, "school": staff.school, "is_active": True})[0]


def approval_of(staff):
    """The person's approval steps with names and numbers, and the school's own contacts."""
    policy = get_policy_for_staff(staff)
    steps = [(1, *resolve_l1_approver(staff, policy), "Every leave")]
    if policy and policy.l2_trigger_days and (policy.l2_approver_role_id or policy.l2_approver_id):
        days = policy.l2_trigger_days
        steps.append((2, *resolve_l2_approver(staff, policy), "Every full day or longer" if days == 1 else f"{days} days or longer"))
    levels = [
        {"level": level, "when": when, **(contact(person, role) if person else {"id": None, "name": "School admin", "post": role, "phone": "", "email": ""})}
        for level, person, role, when in steps
    ]
    contacts, seen = [], {staff.user_id}
    for people, post in ((people_in_post(staff.school_id, HEAD_POSTS), ""), (people_in_post(staff.school_id, HR_POSTS), ""), (school_admins(staff.school_id), "School admin")):
        for person in people[:2]:
            if person.pk not in seen:
                seen.add(person.pk)
                contacts.append(contact(person, post))
    own = ApprovalChainPolicy.objects.filter(staff=staff).first()
    return {
        "source": "own" if policy and policy.staff_id else "teachers" if policy and policy.for_teachers else "general",
        "levels": levels,
        "contacts": contacts,
        "own": own and {
            "l1_approver": own.l1_approver_id, "l2_approver": own.l2_approver_id, "l2_trigger_days": own.l2_trigger_days,
            "valid_until": own.valid_until and own.valid_until.isoformat(), "in_use": bool(policy and policy.pk == own.pk),
        },
    }
