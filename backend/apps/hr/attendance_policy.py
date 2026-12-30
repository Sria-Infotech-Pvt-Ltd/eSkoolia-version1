"""Which attendance rule set (Settings > Attendance Rules) applies to a staff member."""
from datetime import datetime, timedelta


class PolicyLookup:
    """The school's active rule sets, read once so a whole list of staff can be checked."""

    def __init__(self, school_id):
        from apps.settings.models import SchoolAttendancePolicy

        self.default = None
        self.by_role = {}
        policies = SchoolAttendancePolicy.objects.filter(school_id=school_id, is_active=True).order_by("-is_default", "name")
        for policy in policies.prefetch_related("applies_to_roles"):
            role_ids = [role.id for role in policy.applies_to_roles.all()]
            for role_id in role_ids:
                self.by_role.setdefault(role_id, policy)
            if self.default is None and (policy.is_default or not role_ids):
                self.default = policy

    def for_role(self, role_id):
        """A rule set made for the role wins over the default. None when the school has set up neither."""
        return self.by_role.get(role_id) or self.default

    @staticmethod
    def _limit(policy):
        """The last moment to arrive on time: shift start plus grace."""
        return datetime.combine(datetime(2000, 1, 1), policy.shift_start) + timedelta(minutes=policy.grace_period_minutes)

    def is_late(self, role_id, arrival_time):
        policy = self.for_role(role_id)
        if not policy or not arrival_time:
            return False
        return datetime.combine(datetime(2000, 1, 1), arrival_time.replace(second=0, microsecond=0)) > self._limit(policy)

    def late_after(self):
        """{"usual": "09:10", "roles": {role id: "07:40"}} for the attendance page. "" where no rule is set up."""
        def shown(policy):
            return f"{self._limit(policy):%H:%M}" if policy else ""
        return {"usual": shown(self.default), "roles": {role: shown(policy) for role, policy in self.by_role.items()}}


def weekly_off_days(policy):
    """Weekday numbers (Monday = 0) that are off under this rule set."""
    if not policy:
        return set()
    names = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    return {number for number, name in enumerate(names) if getattr(policy, f"weekly_off_{name}")}
