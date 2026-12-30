import re

from django.db import migrations, models


def _label(kind, due_date, year_name, terms):
    """The rule of apps/fees/naming.py on the day this was written, so later changes there cannot break this."""
    period = f"{due_date:%B %Y}"
    if kind.default_structure == "yearly":
        period = year_name
    elif kind.default_structure == "custom":
        period = f"due {due_date.day} {due_date:%B %Y}"
    elif kind.default_structure in ("term_wise", "quarterly"):
        term = next((t for t in terms if t.default_due_date == due_date), None)
        if term is None and kind.default_structure == "term_wise":
            term = next((t for t in terms if t.start_date <= due_date <= t.end_date), None)
        period = term.term_name.strip() if term else period
    if re.search(r"\bterm[\s-]*(\d|i{1,3}\b|iv\b)", kind.name, re.IGNORECASE) or period.lower() in kind.name.lower():
        return kind.name
    return f"{kind.name} ({period})"


def name_old_payments(apps, schema_editor):
    """Payments saved before this column existed get the name of the fee they were taken for."""
    db = schema_editor.connection.alias
    Payment = apps.get_model("fees", "Payment")
    terms = {}
    for term in apps.get_model("fees", "TermSettings").objects.using(db).order_by("term_number"):
        terms.setdefault(term.academic_year_id, []).append(term)
    batch = []
    rows = Payment.objects.using(db).filter(paid_for="").select_related("assignment__fees_type", "assignment__academic_year")
    for payment in rows.iterator(chunk_size=1000):
        fee = payment.assignment
        payment.paid_for = _label(fee.fees_type, fee.due_date, fee.academic_year.name, terms.get(fee.academic_year_id, []))
        batch.append(payment)
        if len(batch) == 1000:
            Payment.objects.using(db).bulk_update(batch, ["paid_for"], batch_size=200)
            batch = []
    Payment.objects.using(db).bulk_update(batch, ["paid_for"], batch_size=200)


class Migration(migrations.Migration):

    dependencies = [("fees", "0016_performance_indexes")]

    operations = [
        migrations.AddField(
            model_name="payment",
            name="paid_for",
            field=models.CharField(
                blank=True, default="", editable=False, max_length=255,
                help_text="What the money was for, as it was named on the day it was paid.",
            ),
        ),
        migrations.RunPython(name_old_payments, migrations.RunPython.noop),
    ]
