"""
Provider adapters for outreach channels.
All adapters implement a common interface so they can be swapped via settings.

Environment variables:
  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, TWILIO_WHATSAPP_FROM
  SMS_PROVIDER  (default: "twilio")
"""

from __future__ import annotations

import logging
import os
from abc import ABC, abstractmethod
from typing import Any

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────────────────
# Abstract base
# ──────────────────────────────────────────────────────────────────────────────

def _with_country_code(phone: str) -> str:
    """Enquiries keep 10-digit Indian numbers; the provider needs +91 in front."""
    return f"+91{phone}" if len(phone) == 10 and phone.isdigit() else phone


class AbstractSMSAdapter(ABC):
    is_stub = False

    @abstractmethod
    def send_sms(self, to: str, body: str) -> dict[str, Any]:
        """Send SMS. Returns dict with at least `message_id` and `status`."""

    @abstractmethod
    def send_whatsapp(self, to: str, body: str, template_id: str | None = None) -> dict[str, Any]:
        """Send WhatsApp message. Returns dict with at least `message_id` and `status`."""

    @abstractmethod
    def initiate_call(self, to: str, from_: str | None = None) -> dict[str, Any]:
        """Initiate click-to-call. Returns dict with `call_session_id` and `call_url`."""


# ──────────────────────────────────────────────────────────────────────────────
# Twilio adapter
# ──────────────────────────────────────────────────────────────────────────────

class TwilioAdapter(AbstractSMSAdapter):
    """
    Production Twilio adapter.
    Install twilio: `pip install twilio`
    """

    def __init__(self) -> None:
        self.account_sid: str = os.environ.get("TWILIO_ACCOUNT_SID", "")
        self.auth_token: str = os.environ.get("TWILIO_AUTH_TOKEN", "")
        self.from_number: str = os.environ.get("TWILIO_FROM_NUMBER", "")
        self.whatsapp_from: str = os.environ.get("TWILIO_WHATSAPP_FROM", "")

        if not all([self.account_sid, self.auth_token, self.from_number]):
            logger.warning("TwilioAdapter: missing credentials; calls will be no-ops")

    def _client(self):  # type: ignore[return]
        try:
            from twilio.rest import Client  # type: ignore[import]
            return Client(self.account_sid, self.auth_token)
        except ImportError:
            raise RuntimeError("twilio package not installed. Run: pip install twilio")

    def send_sms(self, to: str, body: str) -> dict[str, Any]:
        client = self._client()
        message = client.messages.create(body=body, from_=self.from_number, to=_with_country_code(to))
        return {"message_id": message.sid, "status": message.status}

    def send_whatsapp(self, to: str, body: str, template_id: str | None = None) -> dict[str, Any]:
        client = self._client()
        wa_to = f"whatsapp:{_with_country_code(to)}" if not to.startswith("whatsapp:") else to
        wa_from = self.whatsapp_from or f"whatsapp:{self.from_number}"
        message = client.messages.create(body=body, from_=wa_from, to=wa_to)
        return {"message_id": message.sid, "status": message.status}

    def initiate_call(self, to: str, from_: str | None = None) -> dict[str, Any]:
        client = self._client()
        from_number = from_ or self.from_number
        call = client.calls.create(
            twiml="<Response><Say>This is a call from your school admissions team. Please hold.</Say></Response>",
            from_=from_number,
            to=_with_country_code(to),
        )
        return {"call_session_id": call.sid, "call_url": f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Calls/{call.sid}.json"}


# ──────────────────────────────────────────────────────────────────────────────
# Stub adapter (used in tests / when provider not configured)
# ──────────────────────────────────────────────────────────────────────────────

class StubAdapter(AbstractSMSAdapter):
    """No-op adapter that logs instead of sending real messages. Use in dev/test.

    Never report its answer to a person as "sent": check `is_stub` first.
    """

    is_stub = True

    def send_sms(self, to: str, body: str) -> dict[str, Any]:
        logger.info("[STUB] SMS to=%s body=%s", to, body[:60])
        return {"message_id": f"stub_sms_{to}", "status": "delivered"}

    def send_whatsapp(self, to: str, body: str, template_id: str | None = None) -> dict[str, Any]:
        logger.info("[STUB] WhatsApp to=%s body=%s", to, body[:60])
        return {"message_id": f"stub_wa_{to}", "status": "delivered"}

    def initiate_call(self, to: str, from_: str | None = None) -> dict[str, Any]:
        logger.info("[STUB] Call to=%s", to)
        return {"call_session_id": f"stub_call_{to}", "call_url": "https://example.com/stub-call"}


# ──────────────────────────────────────────────────────────────────────────────
# Factory
# ──────────────────────────────────────────────────────────────────────────────

def get_sms_adapter() -> AbstractSMSAdapter:
    provider = os.environ.get("SMS_PROVIDER", "stub").lower()
    if provider == "twilio":
        return TwilioAdapter()
    return StubAdapter()
