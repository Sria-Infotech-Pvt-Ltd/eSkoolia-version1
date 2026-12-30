from django.urls import path

from .library_views import ParentLibraryCurrentView, ParentLibraryHistoryView
from .views import (
    ChildAttendanceCalendarView,
    ChildDetailView,
    ChildFeesView,
    ChildrenListView,
    ChildTeachersView,
    ParentBehaviourView,
    ParentExamsView,
    ParentHealthView,
    ParentHomeworkView,
    ParentMeView,
    ParentAbsencesView,
    ParentAbsenceWithdrawView,
    ParentClassUpdatesView,
    ParentConversationReadView,
    ParentConversationsView,
    ParentConversationView,
    ParentMessagePeopleView,
    ParentNoticesView,
    ParentReportCardView,
    ParentResultsView,
    ParentSyllabusView,
    ParentTimetableView,
)

urlpatterns = [
    path("me/", ParentMeView.as_view(), name="parent-me"),
    path("children/", ChildrenListView.as_view(), name="parent-children"),
    path("children/<int:pk>/", ChildDetailView.as_view(), name="parent-child-detail"),
    path("attendance/", ChildAttendanceCalendarView.as_view(), name="parent-attendance"),
    path("absences/", ParentAbsencesView.as_view(), name="parent-absences"),
    path("absences/<int:pk>/", ParentAbsenceWithdrawView.as_view(), name="parent-absence-withdraw"),
    path("updates/", ParentClassUpdatesView.as_view(), name="parent-class-updates"),
    path("fees/", ChildFeesView.as_view(), name="parent-fees"),
    path("notices/", ParentNoticesView.as_view(), name="parent-notices"),
    # Item 5 — Academics
    path("timetable/", ParentTimetableView.as_view(), name="parent-timetable"),
    path("homework/", ParentHomeworkView.as_view(), name="parent-homework"),
    path("syllabus/", ParentSyllabusView.as_view(), name="parent-syllabus"),
    # Item 6 — Exam Results and Report Card
    path("exams/", ParentExamsView.as_view(), name="parent-exams"),
    path("results/", ParentResultsView.as_view(), name="parent-results"),
    path("results/report-card/", ParentReportCardView.as_view(), name="parent-report-card"),
    # Item 7 — Messages
    path("messages/", ParentConversationsView.as_view(), name="parent-messages"),
    path("messages/people/", ParentMessagePeopleView.as_view(), name="parent-message-people"),
    path("messages/<int:user_id>/", ParentConversationView.as_view(), name="parent-conversation"),
    path("messages/<int:user_id>/read/", ParentConversationReadView.as_view(), name="parent-conversation-read"),
    path("teachers/", ChildTeachersView.as_view(), name="parent-child-teachers"),
    # Item 8 — Behaviour Log
    path("behaviour/", ParentBehaviourView.as_view(), name="parent-behaviour"),
    # Item 9 — Health Log
    path("health/", ParentHealthView.as_view(), name="parent-health"),
    # Library
    path("library/current/", ParentLibraryCurrentView.as_view(), name="parent-library-current"),
    path("library/history/", ParentLibraryHistoryView.as_view(), name="parent-library-history"),
]
