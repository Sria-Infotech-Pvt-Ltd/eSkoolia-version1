"""Updates a teacher shares with one class. Views check which classes the person may use before calling these."""
from django.db.models import Q
from rest_framework import serializers

from .models import ClassUpdate


class ClassUpdateSerializer(serializers.ModelSerializer):
    class_id = serializers.IntegerField(source="school_class_id")
    section_id = serializers.IntegerField()

    class Meta:
        model = ClassUpdate
        fields = ["class_id", "section_id", "kind", "title", "message"]

    def validate(self, attrs):
        attrs["class_id"] = attrs["school_class_id"]
        return attrs

    def create(self, validated_data):
        validated_data.pop("class_id")
        return ClassUpdate.objects.create(**validated_data)


def as_row(update, reader=None):
    author = update.created_by
    return {
        "id": update.pk,
        "kind": update.kind,
        "kind_label": update.get_kind_display(),
        "title": update.title,
        "message": update.message,
        "class_name": f"{update.school_class.name} {update.section.name}",
        "teacher": (author.get_full_name() or author.username) if author else "",
        "created_at": update.created_at.isoformat(),
        "is_mine": bool(reader and update.created_by_id == reader.pk),
    }


def updates_for(school_id, sections, reader=None):
    wanted = Q(pk__in=[])
    for class_id, section_id in sections:
        wanted |= Q(school_class_id=class_id, section_id=section_id)
    rows = ClassUpdate.objects.filter(wanted, school_id=school_id).select_related("school_class", "section", "created_by")
    return [as_row(u, reader) for u in rows[:100]]
