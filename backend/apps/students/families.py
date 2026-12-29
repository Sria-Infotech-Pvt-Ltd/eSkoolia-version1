"""One parent, one record, one login, however many children and classes.

The parent portal shows the children whose main guardian is the signed-in parent, so brothers and
sisters must share the same guardian record. A parent is recognised by mobile number and first name.
"""
import re

from django.contrib.auth import get_user_model
from django.db import transaction

from apps.users.passwords import random_password
from apps.access_control.default_roles import portal_role
from apps.access_control.models import UserRole
from apps.communication.school_mail import delivery_status, send_welcome
from apps.core.field_rules import normalize_mobile

from .models import Guardian, Student, StudentGuardian

TITLES = {"mr", "mrs", "ms", "miss", "dr", "sri", "smt", "shri"}


def _first_name(name):
    words = [w for w in re.split(r"[^\w]+", (name or "").lower()) if w and w not in TITLES]
    return words[0] if words else ""


def with_phone(school_id, phone):
    """Guardians of this school with this mobile number, those who can already sign in first."""
    phone = normalize_mobile(phone)
    if not phone or not school_id:
        return []
    found = Guardian.objects.filter(school_id=school_id, phone__endswith=phone[-4:]).order_by("id")
    return sorted((g for g in found if normalize_mobile(g.phone) == phone), key=lambda g: (g.user_id is None, g.pk))


def same_parent(school_id, phone, name):
    return next((g for g in with_phone(school_id, phone) if _first_name(g.full_name) == _first_name(name)), None)


def fill_gaps(guardian, details):
    """Keep what the school already knows about this parent; add only what was missing."""
    changed = [f for f in ("email", "occupation", "address") if details.get(f) and not getattr(guardian, f)]
    for field in changed:
        setattr(guardian, field, details[field])
    if changed:
        guardian.save(update_fields=changed)


@transaction.atomic
def merge(keep, extra):
    """Move every child of `extra` to `keep` and remove the double record."""
    if keep.pk == extra.pk or keep.school_id != extra.school_id or (keep.user_id and extra.user_id):
        raise ValueError("These two guardian records cannot be merged.")
    fill_gaps(keep, {f: getattr(extra, f) for f in ("email", "occupation", "address")})
    for link in StudentGuardian.objects.filter(guardian=extra):
        same = StudentGuardian.objects.filter(student_id=link.student_id, guardian=keep).first()
        if same is None:
            link.guardian = keep
            link.save(update_fields=["guardian"])
        elif link.is_primary and not same.is_primary:
            same.is_primary = True
            same.save(update_fields=["is_primary"])
    Student.objects.filter(guardian=extra).update(guardian=keep)
    if extra.user_id:
        user, extra.user = extra.user, None
        extra.save(update_fields=["user"])
        keep.user = user
        keep.save(update_fields=["user"])
    extra.delete()  # its remaining links were doubles of links that `keep` already has
    return keep


def doubles(school):
    """[(keep, [extras])] for parents entered more than once in this school."""
    groups = {}
    for guardian in Guardian.objects.filter(school=school).order_by("id"):
        phone = normalize_mobile(guardian.phone)
        if phone and _first_name(guardian.full_name):
            groups.setdefault((phone, _first_name(guardian.full_name)), []).append(guardian)
    rows = []
    for group in groups.values():
        if len(group) > 1:
            group.sort(key=lambda g: (g.user_id is None, g.pk))
            rows.append((group[0], group[1:]))
    return rows


def sync_login_email(guardian, old_email=""):
    """The login needs the parent's email to set a password. Follows the guardian record while the two agree."""
    user, email = guardian.user, (guardian.email or "").strip()
    if user is None or not email or (user.email or "").lower() == email.lower():
        return
    if user.email and user.email.lower() != (old_email or "").lower():
        return  # the parent chose another address
    if user.resolve_portal_type() != "parent" or get_user_model().objects.filter(email__iexact=email).exclude(pk=user.pk).exists():
        return  # a staff member who is also a parent keeps their staff address
    user.email = email
    user.save(update_fields=["email"])


def give_parent_login(student, notes):
    """Make sure the student's main guardian can sign in and sees this child. Sends nothing.

    Returns {"username", "password"} when a login was made now, else None. What staff should know goes into `notes`.
    """
    guardian = student.guardian
    if guardian is None:
        return None
    if guardian.user_id is None:
        known = same_parent(student.school_id, guardian.phone, guardian.full_name)
        if known and known.pk != guardian.pk:
            guardian = merge(known, guardian)
            student.refresh_from_db(fields=["guardian"])

    creds = None
    if guardian.user_id is None:
        phone = (guardian.phone or "").strip()
        if not phone:
            notes.append("The parent has no mobile number, so no parent login was made.")
            return None
        User = get_user_model()
        username = phone
        # The same phone may belong to a parent of another school: that login is never touched.
        user = User.objects.filter(username=phone, school=student.school).first()
        if user is None and User.objects.filter(username=phone).exists():
            username = f"{phone}-{student.school.subdomain or student.school.code}".lower()
            user = User.objects.filter(username=username, school=student.school).first()
        if user is not None and hasattr(user, "guardian_profile"):
            notes.append(f"This mobile number already belongs to the parent login of {user.guardian_profile.full_name}. "
                         "Choose that guardian for this student, so the parent sees all the children in one login.")
            return None
        if user is None:
            first, _, last = (guardian.full_name or "").strip().partition(" ")
            user = User(username=username, first_name=first, last_name=last.strip(), school=student.school, must_change_password=True)
            creds = {"username": username, "password": random_password()}  # shown to staff once
            user.set_password(creds["password"])
            user.save()
        guardian.user = user
        guardian.save(update_fields=["user"])

    UserRole.objects.get_or_create(user=guardian.user, role=portal_role(student.school, "parent"))
    sync_login_email(guardian)
    return creds


def share_problem(user):
    """Why the dashboard cannot be emailed to this parent, in words for staff. Empty when it can."""
    if not hasattr(user, "guardian_profile"):
        return "This is not a parent login."
    if not (user.is_active and user.access_status):
        return "This login is switched off. Switch it on first."
    if not user.email:
        if user.guardian_profile.email:
            return "The parent's email is already used by another login. Please give them the login details yourself."
        return "The parent has no email address. Add it to the guardian's details, or give them the login details yourself."
    if not delivery_status(user.school)["email"]["ready"]:
        return "Email is not set up yet. Set it up in Settings, Email & SMS."
    return ""


def share_parent_dashboard(user, *, created_by):
    """Email the parent how to open their dashboard, with all their children. Raises ValueError when it cannot be sent."""
    problem = share_problem(user)
    if problem:
        raise ValueError(problem)
    lines = []
    for child in Student.objects.filter(guardian=user.guardian_profile, status="active").select_related("current_class", "current_section"):
        where = " ".join(part.name for part in (child.current_class, child.current_section) if part)
        lines.append(f"- {child.first_name} {child.last_name}".rstrip() + (f", {where}" if where else ""))
    about = ("Your children in this login:\n" + "\n".join(lines) + "\n\n" if lines else "") + \
        "You can see attendance, homework, results, fees and notices here.\n\n"
    send_welcome(user.school, user, created_by=created_by, about=about, again=True)
