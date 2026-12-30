from django.urls import path
from rest_framework.routers import DefaultRouter

from .admission_form import EmailAdmissionForm
from .leaving import LeavingFinishMany, LeavingList, StudentComeBack, StudentLeavingFinish, StudentLeavingView
from .sick_bay import SickBayDetail, SickBayHistory, SickBayList, SickBayMessage, SickBayNotes, SickBayStudentSearch
from .views import (
    GuardianViewSet,
    PromotionAuditLogViewSet,
    PromotionBatchViewSet,
    StudentCategoryViewSet,
    StudentDocumentViewSet,
    StudentGroupViewSet,
    StudentMultiClassRecordViewSet,
    StudentPromotionHistoryViewSet,
    StudentRecordAuditViewSet,
    StudentSubjectAssignmentViewSet,
    StudentTransferHistoryViewSet,
    StudentViewSet,
)

router = DefaultRouter()
router.register("categories", StudentCategoryViewSet, basename="student-category")
router.register("groups", StudentGroupViewSet, basename="student-group")
router.register("guardians", GuardianViewSet, basename="guardian")
router.register("students", StudentViewSet, basename="student")
router.register("promotions", StudentPromotionHistoryViewSet, basename="student-promotion")
router.register("promotion-batches", PromotionBatchViewSet, basename="promotion-batch")
router.register("promotion-audits", PromotionAuditLogViewSet, basename="promotion-audit")
router.register("documents", StudentDocumentViewSet, basename="student-document")
router.register("transfers", StudentTransferHistoryViewSet, basename="student-transfer")
router.register("multi-class-records", StudentMultiClassRecordViewSet, basename="student-multi-class-record")
router.register("subject-assignments", StudentSubjectAssignmentViewSet, basename="student-subject-assignment")
router.register("record-audits", StudentRecordAuditViewSet, basename="student-record-audit")

urlpatterns = [
    path("admission-form/email/", EmailAdmissionForm.as_view()),
    path("leaving/", LeavingList.as_view()),
    path("sick-bay/", SickBayList.as_view()),
    path("sick-bay/students/", SickBayStudentSearch.as_view()),
    path("sick-bay/history/", SickBayHistory.as_view()),
    path("sick-bay/<int:pk>/", SickBayDetail.as_view()),
    path("sick-bay/<int:pk>/notes/", SickBayNotes.as_view()),
    path("sick-bay/<int:pk>/message/", SickBayMessage.as_view()),
    path("leaving/finish/", LeavingFinishMany.as_view()),
    path("students/<int:pk>/leaving/", StudentLeavingView.as_view()),
    path("students/<int:pk>/leaving/finish/", StudentLeavingFinish.as_view()),
    path("students/<int:pk>/come-back/", StudentComeBack.as_view()),
    *router.urls,
]
