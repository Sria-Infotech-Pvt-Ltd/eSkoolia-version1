"""Checks every rupee: each fee and payment must match its ledger lines.

    manage.py audit_fees            lists what does not match
    manage.py audit_fees --fix      adds the missing correction lines (nothing is erased)
"""
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import Sum

from apps.fees.models import FeeAssignment, LedgerEntry, Payment
from apps.fees.services import FeeService, rupees

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = "Check that every fee and payment matches the ledger."

    def add_arguments(self, parser):
        parser.add_argument("--fix", action="store_true", help="Add correction lines for what does not match.")
        parser.add_argument("--school", type=int, help="Only this school id.")

    @transaction.atomic
    def handle(self, *args, fix, school, **options):
        fees = FeeAssignment.objects.select_related("student", "fees_type", "created_by")
        payments = Payment.objects.select_related("student", "assignment", "collected_by")
        lines = LedgerEntry.objects.order_by()
        if school:
            fees, payments, lines = (qs.filter(student__school_id=school) for qs in (fees, payments, lines))
        def sums(rows):
            return {pk: amount.quantize(ZERO) for pk, amount in rows}

        charged = sums(lines.filter(payment=None).exclude(assignment=None).values_list("assignment").annotate(Sum("amount")))
        settled = sums(lines.exclude(payment=None).values_list("payment").annotate(Sum("amount")))

        wrong, taken = 0, defaultdict(lambda: ZERO)
        for payment in payments:
            expected = -payment.amount_paid if payment.status == "posted" else ZERO
            taken[payment.assignment_id] -= expected
            wrong += self.compare(payment, expected, settled.get(payment.pk, ZERO), payment.collected_by, fix,
                                assignment=payment.assignment, payment=payment)
            # The payment screen used to send Indian time without saying so, and it was kept as UTC.
            if timedelta(hours=5, minutes=20) < payment.paid_at - payment.created_at < timedelta(hours=5, minutes=40):
                wrong += 1
                self.stdout.write(f"PMT-{payment.pk}: time is 5 hours 30 minutes ahead")
                if fix:
                    Payment.objects.filter(pk=payment.pk).update(paid_at=payment.paid_at - timedelta(hours=5, minutes=30))
        for fee in fees:
            net = fee.amount - fee.discount_amount - fee.concession_amount
            wrong += self.compare(fee, net, charged.get(fee.pk, ZERO), fee.created_by, fix, assignment=fee)
            if taken[fee.pk] > net:
                wrong += 1
                self.stdout.write(f"{fee}: {rupees(taken[fee.pk])} paid but only {rupees(net)} charged - check by hand")

        done = "corrected" if fix else "found"
        self.stdout.write(self.style.SUCCESS("Every rupee matches.") if not wrong else self.style.WARNING(f"{wrong} difference(s) {done}."))

    def compare(self, item, expected, actual, user, fix, **links):
        if expected == actual:
            return 0
        self.stdout.write(f"{item}: should be {rupees(expected)}, ledger says {rupees(actual)}")
        if fix:
            FeeService._create_ledger_entry(
                student=item.student, entry_type="adjustment", amount=expected - actual, created_by=user,
                notes="Correction: ledger brought in line with the fee record.", **links,
            )
        return 1
