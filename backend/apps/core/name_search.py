from django.db.models import Q


def full_name_q(text, prefix=""):
    """Match a typed name: every word must be in the first or the last name, so "Asha Rao" finds Asha Rao."""
    match = Q()
    for word in str(text or "").split():
        match &= Q(**{f"{prefix}first_name__icontains": word}) | Q(**{f"{prefix}last_name__icontains": word})
    return match
