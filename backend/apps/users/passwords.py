"""Password rules and who may touch whose login, in one place for every screen."""
import secrets

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import PermissionDenied, ValidationError

# No 0/O, 1/l/I: these passwords are read out and typed in by hand.
_LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"
_DIGITS = "23456789"


def random_password(length=10):
    characters = [secrets.choice(_LETTERS), secrets.choice(_DIGITS)] + [secrets.choice(_LETTERS + _DIGITS) for _ in range(length - 2)]
    secrets.SystemRandom().shuffle(characters)
    return "".join(characters)


def check_new_password(password, user):
    """At least 8 characters, not a common one, not only digits, not the person's own name (AUTH_PASSWORD_VALIDATORS)."""
    try:
        validate_password(password, user)
    except DjangoValidationError as problem:
        raise ValidationError({"detail": " ".join(problem.messages)})


def set_temporary_password(user, password=None):
    """Give a password the person has to change at the next sign-in. Returns it, to be handed over once."""
    if password is None:
        password = random_password()
    else:
        check_new_password(password, user)
    user.set_password(password)
    user.must_change_password = True
    user.save(update_fields=["password", "must_change_password"])
    return password


def manageable_logins(actor, users):
    """The logins of `users` that `actor` may switch, reset or share: their own school's, and an admin's only as an admin."""
    if not actor.school_id:
        return users.none()
    users = users.filter(school_id=actor.school_id)
    if not actor.is_superuser:
        users = users.filter(is_superuser=False)
        if not actor.is_school_admin:
            users = users.filter(is_school_admin=False)
    return users


def check_may_manage(actor, user):
    if not actor.school_id or user.school_id != actor.school_id:
        raise PermissionDenied("This person does not belong to your school.")
    if (user.is_superuser and not actor.is_superuser) or (user.is_school_admin and not (actor.is_school_admin or actor.is_superuser)):
        raise PermissionDenied("Only a school admin can change an admin's login.")
