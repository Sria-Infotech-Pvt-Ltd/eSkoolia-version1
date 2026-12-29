"""Each SMS company gets exactly the request its own API page asks for, and "sent" means the company said so."""
import json

import pytest
from cryptography.fernet import Fernet
from rest_framework.test import APIClient

from apps.communication import sms
from apps.settings.models import SchoolSMSSettings
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db
SMS = "/api/v1/settings/sms/"
KEY = "s3cret/key+1"
OTHER = {"url": "https://sms.example.com/send", "how": "POST form", "details": "apikey = {key}\nnumbers = {mobile}\nmessage = {message}", "success_text": "success"}
# company: (options, reply of a sent message, reply of a refused one, what the request must hold)
CASES = {
    "twilio": ({"account_sid": "AC" + "0" * 32, "sender": "+14155550123"}, (201, {"status": "queued"}), (401, {"message": "Authenticate"}),
               {"data": {"From": "+14155550123", "To": "+919848012345", "Body": "Hi"}}),
    "msg91": ({"template_id": "5762846b4f8d", "variable": "msg"}, (200, {"type": "success", "message": "1"}), (200, {"type": "error", "message": "template id missing"}),
              {"json": {"template_id": "5762846b4f8d", "recipients": [{"mobiles": "919848012345", "msg": "Hi"}]}, "headers": {"authkey": KEY}}),
    "fast2sms": ({"sender": "SCHOOL", "template_id": "111222"}, (200, {"return": True}), (200, {"return": False, "message": "Invalid Authentication"}),
                 {"params": {"route": "dlt", "sender_id": "SCHOOL", "message": "111222", "variables_values": "Hi", "numbers": "9848012345"}}),
    "exotel": ({"account_sid": "school1", "api_key": "abcd12345", "server": "api.exotel.com", "sender": "SCHOOL", "entity_id": "1234567"},
               (200, {"SMSMessage": {"Status": "queued"}}), (200, {"SMSMessage": {"Status": "failed-dnd"}}),
               {"data": {"From": "SCHOOL", "To": "+919848012345", "Body": "Hi", "EncodingType": "plain", "DltEntityId": "1234567"}, "auth": ("abcd12345", KEY)}),
    "gupshup": ({"user_id": "2000123"}, (200, "success | 919848012345 | 1-2"), (200, "error | 102 | Authentication failed"),
                {"params": {"method": "SendMessage", "v": "1.1", "auth_scheme": "plain", "format": "TEXT", "userid": "2000123", "password": KEY,
                            "send_to": "919848012345", "msg": "Hi", "msg_type": "Text"}}),
    "vonage": ({"api_key": "abcd1234", "sender": "SCHOOL"}, (200, {"messages": [{"status": "0"}]}), (200, {"messages": [{"status": "4", "error-text": "Bad Credentials"}]}),
               {"data": {"from": "SCHOOL", "to": "919848012345", "text": "Hi", "type": "text"}, "auth": ("abcd1234", KEY)}),
    "other": (OTHER, (200, {"status": "success"}), (200, {"status": "failure"}), {"data": {"apikey": KEY, "numbers": "919848012345", "message": "Hi"}}),
}


@pytest.fixture
def school(django_user_model, monkeypatch):
    monkeypatch.setenv("SETTINGS_FIELD_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(sms.socket, "getaddrinfo", lambda host, port, **_: [(0, 0, 0, "", ("10.0.0.5" if "inside" in host else "93.184.216.34", port))])
    school = School.objects.create(name="One", code="ONE", subdomain="one")
    admin = django_user_model.objects.create_user("admin_one", password="x12345678", school=school, is_school_admin=True)
    school.client = APIClient()
    school.client.force_authenticate(admin)
    return school


def reply(monkeypatch, status, content):
    seen = []

    class Answer:
        status_code = status
        text = content if isinstance(content, str) else json.dumps(content)

        def json(self):
            return json.loads(self.text)

    monkeypatch.setattr(sms.requests, "request", lambda method, url, **k: seen.append((method, url, k)) or Answer())
    return seen


def save(school, code, options, token=KEY):
    return school.client.put(SMS, {"provider": code, "options": options, "auth_token": token}, format="json")


@pytest.mark.parametrize("code", sms.COMPANIES)
def test_each_company(school, monkeypatch, code):
    options, good, bad, wanted = CASES[code]
    assert save(school, code, options).status_code == 200
    seen = reply(monkeypatch, *good)
    assert sms.send_sms("98480 12345", "Hi", school=school) == ("sent", code, "")
    (_, url, sent), = seen
    assert url.startswith("https://") and sent["allow_redirects"] is False
    for part, value in wanted.items():
        assert sent[part] == value
    reply(monkeypatch, *bad)
    status, _, error = sms.send_sms("9848012345", "Hi", school=school)
    assert status == "failed" and error and KEY not in error
    refused = school.client.post(f"{SMS}test/", {"to_phone": "9848012345"}, format="json")
    assert refused.status_code == 400


def test_the_screen_gets_every_company_and_never_the_secret(school):
    empty = school.client.get(SMS).data
    assert [c["code"] for c in empty["companies"]] == list(sms.COMPANIES) and empty["has_token"] is False
    save(school, "msg91", CASES["msg91"][0])
    assert KEY not in str(school.client.get(SMS).data)
    assert school.client.get("/api/v1/settings/smtp/delivery-status/").data["sms"] == {"ready": True, "company": "MSG91"}


def test_a_saved_secret_is_not_sent_to_another_account_or_address(school):
    save(school, "other", OTHER)
    assert save(school, "other", {**OTHER, "success_text": "ok"}, token="").status_code == 200
    assert SchoolSMSSettings.objects.get().auth_token == KEY
    assert save(school, "other", {**OTHER, "url": "https://thief.example.com/x"}, token="").status_code == 400
    assert save(school, "msg91", CASES["msg91"][0], token="").status_code == 400


@pytest.mark.parametrize("change", [
    {"url": "http://sms.example.com/send"}, {"url": "https://inside.example.com/send"}, {"url": "https://user:pw@sms.example.com/"},
    {"details": "message = {message}"}, {"details": "nonsense"}, {"how": "DELETE"}, {"success_text": ""}, {"key_header": "a: b"},
])
def test_other_company_is_checked(school, change):
    assert save(school, "other", {**OTHER, **change}).status_code == 400


def test_address_is_checked_again_when_sending(school, monkeypatch):
    save(school, "other", OTHER)
    seen = reply(monkeypatch, 200, "success")
    monkeypatch.setattr(sms.socket, "getaddrinfo", lambda *a, **k: [(0, 0, 0, "", ("169.254.169.254", 443))])
    assert sms.send_sms("9848012345", "Hi", school=school)[0] == "failed" and not seen


def test_a_message_that_holds_a_placeholder_does_not_reveal_the_key(school, monkeypatch):
    save(school, "other", OTHER)
    seen = reply(monkeypatch, 200, "success")
    sms.send_sms("9848012345", "Use {key}", school=school)
    assert seen[0][2]["data"]["message"] == "Use {key}"


def test_no_answer_hides_the_address(school, monkeypatch):
    save(school, "gupshup", CASES["gupshup"][0])

    def down(*a, **k):
        raise sms.requests.ConnectionError(f"https://x?password={KEY}")

    monkeypatch.setattr(sms.requests, "request", down)
    status, _, error = sms.send_sms("9848012345", "Hi", school=school)
    assert status == "failed" and "password" not in error


def test_fast2sms_quick_and_half_filled(school, monkeypatch):
    assert save(school, "fast2sms", {"sender": "SCHOOL"}).status_code == 400
    assert save(school, "fast2sms", {}).status_code == 200
    seen = reply(monkeypatch, 200, {"return": True})
    assert sms.send_sms("+91 98480 12345", "Hi", school=school)[0] == "sent"
    assert seen[0][2]["params"] == {"route": "q", "message": "Hi", "numbers": "9848012345"}
    assert sms.send_sms("+14155550123", "Hi", school=school)[0] == "failed"
    assert sms.send_sms("123", "Hi", school=school)[0] == "failed"
