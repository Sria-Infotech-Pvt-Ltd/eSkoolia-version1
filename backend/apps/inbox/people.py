"""Who decides a request, and who hears about it."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone

from apps.academics.class_teachers import class_teachers_of
from apps.teacher_portal.utils import get_attendance_scope

from .kinds import KINDS
from .models import Request

LATE_AFTER = timedelta(days=2)  # a class teacher who has not answered by then: the office sees it too


def is_admin(user):
    return user.is_superuser or user.is_school_admin


def _in_office(user, kind):
    rule = KINDS[kind]
    return is_admin(user) or (user.has_permission_code(rule.office) and (not rule.private or user.has_permission_code(rule.private)))


def _teaches(user, row, scope=None):
    scope = get_attendance_scope(user) if scope is None else scope
    return (row.student.current_class_id, row.student.current_section_id) in scope


def handles(user, row, scope=None):
    """Of the people who deal with this request, whether or not it still waits."""
    return row.school_id == user.school_id and (_in_office(user, row.kind) or bool(not row.with_office and _teaches(user, row, scope)))


def may_decide(user, row, scope=None):
    own = row.raised_by_id == user.pk and not is_admin(user)  # nobody settles what they asked for themselves
    return row.status == Request.PENDING and not own and handles(user, row, scope)


def waiting_for(user):
    """(his own to decide, those a class teacher still has) of the requests this person may decide."""
    kinds = [kind for kind in KINDS if _in_office(user, kind)]
    scope = get_attendance_scope(user)
    if not kinds and not scope:
        return [], []
    reach = Q(kind__in=kinds)
    for class_id, section_id in scope:
        reach |= Q(with_office=False, student__current_class_id=class_id, student__current_section_id=section_id)
    rows = Request.objects.filter(reach, school_id=user.school_id, status=Request.PENDING).select_related(
        "student__current_class", "student__current_section", "staff", "raised_by", "passed_on_by").order_by("created_at")[:300]
    mine, others, late = [], [], timezone.now() - LATE_AFTER
    for row in rows:
        if may_decide(user, row, scope):
            own = row.with_office or row.created_at < late or _teaches(user, row, scope)
            (mine if own else others).append(row)
    return mine, others


def deciders(row):
    """Logins to tell about a new request."""
    if not row.with_office:
        return class_teachers_of(row.student)
    rule = KINDS[row.kind]
    users = get_user_model().objects.filter(school_id=row.school_id, is_active=True).exclude(pk=row.raised_by_id)

    def holds(code):
        return Q(user_roles__role__is_active=True, user_roles__role__role_permissions__permission__code=code)
    office = users.filter(holds(rule.office))
    if rule.private:
        office = office.filter(pk__in=users.filter(holds(rule.private)).values("pk"))
    return list({person.pk: person for person in [*office.distinct(), *users.filter(is_school_admin=True)]}.values())
