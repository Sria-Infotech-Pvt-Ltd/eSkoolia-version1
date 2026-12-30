import re
from datetime import timedelta
from rest_framework import serializers
from django.db import models
from django.utils import timezone
from decimal import Decimal
from .models import FeesGroup, FeesType, FeeAssignment, Payment, TermSettings, FeeSchedule, ConcessionRule, LateFeeRule, PaymentReconciliation, DueInteraction
from .naming import FeeNamer
from .services import SCHOOL_TZ
from apps.core.field_rules import FieldRulesMixin
from apps.core.models import Class, AcademicYear

class FeesGroupSerializer(serializers.ModelSerializer):
    applicable_classes = serializers.PrimaryKeyRelatedField(
        queryset=Class.objects.all(),
        many=True,
        required=False,
    )
    class Meta:
        model = FeesGroup
        fields = ['id', 'academic_year', 'name', 'description', 'applicable_classes', 'is_active', 'created_at', 'created_by']
        read_only_fields = ['created_at', 'created_by']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)
            self.fields['applicable_classes'].queryset = Class.objects.filter(school_id=school_id)

    def validate_applicable_classes(self, value):
        if value is None:
            return value
        if len(value) == 0:
            raise serializers.ValidationError("Please select at least one applicable class.")
        return value

    def validate(self, attrs):
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)
        if school_id and academic_year and academic_year.school_id != school_id:
            raise serializers.ValidationError({'academic_year': 'Academic year not found.'})

        classes = attrs.get('applicable_classes')
        if school_id and classes is not None:
            bad = [c.id for c in classes if c.school_id != school_id]
            if bad:
                raise serializers.ValidationError({'applicable_classes': 'One or more classes do not belong to this school.'})
        return attrs

class FeesTypeSerializer(FieldRulesMixin, serializers.ModelSerializer):
    not_negative_fields = ("amount",)

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True, required=False)
    taxable = serializers.CharField()
    default_structure = serializers.CharField()
    status = serializers.CharField()

    STRUCTURE_INPUT_MAP = {
        'monthly': 'monthly',
        'quarterly': 'quarterly',
        'term-wise': 'term_wise',
        'term_wise': 'term_wise',
        'yearly': 'yearly',
        'custom': 'custom',
    }
    STRUCTURE_OUTPUT_MAP = {
        'monthly': 'Monthly',
        'quarterly': 'Quarterly',
        'term_wise': 'Term-wise',
        'yearly': 'Yearly',
        'custom': 'Custom',
    }

    class Meta:
        model = FeesType
        fields = [
            'id',
            'academic_year',
            'fees_group',
            'name',
            'gl_code',
            'taxable',
            'default_structure',
            'status',
            'amount',
            'description',
            'is_active',
            'created_at',
            'updated_at',
            'created_by',
        ]
        read_only_fields = ['created_at', 'updated_at', 'created_by']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)
            self.fields['fees_group'].queryset = FeesGroup.objects.filter(academic_year__school_id=school_id)

    def _same_year(self):
        """The school's other fee types of this year: names and codes repeat from year to year, not within one."""
        school_id = getattr(getattr(self.context.get('request'), 'user', None), 'school_id', None)
        queryset = FeesType.objects.filter(is_deleted=False)
        if school_id:
            queryset = queryset.filter(academic_year__school_id=school_id)
        year = (getattr(self, 'initial_data', None) or {}).get('academic_year') or getattr(self.instance, 'academic_year_id', None)
        return queryset.filter(academic_year_id=year) if str(year or '').isdigit() else queryset.filter(academic_year__is_current=True)

    def validate_name(self, value):
        cleaned = (value or '').strip()
        if len(cleaned) < 3:
            raise serializers.ValidationError('must be at least 3 characters long.')
        if len(cleaned) > 100:
            raise serializers.ValidationError('must be at most 100 characters long.')

        queryset = self._same_year().filter(name__iexact=cleaned)
        if self.instance:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            raise serializers.ValidationError('must be unique.')
        return cleaned

    def validate_gl_code(self, value):
        code = (value or '').strip().upper()
        if not code:
            raise serializers.ValidationError('GL Code is required.')
        if not re.match(r'^[0-9]{4}-[A-Z0-9]+$', code):
            raise serializers.ValidationError('Invalid GL Code format. Use XXXX-CODE (e.g., 4001-TUITION).')

        queryset = self._same_year().filter(gl_code=code)
        if self.instance:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            raise serializers.ValidationError('A Fee Type with this GL Code already exists.')

        account_number = code.split('-')[0]
        account_qs = self._same_year().filter(gl_code__startswith=f'{account_number}-')
        if self.instance:
            account_qs = account_qs.exclude(pk=self.instance.pk)
        if account_qs.exists():
            raise serializers.ValidationError(
                f'Account number {account_number} is already used by another Fee Type. Use a unique account number.'
            )
        return code

    def validate_taxable(self, value):
        normalized = (value or '').strip().lower()
        if normalized not in {'yes', 'no'}:
            raise serializers.ValidationError('must be Yes or No.')
        return normalized

    def validate_default_structure(self, value):
        normalized = self.STRUCTURE_INPUT_MAP.get((value or '').strip().lower())
        if not normalized:
            raise serializers.ValidationError('must be one of Monthly, Quarterly, Term-wise, Yearly, Custom.')
        return normalized

    def validate_status(self, value):
        normalized = (value or '').strip().lower()
        if normalized not in {'active', 'inactive'}:
            raise serializers.ValidationError('must be Active or Inactive.')
        return normalized

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        school_id = getattr(user, 'school_id', None)

        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)
        if school_id and academic_year and academic_year.school_id != school_id:
            raise serializers.ValidationError({'academic_year': 'Academic year not found.'})
        if not academic_year:
            if school_id:
                academic_year = AcademicYear.objects.filter(school_id=school_id, is_current=True).first() or AcademicYear.objects.filter(school_id=school_id).first()
                if academic_year:
                    attrs['academic_year'] = academic_year
            if not attrs.get('academic_year'):
                raise serializers.ValidationError({'academic_year': ['is required.']})

        fees_group = attrs.get('fees_group') or getattr(self.instance, 'fees_group', None)
        if school_id and fees_group and fees_group.academic_year.school_id != school_id:
            raise serializers.ValidationError({'fees_group': 'Fee group not found.'})
        if fees_group and academic_year and fees_group.academic_year_id != academic_year.id:
            raise serializers.ValidationError({'fees_group': 'Fee group must belong to the selected academic year.'})
        if not fees_group and attrs.get('academic_year'):
            default_group, _ = FeesGroup.objects.get_or_create(
                academic_year=attrs['academic_year'],
                name='General',
                defaults={'created_by': user},
            )
            attrs['fees_group'] = default_group

        if 'status' in attrs:
            attrs['is_active'] = attrs['status'] == 'active'

        if 'amount' not in attrs and not self.instance:
            attrs['amount'] = Decimal('0.00')

        name = attrs.get('name')
        fees_group = attrs.get('fees_group')
        if name and fees_group:
            qs = FeesType.objects.filter(is_deleted=False, fees_group=fees_group, name__iexact=name.strip())
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                group_name = fees_group.name
                raise serializers.ValidationError({
                    'name': f"A Fee Type named '{name}' already exists in the '{group_name}' group."
                })

        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['taxable'] = 'Yes' if instance.taxable == 'yes' else 'No'
        data['default_structure'] = self.STRUCTURE_OUTPUT_MAP.get(instance.default_structure, instance.default_structure)
        data['status'] = 'Active' if instance.status == 'active' else 'Inactive'
        return data

class FeeAssignmentSerializer(FieldRulesMixin, serializers.ModelSerializer):
    not_negative_fields = ("amount", "discount_amount", "concession_amount",)

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    discount_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    concession_amount = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        coerce_to_string=True,
        required=False,
        default=Decimal('0.00'),
    )
    status = serializers.CharField(read_only=True)
    total_paid = serializers.SerializerMethodField()
    net_due = serializers.SerializerMethodField()
    fees_type_name = serializers.CharField(source='fees_type.name', read_only=True)
    fee_label = serializers.SerializerMethodField(help_text="The fee and its term, month or year.")

    class Meta:
        model = FeeAssignment
        fields = [
            'id', 'academic_year', 'student', 'fees_type', 'fees_type_name', 'fee_label', 'due_date',
            'amount', 'discount_amount', 'concession_amount',
            'status', 'total_paid', 'net_due',
            'created_at', 'created_by'
        ]
        read_only_fields = ['created_at', 'created_by', 'status', 'total_paid', 'net_due', 'fees_type_name']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)
            self.fields['student'].queryset = self.fields['student'].queryset.filter(school_id=school_id)
            self.fields['fees_type'].queryset = self.fields['fees_type'].queryset.filter(academic_year__school_id=school_id)

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if user is not None:
            school_id = getattr(user, 'school_id', None)
            academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)
            student = attrs.get('student') or getattr(self.instance, 'student', None)
            fees_type = attrs.get('fees_type') or getattr(self.instance, 'fees_type', None)
            if academic_year is not None and academic_year.school_id != school_id:
                raise serializers.ValidationError({'academic_year': 'Academic year not found.'})
            if student is not None and student.school_id != school_id:
                raise serializers.ValidationError({'student': 'Student not found.'})
            if fees_type is not None and fees_type.academic_year.school_id != school_id:
                raise serializers.ValidationError({'fees_type': 'Fee type not found.'})

        money = {
            name: attrs[name] if name in attrs else getattr(self.instance, name, None) or Decimal('0.00')
            for name in ('amount', 'discount_amount', 'concession_amount')
        }
        changed = self.instance is None or any(value != getattr(self.instance, name) for name, value in money.items())
        if changed and money['discount_amount'] + money['concession_amount'] > money['amount']:
            raise serializers.ValidationError({'discount_amount': 'Discount and concession together cannot be more than the fee amount.'})
        return attrs

    def get_fee_label(self, obj):
        # One namer for the whole list, so each year's terms are read once.
        if not hasattr(self, '_name_fee'):
            self._name_fee = FeeNamer()
        return self._name_fee(obj)

    def get_total_paid(self, obj):
        # Use prefetch cache when available to avoid N+1 queries
        if hasattr(obj, '_prefetched_objects_cache') and 'payments' in obj._prefetched_objects_cache:
            paid = sum(p.amount_paid for p in obj.payments.all() if p.status == 'posted')
        else:
            paid = obj.payments.filter(status='posted').aggregate(total=models.Sum('amount_paid'))['total'] or Decimal('0.00')
        return str(paid)

    def get_net_due(self, obj):
        net_amount = obj.amount - obj.discount_amount - obj.concession_amount
        if hasattr(obj, '_prefetched_objects_cache') and 'payments' in obj._prefetched_objects_cache:
            paid = sum(p.amount_paid for p in obj.payments.all() if p.status == 'posted')
        else:
            paid = obj.payments.filter(status='posted').aggregate(total=models.Sum('amount_paid'))['total'] or Decimal('0.00')
        due = net_amount - paid
        return str(due)


class PaymentSerializer(serializers.ModelSerializer):
    REFERENCE_NAMES = {'cheque': 'cheque number', 'bank': 'bank reference (UTR)', 'online': 'transaction number'}

    amount_paid = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    # A time without a zone is what the cashier's clock shows, so it is Indian time.
    paid_at = serializers.DateTimeField(default_timezone=SCHOOL_TZ)
    student_name = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = [
            'id', 'assignment', 'student', 'student_name', 'paid_for', 'amount_paid', 'method', 'status',
            'paid_at', 'transaction_reference', 'note',
            'collected_by', 'created_at'
        ]
        # student is derived from assignment.student by the service layer.
        # status is computed from payment method by the service layer.
        # paid_for is worked out from the fee by the service layer.
        # Never let the client override these — it would break FeeService.post_payment().
        read_only_fields = ['student', 'paid_for', 'status', 'collected_by', 'created_at']

    def get_student_name(self, payment):
        return f'{payment.student.first_name} {payment.student.last_name or ""}'.strip()

    def validate_amount_paid(self, value):
        if value <= 0:
            raise serializers.ValidationError('Enter an amount greater than 0.')
        return value

    def validate_paid_at(self, value):
        if value > timezone.now() + timedelta(minutes=10):
            raise serializers.ValidationError('The payment date cannot be in the future.')
        return value

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['assignment'].queryset = self.fields['assignment'].queryset.filter(academic_year__school_id=school_id)

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if user is not None:
            school_id = getattr(user, 'school_id', None)
            assignment = attrs.get('assignment') or getattr(self.instance, 'assignment', None)
            if assignment is not None and assignment.student.school_id != school_id:
                raise serializers.ValidationError({'assignment': 'Fee assignment not found.'})
        needed = self.REFERENCE_NAMES.get(attrs.get('method'))
        if needed and not (attrs.get('transaction_reference') or '').strip():
            raise serializers.ValidationError({'transaction_reference': f'Enter the {needed}.'})
        return attrs

class TermSettingsSerializer(serializers.ModelSerializer):
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)

    class Meta:
        model = TermSettings
        fields = [
            'id',
            'academic_year',
            'academic_year_name',
            'term_number',
            'term_name',
            'start_date',
            'end_date',
            'default_due_date',
            'created_at',
            'updated_at',
            'created_by',
        ]
        read_only_fields = ['created_at', 'updated_at', 'created_by']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)

    def validate_term_name(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('Term name is required.')
        if len(cleaned) < 2:
            raise serializers.ValidationError('Term name must be at least 2 characters.')
        if len(cleaned) > 100:
            raise serializers.ValidationError('Term name must be at most 100 characters.')
        return cleaned

    def validate(self, attrs):
        start_date = attrs.get('start_date')
        end_date = attrs.get('end_date')
        default_due_date = attrs.get('default_due_date')
        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)

        if start_date and end_date and start_date > end_date:
            raise serializers.ValidationError({'start_date': 'Start date must be before end date.'})

        if academic_year and default_due_date:
            if not (academic_year.start_date <= default_due_date <= academic_year.end_date):
                raise serializers.ValidationError({
                    'default_due_date': 'Due date must fall within the academic year range.'
                })

        return attrs

class FeeScheduleSerializer(serializers.ModelSerializer):
    fee_group_name = serializers.CharField(source='fee_group.name', read_only=True)
    fee_type_name = serializers.CharField(source='fee_type.name', read_only=True)
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    collection_frequency = serializers.CharField()
    status = serializers.CharField()
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    FREQUENCY_INPUT_MAP = {
        'monthly': 'monthly',
        'quarterly': 'quarterly',
        'term-wise': 'term_wise',
        'term_wise': 'term_wise',
        'half-yearly': 'half_yearly',
        'half_yearly': 'half_yearly',
        'yearly': 'yearly',
        'one-time': 'one_time',
        'one_time': 'one_time',
        'custom': 'custom',
    }
    FREQUENCY_OUTPUT_MAP = {
        'monthly': 'Monthly',
        'quarterly': 'Quarterly',
        'term_wise': 'Term-wise',
        'half_yearly': 'Half-Yearly',
        'yearly': 'Yearly',
        'one_time': 'One-Time',
        'custom': 'Custom',
    }

    class Meta:
        model = FeeSchedule
        fields = [
            'id',
            'academic_year',
            'academic_year_name',
            'fee_group',
            'fee_group_name',
            'fee_type',
            'fee_type_name',
            'amount',
            'collection_frequency',
            'due_date',
            'late_fee_applicable',
            'grace_period',
            'late_fee_rule',
            'term_breakdown',
            'status',
            'description',
            'created_at',
            'updated_at',
            'created_by',
        ]
        read_only_fields = ['created_at', 'updated_at', 'created_by']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)
            self.fields['fee_group'].queryset = FeesGroup.objects.filter(academic_year__school_id=school_id)
            self.fields['fee_type'].queryset = FeesType.objects.filter(academic_year__school_id=school_id, is_deleted=False)

    def validate_amount(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError('Amount must be greater than 0.')
        return value

    def validate_collection_frequency(self, value):
        normalized = self.FREQUENCY_INPUT_MAP.get((value or '').strip().lower())
        if not normalized:
            raise serializers.ValidationError(
                'Collection frequency must be one of: Monthly, Quarterly, Term-wise, Half-Yearly, Yearly, One-Time, Custom.'
            )
        return normalized

    def validate_status(self, value):
        normalized = (value or '').strip().lower()
        if normalized not in {'active', 'inactive'}:
            raise serializers.ValidationError('Status must be Active or Inactive.')
        return normalized

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        school_id = getattr(user, 'school_id', None)

        # Fall back to the existing instance on partial (PATCH) updates, where
        # unchanged relations like academic_year are not re-sent by the client.
        fee_group = attrs.get('fee_group') or getattr(self.instance, 'fee_group', None) if 'fee_group' in attrs or not self.instance else getattr(self.instance, 'fee_group', None)
        fee_type = attrs.get('fee_type') or getattr(self.instance, 'fee_type', None)
        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)

        if not fee_type:
            raise serializers.ValidationError({'fee_type': 'Fee type is required.'})
        if not academic_year:
            raise serializers.ValidationError({'academic_year': 'Academic year is required.'})
        if school_id and academic_year.school_id != school_id:
            raise serializers.ValidationError({'academic_year': 'Academic year not found.'})
        if school_id and fee_type.academic_year.school_id != school_id:
            raise serializers.ValidationError({'fee_type': 'Fee type not found.'})
        if fee_type.academic_year_id != academic_year.id:
            raise serializers.ValidationError({'fee_type': 'Fee type must belong to the selected academic year.'})
        if fee_group is not None and fee_group.academic_year_id != academic_year.id:
            raise serializers.ValidationError({'fee_group': 'Fee group must belong to the selected academic year.'})

        # Build query for duplicate check - fee_group is now optional
        qs = FeeSchedule.objects.filter(is_deleted=False, academic_year=academic_year, fee_type=fee_type)
        if fee_group is not None:
            qs = qs.filter(fee_group=fee_group)
        else:
            qs = qs.filter(fee_group__isnull=True)
        
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError({
                'fee_type': 'This fee schedule already exists for the selected fee type.'
            })

        if 'status' in attrs:
            attrs['status'] = attrs['status'].lower()

        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['collection_frequency'] = self.FREQUENCY_OUTPUT_MAP.get(instance.collection_frequency, instance.collection_frequency)
        data['status'] = 'Active' if instance.status == 'active' else 'Inactive'
        data['amount'] = str(instance.amount)
        return data


class DueInteractionSerializer(FieldRulesMixin, serializers.ModelSerializer):
    not_negative_fields = ("agreed_amount",)

    created_by_name = serializers.CharField(source='created_by.get_full_name', read_only=True)

    def validate(self, attrs):
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        student = attrs.get('student') or getattr(self.instance, 'student', None)
        if school_id and student and student.school_id != school_id:
            raise serializers.ValidationError({'student': 'Student not found.'})
        return attrs

    class Meta:
        model = DueInteraction
        fields = [
            'id', 'student', 'interaction_type', 'note',
            'agreed_amount', 'agreed_date', 'is_resolved',
            'created_by', 'created_by_name', 'created_at',
        ]
        read_only_fields = ['id', 'created_by', 'created_by_name', 'created_at']


class _CurrentYearScopedMixin:
    """Shared validate() that auto-assigns the school's current academic year
    on create, keeps the existing one on partial (PATCH) updates, and enforces
    a friendly per-year unique name (the DB has unique_together(academic_year, name))."""

    def validate(self, attrs):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        school_id = getattr(user, 'school_id', None)

        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)
        if school_id and academic_year and academic_year.school_id != school_id:
            raise serializers.ValidationError({'academic_year': 'Academic year not found.'})
        if not academic_year and school_id:
            academic_year = (
                AcademicYear.objects.filter(school_id=school_id, is_current=True).first()
                or AcademicYear.objects.filter(school_id=school_id).first()
            )
            if academic_year:
                attrs['academic_year'] = academic_year
        academic_year = attrs.get('academic_year') or getattr(self.instance, 'academic_year', None)
        if not academic_year:
            raise serializers.ValidationError({'academic_year': 'Academic year is required.'})

        if 'status' in attrs:
            attrs['status'] = (attrs['status'] or 'active').strip().lower()

        name = attrs.get('name') or getattr(self.instance, 'name', None)
        if name:
            qs = self.Meta.model.objects.filter(
                academic_year=academic_year, name__iexact=name.strip(), is_deleted=False
            )
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {'name': 'A rule with this name already exists for the academic year.'}
                )

        return attrs


class ConcessionRuleSerializer(_CurrentYearScopedMixin, serializers.ModelSerializer):
    academic_year = serializers.PrimaryKeyRelatedField(queryset=AcademicYear.objects.all(), required=False)
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    status = serializers.CharField(required=False)
    discount_percentage = serializers.DecimalField(max_digits=5, decimal_places=2, coerce_to_string=True, required=False)

    class Meta:
        model = ConcessionRule
        fields = [
            'id', 'academic_year', 'academic_year_name', 'name', 'applies_to',
            'discount_percentage', 'status', 'created_at', 'updated_at', 'created_by',
        ]
        read_only_fields = ['created_at', 'updated_at', 'created_by']
        validators = []  # disable auto unique_together validator; handled in validate()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)

    def validate_name(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('Rule name is required.')
        if len(cleaned) > 120:
            raise serializers.ValidationError('Rule name must be at most 120 characters.')
        return cleaned

    def validate_status(self, value):
        normalized = (value or 'active').strip().lower()
        if normalized not in {'active', 'inactive'}:
            raise serializers.ValidationError('Status must be Active or Inactive.')
        return normalized

    def validate_discount_percentage(self, value):
        if value is None:
            return value
        if value < 0 or value > 100:
            raise serializers.ValidationError('Discount must be between 0 and 100.')
        return value

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['status'] = 'Active' if instance.status == 'active' else 'Inactive'
        data['discount_percentage'] = str(instance.discount_percentage)
        return data


class LateFeeRuleSerializer(FieldRulesMixin, _CurrentYearScopedMixin, serializers.ModelSerializer):
    not_negative_fields = ("cap_amount",)

    academic_year = serializers.PrimaryKeyRelatedField(queryset=AcademicYear.objects.all(), required=False)
    academic_year_name = serializers.CharField(source='academic_year.name', read_only=True)
    status = serializers.CharField(required=False)
    cap_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True, required=False, allow_null=True)

    class Meta:
        model = LateFeeRule
        fields = [
            'id', 'academic_year', 'academic_year_name', 'name', 'grace_period_days',
            'penalty_rule', 'cap_amount', 'status', 'created_at', 'updated_at', 'created_by',
        ]
        read_only_fields = ['created_at', 'updated_at', 'created_by']
        validators = []  # disable auto unique_together validator; handled in validate()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        school_id = getattr(getattr(request, 'user', None), 'school_id', None)
        if school_id:
            self.fields['academic_year'].queryset = AcademicYear.objects.filter(school_id=school_id)

    def validate_name(self, value):
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('Rule name is required.')
        if len(cleaned) > 120:
            raise serializers.ValidationError('Rule name must be at most 120 characters.')
        return cleaned

    def validate_status(self, value):
        normalized = (value or 'active').strip().lower()
        if normalized not in {'active', 'inactive'}:
            raise serializers.ValidationError('Status must be Active or Inactive.')
        return normalized

    def validate_grace_period_days(self, value):
        if value is None:
            return 0
        if value < 0:
            raise serializers.ValidationError('Grace period cannot be negative.')
        return value

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['status'] = 'Active' if instance.status == 'active' else 'Inactive'
        data['cap_amount'] = str(instance.cap_amount) if instance.cap_amount is not None else None
        return data


class PaymentReconciliationSerializer(FieldRulesMixin, serializers.ModelSerializer):
    not_negative_fields = ("amount",)

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    class Meta:
        model = PaymentReconciliation
        fields = [
            'id', 'reference', 'amount', 'method', 'date',
            'status', 'match_note', 'score', 'notes', 'created_at',
        ]
        read_only_fields = ['created_at']
