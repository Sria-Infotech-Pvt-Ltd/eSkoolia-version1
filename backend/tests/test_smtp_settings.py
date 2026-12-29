import pytest
from cryptography.fernet import Fernet
from django.db import connection

pytestmark = pytest.mark.django_db

URL = "/api/v1/settings/smtp/"
CONFIG = {"name": "Office", "smtp_type": "server", "host": "smtp.example.com", "port": 587, "username": "office",
          "password": "not-a-real-one", "from_email": "office@example.com", "sender_name": "School"}


def test_without_a_key_the_admin_is_told_what_is_missing(admin_client, monkeypatch):
    monkeypatch.delenv("SETTINGS_FIELD_ENCRYPTION_KEY", raising=False)
    response = admin_client.post(URL, CONFIG, format="json")
    assert response.status_code == 400
    assert "not ready to store email passwords" in str(response.data)


def test_password_is_stored_encrypted_and_never_sent_back(admin_client, monkeypatch):
    monkeypatch.setenv("SETTINGS_FIELD_ENCRYPTION_KEY", Fernet.generate_key().decode())
    response = admin_client.post(URL, CONFIG, format="json")
    assert response.status_code == 201, response.data
    assert "not-a-real-one" not in str(admin_client.get(URL).data)
    from apps.settings.models import SchoolSMTPSettings
    with connection.cursor() as cursor:
        cursor.execute(f"SELECT password FROM {SchoolSMTPSettings._meta.db_table}")
        assert "not-a-real-one" not in cursor.fetchone()[0]
    assert SchoolSMTPSettings.objects.get().password == "not-a-real-one"
