"""Messages between teachers and parents, as conversations. Both portals use these views.

Who may write to whom: a teacher to the parents of the classes they teach, a parent to the teachers of their
own children, and anyone may answer a person who wrote to them first.
"""
from collections import defaultdict

from django.db.models import Case, Count, F, Max, Q, When
from django.http import Http404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from . import events
from .models import CommunicationNotification, InAppMessage
from .realtime import push_new_message, push_portal_event

PAGE = 40
LONGEST = 2000


def person_name(user):
    return user.get_full_name().strip() or user.username


def student_card(student):
    return {
        "id": student.pk, "name": f"{student.first_name} {student.last_name}".strip(),
        "class_name": " ".join(part.name for part in (student.current_class, student.current_section) if part),
    }


# ── The people on each side ──────────────────────────────────────────────────

def students_taught(user):
    """Every student of the classes this teacher has, also when a subject is given to a whole class."""
    from apps.students.models import Student
    from apps.teacher_portal.utils import get_student_view_scope

    where = Q(pk__in=[])
    for class_id, section_id in get_student_view_scope(user):
        where |= Q(current_class_id=class_id) & (Q(current_section_id=section_id) if section_id else Q())
    return Student.objects.filter(where, school_id=user.school_id, is_active=True, is_deleted=False).select_related(
        "current_class", "current_section", "guardian__user").order_by("first_name", "last_name", "pk")


def own_children(user):
    from apps.students.leaving import visible_to_parent
    from apps.students.models import Student

    return Student.objects.filter(visible_to_parent(), guardian=user.guardian_profile).select_related("current_class", "current_section", "school")


def teachers_of(student):
    """[(teacher, role)]: the class teacher first, then who teaches the subjects."""
    from apps.academics.class_teachers import class_teachers_of
    from apps.academics.models import ClassSubjectAssignment

    if not student.current_class_id:
        return []
    found = {teacher.pk: (teacher, "Class Teacher") for teacher in class_teachers_of(student)}
    for row in ClassSubjectAssignment.objects.select_related("teacher", "subject").filter(
        Q(section_id__isnull=True) | Q(section_id=student.current_section_id), school_class_id=student.current_class_id,
        school_id=student.school_id, active_status=True, teacher__is_active=True,
    ):
        found.setdefault(row.teacher_id, (row.teacher, row.subject.name if row.subject else "Subject Teacher"))
    return list(found.values())


class TeacherSide:
    def people(self, user):
        """One line per student. `user_id` is empty when the parent has no login yet."""
        return [{
            "user_id": s.guardian.user_id if s.guardian_id and s.guardian.user_id and s.guardian.user.is_active else None,
            "name": s.guardian.full_name if s.guardian_id else "", "role": (s.guardian.relation if s.guardian_id else "").capitalize() or "Parent",
            "phone": s.guardian.phone if s.guardian_id else "", "student": student_card(s),
        } for s in students_taught(user)]

    def students(self, user):
        return {s.pk: s for s in students_taught(user)}


class ParentSide:
    def people(self, user):
        return [{"user_id": teacher.pk, "name": person_name(teacher), "role": role, "phone": "", "student": student_card(child)}
                for child in own_children(user) for teacher, role in teachers_of(child)]

    def students(self, user):
        return {s.pk: s for s in own_children(user)}


def _between(user, other):
    return InAppMessage.objects.filter(Q(sender=user, recipient=other) | Q(sender=other, recipient=user))


def _message(message, user, names):
    about = (message.metadata or {}).get("student_id")
    return {
        "id": message.pk, "from_me": message.sender_id == user.pk, "subject": message.subject, "body": message.body, "created_at": message.created_at,
        "is_read": message.is_read, "read_at": message.read_at, "about": names.get(about, ""),
    }


class _Side(APIView):
    side = None  # TeacherSide() or ParentSide(), set by the portal

    def lines(self, request):
        """{user id: that person's lines in the list of people}"""
        found = defaultdict(list)
        for line in self.side.people(request.user):
            if line["user_id"]:
                found[line["user_id"]].append(line)
        return found

    def person(self, user, other, lines):
        """How a person is shown. `can_write` is false when nobody would read the answer."""
        mine = lines.get(other.pk, [])
        return {
            "id": other.pk, "name": (mine[0]["name"] if mine else "") or person_name(other), "role": mine[0]["role"] if mine else "",
            "phone": mine[0]["phone"] if mine else "", "students": [line["student"] for line in mine],
            "can_write": other.is_active and (bool(mine) or InAppMessage.objects.filter(sender=other, recipient=user).exists()),
        }

    def other(self, user_id):
        """The person at the other end: known to this user, or already in a conversation with them. In the same school only."""
        from django.contrib.auth import get_user_model

        other = get_user_model().objects.filter(pk=user_id, school_id=self.request.user.school_id).exclude(pk=self.request.user.pk).first()
        lines = self.lines(self.request)
        if other is None or (user_id not in lines and not _between(self.request.user, other).exists()):
            raise Http404
        return other, lines


class ConversationList(_Side):
    """GET: one line per person, the newest conversation first."""

    def get(self, request):
        from django.contrib.auth import get_user_model

        user = request.user
        rows = list(InAppMessage.objects.filter(Q(sender=user) | Q(recipient=user)).annotate(
            other=Case(When(sender=user, then=F("recipient_id")), default=F("sender_id")),
        ).order_by().values("other").annotate(
            last=Max("id"), unread=Count("id", filter=Q(recipient=user, is_read=False)), heard=Count("id", filter=Q(recipient=user)),
        ).order_by("-last")[:300])
        people = get_user_model().objects.filter(school_id=user.school_id).in_bulk([row["other"] for row in rows])
        last, lines = InAppMessage.objects.in_bulk([row["last"] for row in rows]), self.lines(request)
        found = []
        for row in rows:
            other = people.get(row["other"])
            if other is None:
                continue
            mine = lines.get(other.pk, [])
            message = last[row["last"]]
            found.append({
                "id": other.pk, "name": (mine[0]["name"] if mine else "") or person_name(other), "role": mine[0]["role"] if mine else "",
                "students": [line["student"] for line in mine], "unread": row["unread"],
                "last": {"body": message.body, "from_me": message.sender_id == user.pk, "created_at": message.created_at, "is_read": message.is_read},
            })
        return Response({"results": found, "unread": sum(row["unread"] for row in found)})


class PeopleList(_Side):
    """GET: everyone this person may write to first."""

    def get(self, request):
        return Response({"results": self.side.people(request.user)})


class Conversation(_Side):
    """GET ?before=ID: the messages with one person, oldest first, in pages from the newest back. POST: write to them."""

    def get(self, request, user_id):
        other, lines = self.other(user_id)
        rows = _between(request.user, other).order_by("-id")
        if (before := request.query_params.get("before") or "").isdigit():
            rows = rows.filter(pk__lt=int(before))
        page = list(rows[:PAGE + 1])
        names = self.names(request, page)
        return Response({
            "person": self.person(request.user, other, lines), "has_more": len(page) > PAGE,
            "messages": [_message(m, request.user, names) for m in reversed(page[:PAGE])],
        })

    def names(self, request, messages):
        """First names of the students the messages are about, from this user's own students only."""
        about = {(m.metadata or {}).get("student_id") for m in messages} - {None}
        return {pk: f"{s.first_name} {s.last_name}".strip() for pk, s in self.side.students(request.user).items() if pk in about} if about else {}

    def post(self, request, user_id):
        other, lines = self.other(user_id)
        if not self.person(request.user, other, lines)["can_write"]:
            raise ValidationError({"body": "This person can no longer receive messages."})
        body = str(request.data.get("body") or "").strip()
        if not body:
            raise ValidationError({"body": "Write a message first."})
        if len(body) > LONGEST:
            raise ValidationError({"body": f"Keep the message under {LONGEST} letters."})
        about = request.data.get("student_id")
        if about and not any(line["student"]["id"] == about for line in lines.get(other.pk, [])):
            raise ValidationError({"student_id": "Student not found."})
        message = InAppMessage.objects.create(
            school_id=request.user.school_id, sender=request.user, recipient=other, body=body, subject=str(request.data.get("subject") or "").strip()[:255],
            metadata={"student_id": about} if about else {}, delivered_at=timezone.now())
        push_new_message(message)
        events.message_received(message)
        return Response(_message(message, request.user, self.names(request, [message])), status=status.HTTP_201_CREATED)


class ConversationRead(_Side):
    """POST: everything this person wrote has been read. Their screen shows it at once, and the bell goes quiet."""

    def post(self, request, user_id):
        now = timezone.now()
        read = InAppMessage.objects.filter(sender_id=user_id, recipient=request.user, is_read=False).update(is_read=True, read_at=now, updated_at=now)
        if read:
            CommunicationNotification.objects.filter(
                recipient=request.user, created_by_id=user_id, is_read=False, title__startswith=events.NEW_MESSAGE,
            ).update(is_read=True, read_at=now, updated_at=now)
            push_portal_event(user_id, {"kind": "message_read", "reader_id": request.user.pk, "read_at": now.isoformat()})
        return Response({"read": read})
