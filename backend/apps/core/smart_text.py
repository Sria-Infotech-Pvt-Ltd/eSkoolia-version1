"""Writing that is put together from a person's own facts, without any outside service.

The same facts always give the same words, two children in one class rarely get the same ones, and asking
again gives the next choice.
"""
import hashlib


def pick(choices, *facts, turn=0):
    """One of `choices`, decided by `facts`. Each next `turn` gives the next one."""
    start = int(hashlib.sha256("|".join(map(str, facts)).encode()).hexdigest()[:8], 16)
    return choices[(start + turn) % len(choices)]


def join_within(limit, *sentences):
    """The sentences that fit, in order; the first one always."""
    text = ""
    for sentence in filter(None, sentences):
        longer = f"{text} {sentence}".strip()
        if text and len(longer) > limit:
            continue
        text = longer
    return text[:limit]
