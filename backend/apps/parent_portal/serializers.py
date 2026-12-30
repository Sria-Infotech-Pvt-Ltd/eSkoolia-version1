from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from apps.attendance.absence import MAX_DAYS_AHEAD, days_of, school_day
from apps.attendance.models import AbsenceReport


class AbsenceReportSerializer(serializers.ModelSerializer):
    class Meta:
        model = AbsenceReport
        fields = ["from_date", "to_date", "reason", "note"]
        extra_kwargs = {"to_date": {"required": False}}

    def validate(self, attrs):
        student, today = self.context["student"], timezone.localdate()
        start = attrs["from_date"]
        end = attrs.setdefault("to_date", start)
        if start < today:
            raise serializers.ValidationError({"from_date": "For a day that has passed, please message the class teacher."})
        if end < start:
            raise serializers.ValidationError({"to_date": "The last day cannot be before the first day."})
        if end > today + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError({"to_date": f"You can report up to {MAX_DAYS_AHEAD} days ahead."})
        if attrs["reason"] == "other" and not attrs.get("note", "").strip():
            raise serializers.ValidationError({"note": "Please write the reason."})
        if AbsenceReport.objects.filter(
            student=student, cancelled_at__isnull=True, from_date__lte=end, to_date__gte=start,
        ).exists():
            raise serializers.ValidationError({"from_date": "You have already reported an absence for these days."})
        if not any(school_day(student.school_id, day, student.current_class) for day in days_of(AbsenceReport(from_date=start, to_date=end))):
            raise serializers.ValidationError({"from_date": "The school is closed then, so there is nothing to report."})
        return attrs
