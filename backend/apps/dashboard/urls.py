from django.urls import path

from .overview import SchoolOverviewView
from .views import DashboardKPIView

urlpatterns = [
    path("kpis/", DashboardKPIView.as_view(), name="dashboard-kpis"),
    path("overview/", SchoolOverviewView.as_view(), name="dashboard-overview"),
]
