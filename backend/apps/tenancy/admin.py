from django.contrib import admin
from .models import School


@admin.register(School)
class SchoolAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "code", "subdomain", "is_active")
    search_fields = ("name", "code", "subdomain")
    list_filter = ("is_active",)

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if not change:
            from apps.hr.default_masters import seed_new_school
            seed_new_school(obj)
