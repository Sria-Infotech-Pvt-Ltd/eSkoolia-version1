from django.urls import path

from .views import ConcernListView, ConcernView, InboxCountView, InboxView, RequestDecideView, RequestListView, RequestView

urlpatterns = [
    path("", InboxView.as_view(), name="inbox"),
    path("count/", InboxCountView.as_view(), name="inbox-count"),
    path("requests/", RequestListView.as_view(), name="inbox-requests"),
    path("requests/<int:pk>/", RequestView.as_view(), name="inbox-request"),
    path("requests/<int:pk>/decide/", RequestDecideView.as_view(), name="inbox-request-decide"),
    path("concerns/", ConcernListView.as_view(), name="inbox-concerns"),
    path("concerns/<int:pk>/", ConcernView.as_view(), name="inbox-concern"),
]
