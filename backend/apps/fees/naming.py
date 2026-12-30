"""What a fee is called on lists, receipts and messages: its name and the part of the year it covers."""

import re

from .models import TermSettings


def fee_period(structure, due_date, year_name, terms):
    """The month, term or year a fee is for. `terms` are the TermSettings of its academic year."""
    if structure == "yearly":
        return year_name
    if structure in ("term_wise", "quarterly"):
        term = next((t for t in terms if t.default_due_date == due_date), None)
        if term is None and structure == "term_wise":
            term = next((t for t in terms if t.start_date <= due_date <= t.end_date), None)
        if term:
            return term.term_name.strip()
    if structure == "custom":
        return f"due {due_date.day} {due_date:%B %Y}"
    return f"{due_date:%B %Y}"


def with_period(name, period):
    """"Tuition Fee (Term 2)"; a name that already says its term or month is left as it is."""
    names_a_term = re.search(r"\bterm[\s-]*(\d|i{1,3}\b|iv\b)", name, re.IGNORECASE)
    if not period or names_a_term or period.lower() in name.lower():
        return name
    return f"{name} ({period})"


class FeeNamer:
    """Names fee assignments. Keep one for a whole list, so each year's terms are read only once."""

    def __init__(self):
        self._years = {}

    def __call__(self, assignment):
        year = assignment.academic_year_id
        if year not in self._years:
            terms = list(TermSettings.objects.filter(academic_year_id=year))
            self._years[year] = (assignment.academic_year.name, terms)
        kind = assignment.fees_type
        return with_period(kind.name, fee_period(kind.default_structure, assignment.due_date, *self._years[year]))
