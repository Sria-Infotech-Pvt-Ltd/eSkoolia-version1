"""Broadcasts, e-mail, SMS and reminders: what a school is told must be what really happened."""
from datetime import timedelta

import pytest
from cryptography.fernet import Fernet
from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient

from apps.assistant.models import PersonalCalendarEvent
from apps.assistant.tasks import send_planner_reminders
from apps.communication import school_mail, sms
from apps.communication.broadcast import dispatch_broadcast
from apps.communication.models import BroadcastMessage, CommunicationNotification, CommunicationPreference, EmailMessageLog, EmailSmsLog
from apps.settings.models import SchoolSMSSettings
from apps.students.models import Guardian, Student
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db(transaction=True)
SEND = "/api/v1/utilities/communication/broadcast/"
SMS = "/api/v1/settings/sms/"
TWILIO = {"account_sid": "AC" + "0" * 32, "sender": "+14155550123"}
ACCOUNT = {"provider": "twilio", "options": TWILIO, "auth_token": "not-a-real-one"}


@pytest.fixture
def world(django_user_model, monkeypatch):
    monkeypatch.setenv("SETTINGS_FIELD_ENCRYPTION_KEY", Fernet.generate_key().decode())
    for name in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"):
        monkeypatch.delenv(name, raising=False)
    texts = []

    class Answer:
        status_code, text = 201, "{}"

        def json(self):
            return {}

    monkeypatch.setattr(sms.requests, "request", lambda method, url, data, auth, **_: texts.append((auth[0], data["To"], data["Body"])) or Answer())

    class World:
        pass

    w = World()
    w.texts = texts
    for key in ("one", "two"):
        school = School.objects.create(name=f"School {key}", code=key.upper(), subdomain=key)
        admin = django_user_model.objects.create_user(f"admin_{key}", password="x12345678", school=school, is_school_admin=True)
        client = APIClient()
        client.force_authenticate(admin)
        parents = []
        for n in (1, 2):
            user = django_user_model.objects.create_user(f"parent_{key}{n}", password="x12345678", school=school, email=f"p{n}@{key}.example.com" if n == 1 else "")
            guardian = Guardian.objects.create(school=school, full_name=f"Parent {n}", relation="Father", phone=f"984800000{n}", user=user)
            Student.objects.create(school=school, admission_no=f"{key}{n}", first_name=f"Child{n}", guardian=guardian, status="active", gender="male")
            parents.append(user)
        setattr(w, key, school), setattr(w, f"{key}_admin", admin), setattr(w, f"{key}_client", client), setattr(w, f"{key}_parents", parents)
    return w


def body(**change):
    return {"template": "bus_delay", "message": "Bus 4 is 20 minutes late.", "audience_type": "all_parents", "channels": ["push"], **change}


def test_a_broadcast_reaches_every_parent_of_this_school_only(world):
    answer = world.one_client.post(SEND, body(channels=["push", "email"]), format="json")
    assert answer.status_code == 201, answer.data
    rows = CommunicationNotification.objects.filter(body="Bus 4 is 20 minutes late.")
    assert {r.recipient_id for r in rows} == {p.pk for p in world.one_parents}
    assert [m.to for m in mail.outbox] == [["p1@one.example.com"]]
    parent = APIClient()
    parent.force_authenticate(world.one_parents[1])
    assert "20 minutes late" in str(parent.get("/api/v1/utilities/communication/notifications/").data)


def test_unfilled_blanks_and_no_channel_are_refused(world):
    answer = world.one_client.post(SEND, body(message="Bus Route {route} is {minutes} minutes late."), format="json")
    assert answer.status_code == 400 and "{route}, {minutes}" in answer.data["error"]
    assert world.one_client.post(SEND, body(channels=[]), format="json").status_code == 400
    assert not CommunicationNotification.objects.exists()


def test_only_the_ticked_ways_are_used_and_muted_people_are_left_alone(world):
    CommunicationPreference.objects.create(user=world.one_parents[0], mute_all=True)
    world.one_client.post(SEND, body(channels=["email"]), format="json")
    assert not CommunicationNotification.objects.exists() and not mail.outbox
    world.one_client.post(SEND, body(), format="json")
    assert [n.recipient_id for n in CommunicationNotification.objects.all()] == [world.one_parents[1].pk]


def test_parents_without_a_login_are_mentioned(world):
    Student.objects.create(school=world.one, admission_no="x9", first_name="NoLogin", status="active", gender="male")
    assert "1 student(s) have no parent login" in world.one_client.post(SEND, body(), format="json").data["message"]


def test_a_scheduled_broadcast_is_sent_once_even_if_the_queue_repeats_it(world):
    row = BroadcastMessage.objects.create(school=world.one, created_by=world.one_admin, message="Hi", audience_type="all_parents", channels=["push"], scheduled_at=timezone.now())
    dispatch_broadcast(row.pk)
    dispatch_broadcast(row.pk)
    assert CommunicationNotification.objects.count() == 2


def test_sms_needs_an_account_then_uses_that_schools_own(world):
    refused = world.one_client.post(SEND, body(channels=["sms"]), format="json")
    assert refused.status_code == 400 and "SMS is not set up" in refused.data["error"]
    saved = world.one_client.put(SMS, ACCOUNT, format="json")
    assert saved.status_code == 200, saved.data
    assert "not-a-real-one" not in str(world.one_client.get(SMS).data)
    assert world.one_client.post(SEND, body(channels=["sms"]), format="json").status_code == 201
    assert sorted(t[1] for t in world.texts) == ["+919848000001", "+919848000002"]
    assert {row.target_data["status"] for row in EmailSmsLog.objects.all()} == {"sent"}
    # The other school neither sees nor uses it.
    other = world.two_client.get(SMS).data
    assert other["has_token"] is False and "options" not in other
    assert world.two_client.post(SEND, body(channels=["sms"]), format="json").status_code == 400


def test_sms_account_rules(world):
    assert world.one_client.put(SMS, {**ACCOUNT, "auth_token": ""}, format="json").status_code == 400
    world.one_client.put(SMS, ACCOUNT, format="json")
    assert world.one_client.put(SMS, {**ACCOUNT, "auth_token": "", "options": {**TWILIO, "sender": "+14155550124"}}, format="json").status_code == 200
    assert SchoolSMSSettings.objects.get().auth_token == "not-a-real-one"
    # The saved token is not reused for somebody else's account.
    assert world.one_client.put(SMS, {**ACCOUNT, "auth_token": "", "options": {**TWILIO, "account_sid": "AC" + "1" * 32}}, format="json").status_code == 400
    parent = APIClient()
    parent.force_authenticate(world.one_parents[0])
    assert parent.get(SMS).status_code == 403
    assert world.one_client.post(f"{SMS}test/", {"to_phone": "9848000009"}, format="json").status_code == 200
    assert world.texts[-1][1] == "+919848000009"


def test_status_shows_waiting_mail_and_can_send_it(world, monkeypatch):
    monkeypatch.setattr(school_mail._here, "submit", lambda run, task, args: task.run(*args))
    row = EmailMessageLog.objects.create(school=world.one, to_email="a@one.example.com", subject="Hi", body="Hi")
    EmailMessageLog.objects.filter(pk=row.pk).update(created_at=timezone.now() - timedelta(hours=1))
    url = "/api/v1/settings/smtp/delivery-status/"
    assert world.one_client.get(url).data["email"]["waiting"] == 1
    assert world.two_client.get(url).data["email"]["waiting"] == 0
    assert "1 waiting" in world.one_client.post("/api/v1/settings/smtp/send-waiting/").data["message"]
    assert world.one_client.get(url).data["email"] | {"last_sent_at": 0} == {
        "ready": True, "from": world.one_client.get(url).data["email"]["from"], "own_mailbox": False, "sent": 1, "failed": 0,
        "waiting": 0, "last_sent_at": 0, "last_error": ""}


def test_mail_still_goes_out_when_the_queue_is_down(world, monkeypatch):
    def down(**kwargs):
        raise ConnectionError("no redis")

    monkeypatch.setattr(school_mail.current_app.conf, "task_always_eager", False)
    monkeypatch.setattr(school_mail.current_app.control, "ping", down)
    monkeypatch.setattr(school_mail, "_worker", {"alive": False, "checked": None})
    monkeypatch.setattr(school_mail, "_run_here", lambda task, args: task.run(*args))
    monkeypatch.setattr(school_mail._here, "submit", lambda run, task, args: run(task, args))
    school_mail.send_welcome(world.one, world.one_parents[0])
    assert [m.to for m in mail.outbox] == [["p1@one.example.com"]]
    assert EmailMessageLog.objects.get().status == "sent"


def test_a_message_is_not_called_scheduled_when_nothing_would_send_it(world, monkeypatch):
    monkeypatch.setattr(school_mail, "_worker", {"alive": False, "checked": float("inf")})
    later = (timezone.now() + timedelta(days=1)).isoformat()
    assert world.one_client.post(SEND, body(scheduled_at=later), format="json").status_code == 503


def test_the_web_server_knows_the_queue_address(settings):
    assert school_mail.send_school_mail.app.conf.broker_url == settings.CELERY_BROKER_URL


def test_planner_entry_can_be_edited_and_moved_and_reminds_once(world):
    now = timezone.localtime() + timedelta(minutes=10)
    monday = now.date() - timedelta(days=now.weekday())
    url = "/api/v1/assistant/calendar-events/"
    made = world.one_client.post(f"{url}?weekStart={monday}", {"dayIndex": 0, "time": "10:00", "title": "Board", "category": "meeting"}, format="json")
    assert made.status_code == 201, made.data
    row = f"{url}{made.data['id']}/"
    for wrong in ({"time": "25:00"}, {"dayIndex": 9}):
        assert world.one_client.patch(row, wrong, format="json").status_code == 400
    assert world.two_client.patch(row, {"title": "x"}, format="json").status_code == 404
    # A browser in India names the week by the Sunday before.
    moved = world.one_client.patch(row, {"title": "Board meeting", "dayIndex": now.weekday(), "time": now.strftime("%H:%M"), "weekStartDate": str(monday - timedelta(days=1))}, format="json")
    assert moved.status_code == 200, moved.data
    assert moved.data["weekStartDate"] == str(monday)
    for week in (monday, monday - timedelta(days=1)):  # new and old browsers find the same entry
        assert [e["title"] for e in world.one_client.get(f"{url}?weekStart={week}").data] == ["Board meeting"]
    assert world.one_client.get(f"{url}?weekStart={monday + timedelta(days=7)}").data == []
    send_planner_reminders()
    send_planner_reminders()
    rung = CommunicationNotification.objects.get()
    assert (rung.recipient, rung.title) == (world.one_admin, "Reminder: Board meeting")


def test_the_login_message_names_the_account_but_never_the_password(world):
    user = world.one_parents[0]
    school_mail.send_welcome(world.one, user)
    text = mail.outbox[0].body
    assert user.username in text and "https://one.eskoolia.com/login" in text and "password" in text
    assert EmailMessageLog.objects.get().body == "(login details, not stored)"


def test_a_login_email_refused_while_the_queue_was_down_can_still_be_sent(world):
    now = timezone.now()
    make = lambda event, days: (
        log := EmailMessageLog.objects.create(school=world.one, to_email=f"{event}{days}@one.example.com", subject=event, body="x",
                                              status=EmailMessageLog.STATUS_FAILED, error_message="Queue unavailable: refused", metadata={"event": event}),
        EmailMessageLog.objects.filter(pk=log.pk).update(created_at=now - timedelta(days=days)),
    )
    make("welcome", 10), make("broadcast", 10), make("broadcast", 0)
    assert school_mail._waiting(world.one).count() == 2
    assert school_mail._waiting(world.two).count() == 0
    # A server that refused the mail itself is a real failure, not a waiting mail.
    EmailMessageLog.objects.update(error_message="550 no such person")
    assert school_mail._waiting(world.one).count() == 0


def test_the_sender_is_told_who_has_no_email(world):
    answer = world.one_client.post(SEND, body(channels=["push", "email"]), format="json")
    assert "Email goes to 1 of them" in answer.data["message"]


def test_the_home_count_only_covers_the_persons_own_work(world):
    from apps.admissions.models import AdmissionInquiry

    AdmissionInquiry.objects.create(school=world.one, full_name="New Child", phone="9848011111")
    parent = APIClient()
    parent.force_authenticate(world.one_parents[0])
    assert world.one_client.get("/api/dashboard/attention-count/").data["count"] == 1
    assert world.two_client.get("/api/dashboard/attention-count/").data["count"] == 0
    assert parent.get("/api/dashboard/attention-count/").data["count"] == 0
