"""The server runs on the school's clock: "today" and the daily jobs must not follow UTC."""
from datetime import date, datetime, timezone as utc

from django.utils import timezone

from config.celery import app


def test_after_midnight_in_india_it_is_already_the_next_day(monkeypatch):
    monkeypatch.setattr(timezone, "now", lambda: datetime(2026, 12, 29, 20, 0, tzinfo=utc.utc))  # 01:30 on the 30th
    assert timezone.localdate() == date(2026, 12, 30)


def test_daily_jobs_run_at_the_schools_time():
    assert str(app.timezone) == "Asia/Kolkata"
