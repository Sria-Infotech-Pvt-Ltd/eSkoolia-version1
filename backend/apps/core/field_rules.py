"""Field checks shared by the add and edit forms, so both follow the same rule."""
import re

from rest_framework import serializers

MOBILE_ERROR = "Enter a 10-digit mobile number starting with 6, 7, 8 or 9."


def normalize_mobile(value):
    """Strip spaces, hyphens and an Indian country code. Anything else is returned as typed."""
    phone = re.sub(r"[\s-]", "", str(value or ""))
    if phone.startswith("+91"):
        return phone[3:]
    return phone[2:] if re.fullmatch(r"91\d{10}", phone) else phone


def is_mobile(value):
    return bool(re.fullmatch(r"[6-9]\d{9}", value))


class FieldRulesMixin:
    """
    Put first in a serializer's bases and list the fields to check:

    - `not_negative_fields`: numbers that cannot be below zero.
    - `mobile_fields`: Indian mobile numbers, saved without spaces or +91. Blank is allowed.

    Runs on add and on edit. A value the record already has is left alone, so
    saving one detail does not fail over an older value nobody touched.
    """

    not_negative_fields: tuple = ()
    mobile_fields: tuple = ()

    def _is_unchanged(self, name, value):
        return self.instance is not None and getattr(self.instance, name, None) == value

    def to_internal_value(self, data):
        attrs = super().to_internal_value(data)
        errors = {}
        for name in self.not_negative_fields:
            value = attrs.get(name)
            if value is not None and value < 0 and not self._is_unchanged(name, value):
                errors[name] = ["This cannot be less than 0."]
        for name in self.mobile_fields:
            value = attrs.get(name)
            if not value or self._is_unchanged(name, value):
                continue
            attrs[name] = normalize_mobile(value)
            if not is_mobile(attrs[name]):
                errors[name] = [MOBILE_ERROR]
        if errors:
            raise serializers.ValidationError(errors)
        return attrs
