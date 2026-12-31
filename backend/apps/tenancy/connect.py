"""Connect with eSkoolia: messages between a school's admin accounts and the super user, and nobody else.

The admins of one school share its conversations. Teachers, parents and other office roles are refused, and a school can
only ever reach its own. The super user's side is mounted in apps/super_admin/urls.py.
"""
from django.db import transaction
from django.db.models import Count, OuterRef, Q, Subquery
from django.http import Http404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import IsSuperAdmin

from .billing import visible_to_school
from .models import SchoolTenant, SupportMessage, SupportThread
from .notices import ring_admins

LONGEST, PAGE = 4000, 200


class IsSchoolAdminAccount(BasePermission):
    """The school's own admin account. The super user has the other side of these pages."""

    message = "Only the school's admin account can open this."

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_school_admin and user.school_id and not user.is_superuser)


def _text(data, key, longest, missing):
    value = str(data.get(key) or "").strip()
    if not value:
        raise ValidationError({key: missing})
    if len(value) > longest:
        raise ValidationError({key: f"Keep it under {longest} letters."})
    return value


class _Side(APIView):
    platform = False
    permission_classes = [IsAuthenticated, IsSchoolAdminAccount]

    def threads(self):
        return SupportThread.objects.filter(school_id=self.request.user.school_id)

    def unread(self):
        return SupportMessage.objects.filter(thread__in=self.threads(), from_platform=not self.platform, read_at__isnull=True)

    def thread(self, pk):
        found = self.threads().select_related("school__tenant_record", "invoice").filter(pk=pk).first()
        if found is None:
            raise Http404
        return found

    def card(self, thread, **more):
        tenant = getattr(thread.school, "tenant_record", None)
        return {
            "id": thread.pk, "subject": thread.subject, "category": thread.category, "category_label": thread.get_category_display(), "status": thread.status,
            "created_at": thread.created_at, "last_at": thread.last_at,
            "invoice": {"id": str(thread.invoice_id), "number": thread.invoice.invoice_number} if thread.invoice_id else None,
            **({"school_name": thread.school.name, "tenant_id": tenant.tenant_id if tenant else ""} if self.platform else {}), **more,
        }

    def message(self, message):
        mine = message.from_platform == self.platform
        return {
            "id": message.pk, "from_me": mine, "name": "eSkoolia" if message.from_platform and not self.platform else message.sender_name,
            "body": message.body, "created_at": message.created_at, "is_read": bool(message.read_at), "read_at": message.read_at,
        }

    def write(self, thread, body):
        user = self.request.user
        message = SupportMessage.objects.create(thread=thread, from_platform=self.platform, sender=user, sender_name=(user.get_full_name().strip() or user.username)[:255], body=body)
        SupportThread.objects.filter(pk=thread.pk).update(last_at=message.created_at, status=SupportThread.OPEN)  # an answer opens a closed matter again
        if self.platform:
            tenant = SchoolTenant.objects.select_related("school").filter(school_id=thread.school_id).first()
            transaction.on_commit(lambda: ring_admins(tenant, f"eSkoolia: {thread.subject}", body[:200], f"/connect?thread={thread.pk}", event="platform_message"))
        return message


class ThreadList(_Side):
    """GET ?status=open|closed&search=: the conversations, newest first. POST {subject, category, body}: start one."""

    def get(self, request):
        rows = self.threads().select_related("school__tenant_record", "invoice")
        if (wanted := request.query_params.get("status")) in (SupportThread.OPEN, SupportThread.CLOSED):
            rows = rows.filter(status=wanted)
        if search := request.query_params.get("search", "").strip():
            rows = rows.filter(Q(subject__icontains=search) | Q(school__name__icontains=search) | Q(messages__body__icontains=search)).distinct()
        last = SupportMessage.objects.filter(thread=OuterRef("pk")).order_by("-pk")
        rows = rows.annotate(
            last_body=Subquery(last.values("body")[:1]), last_from=Subquery(last.values("from_platform")[:1]),
            new=Count("messages", filter=Q(messages__from_platform=not self.platform, messages__read_at__isnull=True), distinct=True),
        ).order_by("-last_at", "-pk")[:PAGE]
        return Response({
            "results": [self.card(t, unread=t.new, last={"body": (t.last_body or "")[:200], "from_me": t.last_from == self.platform}) for t in rows],
            "unread": self.unread().count(), "categories": [{"value": value, "label": label} for value, label in SupportThread.CATEGORIES],
        })

    def post(self, request):
        subject = _text(request.data, "subject", 160, "Write a subject first.")
        body = _text(request.data, "body", LONGEST, "Write a message first.")
        category = request.data.get("category") or "question"
        if category not in dict(SupportThread.CATEGORIES):
            raise ValidationError({"category": "Choose what it is about."})
        school_id, tenant = self.school(request)
        invoice = None
        if number := request.data.get("invoice_id"):
            try:
                invoice = visible_to_school(tenant).filter(pk=number).first() if tenant else None
            except (ValueError, TypeError) as exc:
                raise ValidationError({"invoice_id": "Invoice not found."}) from exc
            if invoice is None:
                raise ValidationError({"invoice_id": "Invoice not found."})
        with transaction.atomic():
            thread = SupportThread.objects.create(school_id=school_id, subject=subject, category=category, invoice=invoice, last_at=timezone.now())
            self.write(thread, body)
        return Response(self.card(self.thread(thread.pk)), status=status.HTTP_201_CREATED)

    def school(self, request):
        return request.user.school_id, SchoolTenant.objects.filter(school_id=request.user.school_id).first()


class ThreadDetail(_Side):
    """GET: the whole conversation. POST {body}: answer. PATCH {status}: close it or open it again."""

    def get(self, request, pk):
        thread = self.thread(pk)
        return Response({**self.card(thread), "messages": [self.message(m) for m in thread.messages.all()]})

    def post(self, request, pk):
        body = _text(request.data, "body", LONGEST, "Write a message first.")
        with transaction.atomic():
            message = self.write(self.thread(pk), body)
        return Response(self.message(message), status=status.HTTP_201_CREATED)

    def patch(self, request, pk):
        thread, wanted = self.thread(pk), request.data.get("status")
        if wanted not in (SupportThread.OPEN, SupportThread.CLOSED):
            raise ValidationError({"status": "Choose open or closed."})
        thread.status = wanted
        thread.save(update_fields=["status"])
        return Response(self.card(thread))


class ThreadRead(_Side):
    """POST: what the other side wrote has been seen."""

    def post(self, request, pk):
        thread = self.thread(pk)
        read = thread.messages.filter(from_platform=not self.platform, read_at__isnull=True).update(read_at=timezone.now())
        if read and not self.platform:
            from apps.communication.models import CommunicationNotification

            now = timezone.now()
            CommunicationNotification.objects.filter(recipient__school_id=thread.school_id, link_url=f"/connect?thread={thread.pk}", is_read=False).update(is_read=True, read_at=now, updated_at=now)
        return Response({"read": read})


class UnreadCount(_Side):
    def get(self, request):
        return Response({"unread": self.unread().count()})


class _Platform:
    platform = True
    permission_classes = [IsAuthenticated, IsSuperAdmin]

    def threads(self):
        rows = SupportThread.objects.all()
        tenant_id = self.request.query_params.get("tenant_id")
        return rows.filter(school__tenant_record__tenant_id=tenant_id) if tenant_id else rows


class PlatformThreadList(_Platform, ThreadList):
    def school(self, request):
        tenant = SchoolTenant.objects.filter(tenant_id=request.data.get("tenant_id") or "", school__isnull=False).first()
        if tenant is None:
            raise ValidationError({"tenant_id": "Choose a school."})
        return tenant.school_id, tenant


class PlatformThreadDetail(_Platform, ThreadDetail):
    pass


class PlatformThreadRead(_Platform, ThreadRead):
    pass


class PlatformUnreadCount(_Platform, UnreadCount):
    pass
