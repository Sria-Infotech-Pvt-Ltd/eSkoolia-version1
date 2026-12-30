"""How the boards usually mark. Only starting points: a school may change every name and number, and use another board's for some classes."""
from decimal import Decimal

USUAL = {
    "CBSE": [[("Written", 80), ("Internal", 20)], [("Theory", 70), ("Practical", 30)], [("Written", 40)]],
    "State Board": [[("Written", 80), ("Internal", 20)], [("Written", 100)], [("Written", 20)]],
    "ICSE": [[("Written", 80), ("Internal", 20)], [("Written", 100)]],
    "IB": [[("Criterion A", 8), ("Criterion B", 8), ("Criterion C", 8), ("Criterion D", 8)], [("Paper 1", 40), ("Paper 2", 40), ("Internal", 20)]],
    "IGCSE": [[("Paper 1", 40), ("Paper 2", 80)], [("Paper 1", 40), ("Paper 2", 80), ("Practical", 40)]],
    "NIOS": [[("Theory", 80), ("Practical", 20)], [("Theory", 100)]],
    "Other": [[("Written", 100)], [("Written", 80), ("Internal", 20)], [("Written", 50)]],
}
NAMES = {"State Board": "SSC / State board", "IGCSE": "Cambridge", "Other": "No board"}


def board_of(year):
    return year.board if year and year.board in USUAL else "Other"


def first_pattern(year):
    return tuple((name, Decimal(marks)) for name, marks in USUAL[board_of(year)][0])


def listed():
    return [{"key": key, "name": NAMES.get(key, key), "patterns": [[{"name": name, "marks": str(marks)} for name, marks in parts] for parts in patterns]}
            for key, patterns in USUAL.items()]
