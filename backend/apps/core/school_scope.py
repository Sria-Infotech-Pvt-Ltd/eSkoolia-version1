"""Reject related records that belong to another school."""
from django.db import models
from rest_framework import serializers


def owner_school_id(obj):
    """School of a record: its own `school`, else the school of the record it hangs from. None = shared by all."""
    names = {f.name: f for f in obj._meta.concrete_fields}
    if "school" in names:
        return obj.school_id
    for name, field in names.items():
        if field.is_relation and field.related_model and any(
            f.name == "school" for f in field.related_model._meta.concrete_fields
        ) and field.related_model._meta.label != "users.User":
            parent = getattr(obj, name)
            if parent is not None:
                return parent.school_id
    return None


class SameSchoolMixin:
    """Put first in a serializer's bases. Checks every related record sent in the request."""

    def validate(self, attrs):
        attrs = super().validate(attrs)
        user = getattr(self.context.get("request"), "user", None)
        if user is None:
            return attrs
        for name, value in attrs.items():
            for item in value if isinstance(value, (list, tuple)) else [value]:
                if isinstance(item, models.Model) and item._meta.label != "tenancy.School":
                    owner = owner_school_id(item)
                    if owner is not None and owner != user.school_id:
                        raise serializers.ValidationError({name: "Record not found."})
        return attrs
