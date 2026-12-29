"""Text messages, sent through whichever SMS company the school uses.

COMPANIES is the one list of what the ERP can send through: the settings screen draws its
form from it, the serializer checks against it and send_sms() sends with it. To add a
company, write its `_send_...` function and add one entry.
"""
import ipaddress
import os
import re
import socket
from dataclasses import dataclass
from typing import Callable, Optional
from urllib.parse import quote, quote_plus, urlsplit

import requests

TIMEOUT = 10


class NotSent(Exception):
    """The company refused the message. The text is shown to the school."""


@dataclass(frozen=True)
class Field:
    key: str
    label: str
    hint: str = ""
    required: bool = True
    pattern: str = r"[^\r\n]{1,200}"
    problem: str = "This does not look right."
    choices: tuple = ()
    default: str = ""
    lines: bool = False
    # Where the secret goes. When one of these changes, the saved secret must be typed again.
    account: bool = False


@dataclass(frozen=True)
class Company:
    name: str
    secret: str
    fields: tuple
    send: Callable
    note: str = ""


def international(phone):
    """Digits with the country code. Indian mobiles are saved as 10 digits."""
    digits = re.sub(r"\D", "", phone or "").lstrip("0")
    return f"91{digits}" if len(digits) == 10 and digits[0] in "6789" else digits


def _call(method, url, **kwargs):
    # Redirects are not followed: the secret must reach only the address the school entered.
    return requests.request(method, url, timeout=TIMEOUT, allow_redirects=False, **kwargs)


def _json(response):
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _need(ok, response, reason=""):
    if not ok:
        reason = reason if isinstance(reason, str) else str(reason)
        raise NotSent(f"HTTP {response.status_code}: {(reason or response.text or 'no reason given').strip()[:300]}")


def _unicode(text):
    return not text.isascii()


def _send_twilio(o, secret, mobile, text):
    r = _call("POST", f"https://api.twilio.com/2010-04-01/Accounts/{o['account_sid']}/Messages.json",
              data={"From": o["sender"], "To": f"+{mobile}", "Body": text}, auth=(o["account_sid"], secret))
    _need(200 <= r.status_code < 300, r, _json(r).get("message", ""))


def _send_msg91(o, secret, mobile, text):
    r = _call("POST", "https://control.msg91.com/api/v5/flow", headers={"authkey": secret},
              json={"template_id": o["template_id"], "recipients": [{"mobiles": mobile, o["variable"]: text}]})
    body = _json(r)
    _need(r.status_code < 300 and body.get("type") == "success", r, body.get("message", ""))


def _send_fast2sms(o, secret, mobile, text):
    if not re.fullmatch(r"91[6-9]\d{9}", mobile):
        raise NotSent("Fast2SMS sends only to Indian mobile numbers.")
    params = {"route": "q", "message": text, "numbers": mobile[2:]}
    if o.get("sender"):
        # On the DLT route the approved template is named by number and the text fills its variable; | separates variables.
        params = {"route": "dlt", "sender_id": o["sender"], "message": o["template_id"],
                  "variables_values": text.replace("|", "/"), "numbers": mobile[2:]}
    r = _call("GET", "https://www.fast2sms.com/dev/bulkV2", params=params, headers={"authorization": secret})
    body = _json(r)
    _need(r.status_code < 300 and body.get("return") is True, r, body.get("message", ""))


def _send_exotel(o, secret, mobile, text):
    data = {"From": o["sender"], "To": f"+{mobile}", "Body": text, "EncodingType": "unicode" if _unicode(text) else "plain",
            "DltEntityId": o.get("entity_id"), "DltTemplateId": o.get("template_id")}
    r = _call("POST", f"https://{o['server']}/v1/Accounts/{o['account_sid']}/Sms/send.json",
              data={k: v for k, v in data.items() if v}, auth=(o["api_key"], secret))
    body = _json(r)
    status = str((body.get("SMSMessage") or {}).get("Status") or "")
    _need(r.status_code < 300 and not status.startswith("failed"), r, (body.get("RestException") or {}).get("Message", "") or status)


def _send_gupshup(o, secret, mobile, text):
    params = {"method": "SendMessage", "v": "1.1", "auth_scheme": "plain", "format": "TEXT", "userid": o["user_id"], "password": secret,
              "send_to": mobile, "msg": text, "msg_type": "Unicode_Text" if _unicode(text) else "Text",
              "mask": o.get("sender"), "principalEntityId": o.get("entity_id"), "dltTemplateId": o.get("template_id")}
    r = _call("GET", "https://enterprise.smsgupshup.com/GatewayAPI/rest", params={k: v for k, v in params.items() if v})
    _need(r.status_code < 300 and r.text.strip().lower().startswith("success"), r)


def _send_vonage(o, secret, mobile, text):
    data = {"from": o["sender"], "to": mobile, "text": text, "type": "unicode" if _unicode(text) else "text",
            "entity-id": o.get("entity_id"), "content-id": o.get("template_id")}
    r = _call("POST", "https://rest.nexmo.com/sms/json", data={k: v for k, v in data.items() if v}, auth=(o["api_key"], secret))
    parts = _json(r).get("messages") or []
    bad = next((p for p in parts if str(p.get("status")) != "0"), None)
    _need(r.status_code < 300 and parts and not bad, r, (bad or {}).get("error-text", ""))


def public_address(url):
    """The address when it is a public https one, else NotSent: a school must not reach our own network through this."""
    try:
        parts = urlsplit(url)
        port = parts.port or 443
    except ValueError:
        raise NotSent("The web address is not valid.")
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        raise NotSent("The web address must start with https:// and hold no user name or password.")
    try:
        found = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        raise NotSent(f"{parts.hostname} was not found.")
    for entry in found:
        ip = ipaddress.ip_address(entry[4][0].split("%")[0])
        if not (getattr(ip, "ipv4_mapped", None) or ip).is_global:
            raise NotSent("This web address is not allowed.")
    return url


def detail_lines(text):
    """[(name, value)] from the "name = value" lines of "Any other company"."""
    pairs = []
    for line in (text or "").splitlines():
        if line.strip():
            name, sep, value = line.partition("=")
            if not sep or not name.strip():
                raise NotSent(f'Write each detail as name = value. This line is not: "{line.strip()[:60]}"')
            pairs.append((name.strip(), value.strip()))
    return pairs


def _send_other(o, secret, mobile, text):
    fill = {"{mobile}": mobile, "{mobile10}": mobile[-10:], "{message}": text, "{key}": secret}
    # One pass, so a message that happens to contain "{key}" is sent as it is written.
    put = lambda value: re.sub(r"\{(?:mobile10|mobile|message|key)\}", lambda m: fill[m.group()], value)
    values = {name: put(value) for name, value in detail_lines(o["details"])}
    how = {"GET": "params", "POST form": "data", "POST JSON": "json"}[o["how"]]
    r = _call(o["how"].split()[0], public_address(o["url"]), **{how: values},
              headers={o["key_header"]: secret} if o.get("key_header") else {})
    _need(r.status_code < 300 and o["success_text"].lower() in r.text.lower(), r)


_HEADER = Field("sender", "Sender ID", "The 6-letter header approved on DLT, like SCHOOL", pattern=r"[A-Za-z0-9]{3,11}", problem="Use 3 to 11 letters or digits.")
_HEADER_OPTIONAL = Field(**{**_HEADER.__dict__, "required": False})
_ENTITY = Field("entity_id", "DLT entity ID", "The school's DLT registration number", required=False, pattern=r"\d{6,30}", problem="Digits only.")
_TEMPLATE = Field("template_id", "DLT template ID", "The approved template of these messages", required=False, pattern=r"\d{6,30}", problem="Digits only.")
_DLT = "In India the text must match a template approved on DLT, or the phone company stops it."

COMPANIES = {
    "twilio": Company("Twilio", "Auth Token", (
        Field("account_sid", "Account SID", "AC…", pattern=r"AC[0-9a-fA-F]{32}", problem="It starts with AC and has 34 characters.", account=True),
        Field("sender", "Sender number", "+14155550123", pattern=r"\+\d{8,15}", problem="Enter the number with its country code, like +14155550123."),
    ), _send_twilio, "Copy these from the Twilio console."),
    "msg91": Company("MSG91", "Auth key", (
        Field("template_id", "Template ID", "From SMS > Templates in MSG91", pattern=r"[A-Za-z0-9]{8,40}", problem="Letters and digits only."),
        Field("variable", "Variable name in the template", "The message is put in this place, like message", pattern=r"[A-Za-z][A-Za-z0-9_]{0,39}", problem="Letters, digits and _ only.", default="message"),
    ), _send_msg91, "Make an SMS template in MSG91 with one variable for the message. " + _DLT),
    "fast2sms": Company("Fast2SMS", "API key", (
        _HEADER_OPTIONAL,
        Field("template_id", "DLT message ID", "The message ID shown in Fast2SMS DLT Manager", required=False, pattern=r"\d{3,30}", problem="Digits only."),
    ), _send_fast2sms, "Leave both boxes empty for Quick SMS. Fill both for DLT SMS, with one variable in the template for the message."),
    "exotel": Company("Exotel", "API token", (
        Field("account_sid", "Account SID", pattern=r"[A-Za-z0-9_-]{2,60}", problem="Letters, digits, - and _ only.", account=True),
        Field("api_key", "API key", pattern=r"[A-Za-z0-9_-]{8,100}", problem="Letters, digits, - and _ only.", account=True),
        Field("server", "Server", "As shown in Exotel's API settings", choices=("api.exotel.com", "api.in.exotel.com"), default="api.exotel.com", account=True),
        _HEADER, Field(**{**_ENTITY.__dict__, "required": True}), _TEMPLATE,
    ), _send_exotel, _DLT),
    "gupshup": Company("Gupshup", "Password", (
        Field("user_id", "User ID", "The number of your Gupshup account", pattern=r"\d{4,20}", problem="Digits only.", account=True),
        _HEADER_OPTIONAL, _ENTITY, _TEMPLATE,
    ), _send_gupshup, _DLT),
    "vonage": Company("Vonage (Nexmo)", "API secret", (
        Field("api_key", "API key", pattern=r"[A-Za-z0-9]{6,40}", problem="Letters and digits only.", account=True),
        Field("sender", "Sender", "Name or number", pattern=r"[A-Za-z0-9]{3,15}", problem="Use 3 to 15 letters or digits."), _ENTITY, _TEMPLATE,
    ), _send_vonage),
    "other": Company("Any other company", "API key or password", (
        Field("url", "Web address (API URL)", "https://…", pattern=r"https://\S{4,400}", problem="It must start with https://", account=True),
        Field("how", "How to send", choices=("GET", "POST form", "POST JSON"), default="POST form"),
        Field("details", "Details to send, one per line", "apikey = {key}\nnumbers = {mobile}\nsender = SCHOOL\nmessage = {message}", pattern=r"[\s\S]{3,2000}", lines=True, account=True),
        Field("key_header", "Header that carries the key", "Only if the company asks for one, like authkey", required=False, pattern=r"[A-Za-z0-9-]{2,60}", problem="Letters, digits and - only."),
        Field("success_text", "Word in the reply that means sent", 'Like success. The reply is checked for it', pattern=r"[^\r\n]{2,80}"),
    ), _send_other, "For Textlocal, 2Factor and any company with a web API. Copy the details from its API page. "
                    "Use {message}, {mobile} (919848012345), {mobile10} (9848012345) and {key}."),
}


def check_options(code, given):
    """({cleaned options}, {field: problem}) for one company."""
    clean, problems = {}, {}
    for f in COMPANIES[code].fields:
        value = str((given or {}).get(f.key) or f.default).strip()
        if not value:
            if f.required:
                problems[f.key] = f"{f.label}: this is needed."
        elif value not in f.choices if f.choices else not re.fullmatch(f.pattern, value):
            problems[f.key] = f"{f.label}: {f.problem}"
        else:
            clean[f.key] = value
    if not problems and code == "fast2sms" and len(clean) == 1:
        problems["sender"] = "Fill both the Sender ID and the DLT message ID, or leave both empty."
    if not problems and code == "other":
        try:
            names = detail_lines(clean["details"])
            if not any("{message}" in v for _, v in names) or not any("{mobile}" in v or "{mobile10}" in v for _, v in names):
                raise NotSent("Details: use {message} and {mobile} in them.")
            public_address(clean["url"])
        except NotSent as problem:
            problems["details"] = str(problem)
    return clean, problems


def same_account(code, old, new):
    return all((old or {}).get(f.key) == new.get(f.key) for f in COMPANIES[code].fields if f.account)


def companies():
    """The list for the settings screen."""
    return [{"code": code, "name": c.name, "secret": c.secret, "note": c.note, "fields": [
        {"key": f.key, "label": f.label, "hint": f.hint, "required": f.required, "choices": f.choices, "default": f.default, "lines": f.lines}
        for f in c.fields]} for code, c in COMPANIES.items()]


def sms_account(school=None) -> Optional[tuple]:
    """(company code, secret, options): the school's own SMS account, else the platform's Twilio, else None."""
    from apps.settings.models import SchoolSMSSettings

    own = SchoolSMSSettings.objects.filter(school=school, is_active=True).first() if school else None
    if own:
        return (own.provider, own.auth_token, own.options) if own.auth_token and own.provider in COMPANIES else None
    sid, token, sender = (os.getenv(n, "").strip() for n in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"))
    return ("twilio", token, {"account_sid": sid, "sender": sender}) if sid and token and sender else None


def send_sms(to_phone, message, school=None):
    """(status, company code, error), where status is "sent", "failed" or "skipped"."""
    account = sms_account(school)
    if account is None:
        return ("skipped", "", "SMS is not set up. Add the account in Settings > Email & SMS.")
    code, secret, options = account
    mobile = international(to_phone)
    if not 8 <= len(mobile) <= 15:
        return ("failed", code, "The mobile number is not valid.")
    try:
        COMPANIES[code].send(options, secret, mobile, message)
        return ("sent", code, "")
    except NotSent as refused:
        error = str(refused)
        for form in (secret, quote(secret, safe=""), quote_plus(secret)):
            error = error.replace(form, "***")
        return ("failed", code, error)
    except requests.RequestException:
        # The exception text holds the web address, which can hold the password.
        return ("failed", code, f"Could not reach {COMPANIES[code].name}. Try again in a few minutes.")
