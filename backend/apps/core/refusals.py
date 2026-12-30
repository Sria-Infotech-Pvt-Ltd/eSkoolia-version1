"""Saying no part-way through a save."""

from django.db import transaction
from rest_framework import status as http_status
from rest_framework.response import Response


def refuse(payload, status=http_status.HTTP_400_BAD_REQUEST):
    """Answer with an error and undo what this transaction has written so far.

    A plain ``return Response(..., 400)`` inside ``transaction.atomic()`` still commits: rows already
    deleted to make room for the new ones would stay deleted.
    """
    transaction.set_rollback(True)
    return Response(payload, status=status)
