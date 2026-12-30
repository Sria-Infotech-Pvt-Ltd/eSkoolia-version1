from datetime import date, datetime, time, timedelta
from decimal import ROUND_DOWN, Decimal
from zoneinfo import ZoneInfo

from django.db import models, transaction
from django.db.models.functions import Coalesce
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AbstractBaseUser
from django.utils import timezone

from .models import FeeAssignment, FeeSchedule, Payment, LedgerEntry, AuditEvent, FeesType, FeesGroup
from .naming import FeeNamer
from apps.students.models import Student

User = get_user_model()

class FeeServiceError(Exception):
    """Custom exception for fee service errors."""
    pass

# Money the school has taken: settled, or still being cleared by the bank.
COUNTED_PAYMENT_STATUSES = ("posted", "pending_clearance", "pending_reconciliation", "pending_verification")
PENDING_PAYMENT_STATUSES = COUNTED_PAYMENT_STATUSES[1:]

# The server clock is UTC; a school's "today" is the Indian calendar day.
SCHOOL_TZ = ZoneInfo("Asia/Kolkata")


def split_amount(amount, weights):
    """Shares an amount in the given proportions. The last share takes the leftover paise, so they add up exactly."""
    whole = sum(weights, Decimal("0"))
    if not weights:
        return []
    shares = [(amount * weight / whole).quantize(Decimal("0.01"), ROUND_DOWN) if whole else Decimal("0.00") for weight in weights]
    shares[-1] += amount - sum(shares)
    return shares


def instalments_of(schedule):
    """The (amount, due date) of every month or term of a fee schedule; empty when it is paid at once."""
    try:
        return [
            (Decimal(str(term.get("amount") or 0)), date.fromisoformat(str(term["due_date"])[:10]) if term.get("due_date") else None)
            for term in schedule.term_breakdown or []
        ]
    except (ArithmeticError, AttributeError, ValueError):
        return []


def schedule_total(schedule):
    """What a schedule collects in the year. Some schedules keep only one term's amount in `amount`."""
    return sum((amount for amount, _day in instalments_of(schedule)), Decimal("0")) or schedule.amount


def school_today():
    return timezone.now().astimezone(SCHOOL_TZ).date()


def overdue_fees(school_id, today=None):
    """Every fee of the school past its due date with money still owed: `total_posted` is paid, `net_due_val` is owed."""
    money = models.DecimalField(max_digits=12, decimal_places=2)
    posted = (
        Payment.objects.filter(assignment=models.OuterRef("pk"), status="posted").order_by()
        .values("assignment").annotate(s=models.Sum("amount_paid")).values("s")
    )
    net = models.F("amount") - models.F("discount_amount") - models.F("concession_amount")
    return (
        FeeAssignment.objects.filter(student__school_id=school_id, due_date__lt=today or school_today())
        .annotate(total_posted=Coalesce(models.Subquery(posted), Decimal("0.00")))
        .annotate(net_due_val=models.ExpressionWrapper(net - models.F("total_posted"), output_field=money))
        .filter(net_due_val__gt=0)
        .select_related("student", "fees_type", "student__current_class")
    )


def paid_between(start, end) -> models.Q:
    """Payments taken from the start of `start` to the end of `end`, in Indian time."""
    query = models.Q()
    if start:
        query &= models.Q(paid_at__gte=datetime.combine(start, time.min, SCHOOL_TZ))
    if end:
        query &= models.Q(paid_at__lt=datetime.combine(end + timedelta(days=1), time.min, SCHOOL_TZ))
    return query


def total(queryset, field: str = "amount") -> Decimal:
    """The exact sum, to the paisa."""
    return (queryset.aggregate(total=models.Sum(field))["total"] or Decimal("0.00")).quantize(Decimal("0.01"))


def rupees(amount: Decimal) -> str:
    return f"Rs. {amount:,.2f}"


class FeeService:
    """
    Encapsulates business logic for the fees module.
    All database-mutating functions are decorated with @transaction.atomic.
    """

    @staticmethod
    def _create_ledger_entry(
        student: Student,
        entry_type: str,
        amount: Decimal,
        created_by: AbstractBaseUser,
        assignment: FeeAssignment | None = None,
        payment: Payment | None = None,
        notes: str = ""
    ) -> LedgerEntry:
        """Private helper to create a ledger entry."""
        if not isinstance(amount, Decimal):
            raise FeeServiceError("Amount for ledger entry must be a Decimal.")
        
        entry = LedgerEntry.objects.create(
            student=student,
            assignment=assignment,
            payment=payment,
            entry_type=entry_type,
            amount=amount,
            created_by=created_by,
            notes=notes,
        )
        return entry

    @staticmethod
    def _create_audit_event(
        user: AbstractBaseUser,
        event_type: str,
        instance,
        reason: str = ""
    ) -> AuditEvent:
        """Private helper to create an audit event."""
        event = AuditEvent.objects.create(
            user=user,
            event_type=event_type,
            content_object=instance,
            reason=reason,
        )
        return event

    @staticmethod
    @transaction.atomic
    def assign_in_instalments(*, academic_year, student, fees_type, due_date, amount, discount_amount,
                              concession_amount=Decimal("0.00"), created_by, reason="") -> list[FeeAssignment]:
        """
        Assigns a fee the way its schedule collects it: one charge per month or term, each with its own
        due date. A fee without such a schedule is charged once.
        """
        schedule = (
            FeeSchedule.objects.filter(fee_type=fees_type, academic_year=academic_year, is_deleted=False, status="active")
            .order_by("pk").first()
        )
        parts = instalments_of(schedule) if schedule else []
        parts = [part for part in parts if part[0] > 0]
        if len(parts) < 2 or any(day is None for _amount, day in parts):
            parts = [(amount, due_date)]
        weights = [part for part, _day in parts]
        rows = zip(
            split_amount(amount, weights), split_amount(discount_amount, weights), split_amount(concession_amount, weights),
            (day for _amount, day in parts),
        )
        return [
            FeeService.assign_fees(
                student=student, fees_type=fees_type, due_date=day, amount=charge, discount_amount=discount,
                concession_amount=concession, created_by=created_by, academic_year=academic_year, reason=reason,
            )
            for charge, discount, concession, day in rows
        ]

    @staticmethod
    @transaction.atomic
    def assign_fees(
        *,
        student: Student,
        fees_type: FeesType,
        due_date,
        amount: Decimal,
        discount_amount: Decimal,
        concession_amount: Decimal = Decimal('0.00'),
        created_by: AbstractBaseUser,
        academic_year,
        reason: str = "",
    ) -> FeeAssignment:
        """
        Assigns a fee to a student, creating the charge and concession ledger entries.
        """
        assignment = FeeAssignment.objects.create(
            academic_year=academic_year,
            student=student,
            fees_type=fees_type,
            due_date=due_date,
            amount=amount,
            discount_amount=discount_amount,
            concession_amount=concession_amount,
            created_by=created_by,
        )

        # 1. Create the main 'charge' ledger entry for the full amount.
        FeeService._create_ledger_entry(
            student=student,
            assignment=assignment,
            entry_type='charge',
            amount=amount,
            created_by=created_by,
            notes=f"Fee assigned: {fees_type.name}"
        )

        # 2. If there's a discount, create a negative 'concession' entry.
        if discount_amount > Decimal("0.00"):
            FeeService._create_ledger_entry(
                student=student,
                assignment=assignment,
                entry_type='concession',
                amount=-discount_amount,
                created_by=created_by,
                notes="Discount at time of assignment."
            )

        # 3. If there's a concession amount, create a negative 'concession' entry.
        if concession_amount > Decimal("0.00"):
            FeeService._create_ledger_entry(
                student=student,
                assignment=assignment,
                entry_type='concession',
                amount=-concession_amount,
                created_by=created_by,
                notes="Concession at time of assignment."
            )
        
        default_reason = f"Assigned {fees_type.name} to {student}."
        FeeService._create_audit_event(
            user=created_by,
            event_type="fee.assigned",
            instance=assignment,
            reason=f"{default_reason} {reason}".strip() if reason else default_reason,
        )

        return assignment

    @staticmethod
    def _taken(assignment: FeeAssignment) -> Decimal:
        """Money already received for this fee, including what the bank is still clearing."""
        return total(assignment.payments.filter(status__in=COUNTED_PAYMENT_STATUSES), "amount_paid")

    @staticmethod
    @transaction.atomic
    def update_assignment(
        *, assignment: FeeAssignment, user: AbstractBaseUser, reason: str = "", **changes
    ) -> FeeAssignment:
        """
        Changes the amount, discount, concession or due date of an assigned fee.
        The difference goes into the ledger, and the old and new values into the audit trail.
        """
        assignment = FeeAssignment.objects.select_for_update().get(pk=assignment.pk)
        for name in ("student", "academic_year", "fees_type"):
            if name in changes and changes.pop(name).pk != getattr(assignment, f"{name}_id"):
                raise FeeServiceError("This fee belongs to another student, year or fee type. Assign a new fee instead.")

        labels = {"amount": "amount", "discount_amount": "discount", "concession_amount": "concession", "due_date": "due date"}
        done = []
        for name, label in labels.items():
            old = getattr(assignment, name)
            if name in changes and changes[name] != old:
                shown = (rupees(old), rupees(changes[name])) if isinstance(old, Decimal) else (old, changes[name])
                done.append(f"{label} {shown[0]} to {shown[1]}")
                setattr(assignment, name, changes[name])
        if not done:
            return assignment

        net = assignment.amount - assignment.discount_amount - assignment.concession_amount
        taken = FeeService._taken(assignment)
        if net < taken:
            raise FeeServiceError(f"{rupees(taken)} is already paid for this fee, so it cannot be made less than that.")
        assignment.save(update_fields=list(labels))

        # Measured against the ledger itself, so a fee edited before this rule existed is put right too.
        charged = total(assignment.ledger_entries.filter(payment__isnull=True))
        summary = f"Changed {assignment.fees_type.name} for {assignment.student}: {', '.join(done)}."
        if net != charged:
            FeeService._create_ledger_entry(
                student=assignment.student, assignment=assignment, entry_type="adjustment",
                amount=net - charged, created_by=user, notes=f"Fee changed: {', '.join(done)}. {reason}".strip(),
            )
        FeeService._create_audit_event(
            user=user, event_type="fee.updated", instance=assignment, reason=f"{summary} {reason}".strip(),
        )
        return assignment

    @staticmethod
    @transaction.atomic
    def remove_assignment(*, assignment: FeeAssignment, user: AbstractBaseUser, reason: str = "") -> None:
        """Takes back a fee nobody has paid for. Its ledger lines stay, cancelled by a new one."""
        assignment = FeeAssignment.objects.select_for_update().get(pk=assignment.pk)
        if assignment.payments.exists():
            raise FeeServiceError("This fee has payments recorded against it, so it cannot be removed.")
        student, name = assignment.student, assignment.fees_type.name
        charged = total(assignment.ledger_entries)
        if charged:
            FeeService._create_ledger_entry(
                student=student, entry_type="adjustment", amount=-charged, created_by=user,
                notes=f"Fee removed: {name}. {reason}".strip(),
            )
        assignment.ledger_entries.update(assignment=None)
        assignment.delete()
        FeeService._create_audit_event(
            user=user, event_type="fee.removed", instance=student,
            reason=f"Removed {name} ({rupees(charged)}) from {student}. {reason}".strip(),
        )

    @staticmethod
    @transaction.atomic
    def post_payment(
        *,
        assignment: FeeAssignment,
        amount_paid: Decimal,
        method: str,
        collected_by: AbstractBaseUser,
        paid_at=None,
        transaction_reference: str = "",
        note: str = ""
    ) -> Payment:
        """
        Creates a Payment record and its corresponding ledger entry if settled.
        """
        if paid_at is None:
            paid_at = timezone.now()

        # Locked so two people taking the same fee at once cannot both be accepted.
        assignment = FeeAssignment.objects.select_for_update().get(pk=assignment.pk)
        due = max(
            assignment.amount - assignment.discount_amount - assignment.concession_amount - FeeService._taken(assignment),
            Decimal("0.00"),
        )
        if amount_paid <= 0:
            raise FeeServiceError("Enter an amount greater than 0.")
        if amount_paid > due:
            raise FeeServiceError(
                f"Only Rs. {due:,.2f} is due for this fee." if due else "This fee is already paid in full."
            )

        # Determine initial status based on payment method
        initial_status_map = {
            'cash': 'posted',
            'wallet': 'posted',
            'bank': 'pending_reconciliation',
            'online': 'pending_verification',
            'cheque': 'pending_clearance',
        }
        initial_status = initial_status_map.get(method)
        if not initial_status:
            raise FeeServiceError(f"Invalid payment method: {method}")
        transaction_reference = (transaction_reference or "").strip()
        if transaction_reference and assignment.payments.filter(
            method=method, transaction_reference__iexact=transaction_reference, status__in=COUNTED_PAYMENT_STATUSES,
        ).exists():
            raise FeeServiceError(f"Reference {transaction_reference} is already recorded for this fee.")
        # The same request twice: a double click, or a retry after a slow connection.
        repeated = assignment.payments.filter(
            amount_paid=amount_paid, method=method, paid_at=paid_at, collected_by=collected_by,
            status__in=COUNTED_PAYMENT_STATUSES, created_at__gte=timezone.now() - timedelta(minutes=5),
        ).first()
        if repeated:
            raise FeeServiceError(f"This payment was already saved a moment ago as PMT-{repeated.pk}.")

        paid_for = FeeNamer()(assignment)
        if amount_paid < due:
            paid_for += ", part payment"
        elif FeeService._taken(assignment):
            paid_for += ", balance payment"

        payment = Payment.objects.create(
            assignment=assignment,
            student=assignment.student,
            amount_paid=amount_paid,
            method=method,
            status=initial_status,
            paid_at=paid_at,
            transaction_reference=transaction_reference,
            paid_for=paid_for,
            note=note,
            collected_by=collected_by,
        )

        # Only create a ledger entry for immediately settled payments.
        # Others will get a ledger entry upon transition to 'posted'.
        if initial_status == 'posted':
            FeeService._create_ledger_entry(
                student=payment.student,
                assignment=assignment,
                payment=payment,
                entry_type='payment',
                amount=-amount_paid,
                created_by=collected_by,
                notes=f"Payment received via {method} for {paid_for}."
            )

        FeeService._create_audit_event(
            user=collected_by,
            event_type="payment.posted",
            instance=payment,
            reason=f"Payment of {rupees(amount_paid)} for {paid_for} from {assignment.student} "
                   f"recorded via {method}{f', reference {transaction_reference}' if transaction_reference else ''}.",
        )
        
        return payment

    @staticmethod
    @transaction.atomic
    def transition_payment(
        *,
        payment: Payment,
        to_status: str,
        user: AbstractBaseUser,
        reason: str = ""
    ) -> Payment:
        """
        Transitions a payment to a new status, handling ledger entries for settlement or reversal.
        """
        # Locked so the same payment cannot be cleared or reversed twice.
        payment = Payment.objects.select_for_update().get(pk=payment.pk)
        from_status = payment.status

        # Define legal state transitions
        allowed_transitions = {
            'pending_clearance': ['posted', 'bounced'],
            'pending_reconciliation': ['posted', 'reversed'],
            'pending_verification': ['posted', 'reversed'],
            'posted': ['reversed'], # e.g., a chargeback
        }

        if to_status not in allowed_transitions.get(from_status, []):
            names = dict(Payment.STATUS_CHOICES)
            raise FeeServiceError(
                f"A payment marked {names.get(from_status, from_status)} cannot be changed to {names.get(to_status, to_status)}."
            )

        is_settling = to_status == 'posted' and from_status != 'posted'
        is_reversing = to_status in ['bounced', 'reversed']
        if is_reversing and not reason.strip():
            raise FeeServiceError("Enter the reason for taking this payment back.")

        payment.status = to_status
        if is_reversing:
            # Kept with the payment, so the list and the receipt say why the money went back.
            payment.note = " · ".join(filter(None, [payment.note.strip(), f"{to_status.capitalize()}: {reason.strip()}"]))
        payment.save(update_fields=["status", "note"])

        # If a payment is settling now, create the negative 'payment' ledger entry.
        if is_settling:
            FeeService._create_ledger_entry(
                student=payment.student,
                assignment=payment.assignment,
                payment=payment,
                entry_type='payment',
                amount=-payment.amount_paid,
                created_by=user,
                notes="Payment cleared/reconciled."
            )
        
        # If a previously settled payment is now reversing, create a positive 'reversal' entry.
        if is_reversing and from_status == 'posted':
            FeeService._create_ledger_entry(
                student=payment.student,
                assignment=payment.assignment,
                payment=payment,
                entry_type='reversal',
                amount=payment.amount_paid, # Positive amount to offset the original payment
                created_by=user,
                notes=f"Payment bounced or reversed. Reason: {reason}"
            )

        FeeService._create_audit_event(
            user=user,
            event_type=f"payment.transitioned.{to_status}",
            instance=payment,
            reason=f"Payment PMT-{payment.pk} of {rupees(payment.amount_paid)} from {payment.student}: "
                   f"{from_status.replace('_', ' ')} to {to_status}. {reason}".strip(),
        )

        return payment

    @staticmethod
    def student_balance(*, student: Student) -> Decimal:
        """
        Calculates the total outstanding balance for a single student by summing their ledger entries.
        This is the ONLY source of truth for a student's balance.
        """
        return total(LedgerEntry.objects.filter(student=student))

    @staticmethod
    def _open_assignments(student: Student, **filters):
        """This student's fees that still have money owed, locked, each with the amount owed."""
        for assignment in FeeAssignment.objects.select_for_update().filter(student=student, **filters).order_by("due_date", "id"):
            net = assignment.amount - assignment.discount_amount - assignment.concession_amount
            due = net - FeeService._taken(assignment)
            if due > 0:
                yield assignment, due

    @staticmethod
    @transaction.atomic
    def waive_dues(*, student: Student, user: AbstractBaseUser, reason: str) -> Decimal:
        """Gives up what this student owes on fees past their due date, as a concession on each of them."""
        waived = Decimal("0.00")
        for assignment, due in FeeService._open_assignments(student, due_date__lt=school_today()):
            FeeService.update_assignment(
                assignment=assignment, user=user, reason=reason, concession_amount=assignment.concession_amount + due,
            )
            waived += due
        return waived

    @staticmethod
    def _previous_dues_type(year, user) -> FeesType:
        kind = FeesType.objects.filter(academic_year=year, name="Previous Year Dues", is_deleted=False).first()
        if kind:
            return kind
        group, _ = FeesGroup.objects.get_or_create(academic_year=year, name="General", defaults={"created_by": user})
        used = {code[:4] for code in FeesType.objects.filter(academic_year=year, is_deleted=False).values_list("gl_code", flat=True)}
        number = next(n for n in range(4999, 999, -1) if str(n) not in used)
        return FeesType.objects.create(
            academic_year=year, fees_group=group, name="Previous Year Dues", gl_code=f"{number}-PREVDUES",
            default_structure="custom", amount=Decimal("0.00"), created_by=user,
        )

    @staticmethod
    @transaction.atomic
    def carry_forward_dues(*, to_academic_year, due_date, user: AbstractBaseUser, from_academic_year=None, students=None) -> dict:
        """
        Moves unpaid dues into another year: each old fee is reduced to what was paid for it and
        one "Previous Year Dues" fee is added for the rest, so nothing is counted twice.
        """
        filters = {"academic_year": from_academic_year} if from_academic_year else {
            "academic_year__start_date__lt": to_academic_year.start_date}
        if students is None:
            students = Student.objects.filter(
                school_id=to_academic_year.school_id,
                pk__in=FeeAssignment.objects.filter(**filters).values("student_id"),
            )

        carried, count, kind = Decimal("0.00"), 0, None
        for student in students:
            owed = Decimal("0.00")
            for assignment, due in FeeService._open_assignments(student, **filters):
                FeeService.update_assignment(
                    assignment=assignment, user=user, amount=assignment.amount - due,
                    reason=f"{rupees(due)} carried forward to {to_academic_year.name}.",
                )
                owed += due
            if owed:
                kind = kind or FeeService._previous_dues_type(to_academic_year, user)
                FeeService.assign_fees(
                    student=student, fees_type=kind, due_date=due_date, amount=owed, discount_amount=Decimal("0.00"),
                    created_by=user, academic_year=to_academic_year, reason="Unpaid dues of earlier years.",
                )
                count += 1
                carried += owed

        return {
            "message": f"{rupees(carried)} carried forward for {count} student{'' if count == 1 else 's'}.",
            "assignments_created": count,
            "total_amount_carried": str(carried),
        }
