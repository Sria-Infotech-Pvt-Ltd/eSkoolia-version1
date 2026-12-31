from rest_framework.routers import DefaultRouter
from django.urls import path

from . import connect, plan_views
from .views import SchoolViewSet, school_info_view, my_school_info_view, whoami_view

router = DefaultRouter()
router.register("schools", SchoolViewSet, basename="school")

urlpatterns = router.urls + [
    # Public endpoint: returns school name/logo for the login page (no auth required)
    path("school-info/", school_info_view, name="school-info"),
    # Authenticated endpoint: returns full school details for receipts / documents
    path("my-school-info/", my_school_info_view, name="my-school-info"),
    # Settings > Plan & Billing and Connect with eSkoolia: the school's own admin account only
    path("my-plan/", plan_views.MyPlanView.as_view(), name="my-plan"),
    path("my-plan/notice/", plan_views.MyPlanNoticeView.as_view(), name="my-plan-notice"),
    path("my-plan/invoices/<uuid:pk>/pdf/", plan_views.MyInvoicePdfView.as_view(), name="my-invoice-pdf"),
    path("my-plan/receipts/<uuid:pk>/pdf/", plan_views.MyReceiptPdfView.as_view(), name="my-receipt-pdf"),
    path("connect/", connect.ThreadList.as_view(), name="connect"),
    path("connect/unread/", connect.UnreadCount.as_view(), name="connect-unread"),
    path("connect/<int:pk>/", connect.ThreadDetail.as_view(), name="connect-thread"),
    path("connect/<int:pk>/read/", connect.ThreadRead.as_view(), name="connect-read"),
    # Public diagnostic: reflects Host-header-based tenant resolution for this request
    path("whoami/", whoami_view, name="tenancy-whoami"),
]

