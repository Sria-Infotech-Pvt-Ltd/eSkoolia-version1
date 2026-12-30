from rest_framework import serializers

from apps.students.lookup import class_of

from .models import CallQueueEntry


class CallQueueEntrySerializer(serializers.ModelSerializer):
    sourceLink = serializers.CharField(source='source_link', required=False, allow_blank=True)
    isEmergency = serializers.BooleanField(source='is_emergency', required=False)
    # `markDone()` on the frontend PATCHes {called: true} — accept it as a
    # write-only alias for `done` so the frontend doesn't need to change.
    called = serializers.BooleanField(source='done', required=False, write_only=True)
    student_name = serializers.SerializerMethodField()

    class Meta:
        model = CallQueueEntry
        fields = [
            'id', 'name', 'student', 'student_name', 'role', 'reason', 'phone', 'urgency',
            'sourceLink', 'isEmergency', 'notes', 'done', 'called', 'created_at',
        ]
        read_only_fields = ['id', 'created_at']

    def get_student_name(self, call):
        """The student with the class, as they are now."""
        student = call.student
        return f"{student.first_name} {student.last_name}".strip() + (f", {class_of(student)}" if class_of(student) else "") if student else ""

    def validate_student(self, student):
        if student and student.school_id != self.context["request"].user.school_id:
            raise serializers.ValidationError("Choose a student of this school.")
        return student
