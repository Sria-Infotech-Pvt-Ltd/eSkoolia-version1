"""What every report can do. A report itself (views.py) only says which rows, columns, groups and headline figures it has."""
from dataclasses import dataclass
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal

from django.core.paginator import Paginator
from django.db.models import F, Sum
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.access_control.permission_classes import CodeByMethod

from .export_utils import build_export_response
from .filter_text import describe_filters
from .services import ReportQueryService

PDF_ROW_LIMIT = 3000  # about 100 pages; more than that belongs in a spreadsheet


@dataclass(frozen=True)
class Column:
    label: str
    key: str
    kind: str = "text"  # text, date, badge, number, money, percent, average, month
    sort: tuple = ()  # the database fields behind the column; empty = it cannot be sorted
    names: dict | None = None  # stored value -> the word people know, for grouped rows


@dataclass(frozen=True)
class Group:
    """Another way to read the same rows: one line per class, per student, per day..."""

    label: str
    columns: tuple
    values: dict  # key -> database field or expression
    order: tuple
    hide: tuple = ()  # measures that say nothing here: one student is always 1 student


def card(label, value, hint="", *, kind="number", filter=None, attention=False):
    """One headline figure. With `filter`, a click on it shows only those rows."""
    if isinstance(value, Decimal) or kind == "money":
        value = str(Decimal(value or 0).quantize(Decimal("0.01"), ROUND_HALF_UP))
    return {"label": label, "value": value, "hint": hint, "kind": kind, "filter": filter, "attention": bool(attention)}


def _clean(value):
    if isinstance(value, Decimal):
        return str(value.quantize(Decimal("0.01"), ROUND_HALF_UP))
    return value.isoformat() if isinstance(value, (date, datetime)) else value


class BaseReportAPIView(APIView):
    """School admins see every report; other staff need one of the report's `read_code`s.

    `columns` is the one description of a report: the screen, the CSV, the Excel sheet
    and the PDF all show these columns, under these names.
    """

    permission_classes = [IsAuthenticated, CodeByMethod]
    read_code = ()
    filter_serializer_class = None
    service_method = ""
    export_filename = "report"
    export_title = "Report"
    columns = ()
    groups = {}
    measures = ()  # (Column, aggregate): what is added up in every group
    card_filters = ()  # what a click on a card chooses: the cards keep showing the whole, so they do not change under the finger
    total_field = ""  # a money column added up over every row found, not only the page shown

    def map_row(self, item):
        raise NotImplementedError

    def cards(self, rows, filters, school):
        """Headline figures over every row found."""
        return []

    def rows(self, school_id, filters):
        return getattr(ReportQueryService, self.service_method)(school_id, filters)

    # ── order and grouping ────────────────────────────────────────────────

    @staticmethod
    def _sorted(rows, columns, wanted):
        """Rows in the order the reader asked for. The report's own order settles equal values."""
        column = next((one for one in columns if one.key == wanted.lstrip("-") and one.sort), None)
        if column is None:
            return rows
        down = wanted.startswith("-")
        if isinstance(rows, list):
            filled = [row for row in rows if row.get(column.key) not in (None, "")]
            empty = [row for row in rows if row.get(column.key) in (None, "")]
            return sorted(filled, key=lambda row: row[column.key], reverse=down) + empty
        # "-due_date" behind a column: more days overdue is an earlier date.
        fields = [
            F(name.lstrip("-")).desc(nulls_last=True) if down != name.startswith("-") else F(name.lstrip("-")).asc(nulls_last=True)
            for name in column.sort
        ]
        return rows.order_by(*fields, *rows.query.order_by)

    def _grouped(self, rows, group):
        rows = rows.order_by().values(**{key: F(name) if isinstance(name, str) else name for key, name in group.values.items()})
        for column, aggregate in self.measures:  # one by one: a later figure may use an earlier one
            rows = rows.annotate(**{column.key: aggregate})
        return rows.order_by(*group.order), (*group.columns, *(column for column, _ in self.measures if column.key not in group.hide))

    def _group_row(self, row, columns):
        out = {}
        for column in columns:
            value = row.get(column.key)
            if column.kind in ("money", "average"):
                value = Decimal(str(value or 0)).quantize(Decimal("0.01"), ROUND_HALF_UP)
            elif column.kind == "percent":
                value = None if value is None else Decimal(str(value)).quantize(Decimal("0.1"), ROUND_HALF_UP)
            elif column.kind == "month" and value:
                value = f"{value:%b %Y}"
            elif column.names:
                value = column.names.get(value, value)
            out[column.key] = "" if value is None and column.kind != "percent" else value
        return out

    # ── answer ────────────────────────────────────────────────────────────

    def get(self, request, *args, **kwargs):
        school = request.user.school
        if not school:
            return Response({"detail": "School context is required."}, status=status.HTTP_400_BAD_REQUEST)

        filter_serializer = self.filter_serializer_class(data=request.query_params)
        filter_serializer.is_valid(raise_exception=True)
        filters = filter_serializer.validated_data
        found = self.rows(school.pk, filters)

        total = None
        if self.total_field:
            total = Decimal(found.aggregate(total=Sum(self.total_field))["total"] or 0).quantize(Decimal("0.01"), ROUND_HALF_UP)

        group = self.groups.get(filters.get("group") or "")
        columns, map_row, total_key = self.columns, self.map_row, self.total_field
        rows = found
        if group:
            rows, columns = self._grouped(found, group)
            total_key = "money"
            def map_row(row, columns=columns):
                return self._group_row(row, columns)
        rows = self._sorted(rows, columns, filters.get("sort") or "")

        export_format = filters.get("export")
        if export_format:
            chosen = {key for key in (filters.get("columns") or "").split(",") if key}
            shown = [column for column in columns if not chosen or column.key in chosen] or list(columns)
            if export_format == "pdf" and len(rows[:PDF_ROW_LIMIT + 1]) > PDF_ROW_LIMIT:
                raise ValidationError({"detail": f"A PDF holds up to {PDF_ROW_LIMIT:,} rows. Choose a class or dates, or use Excel."})
            return build_export_response(
                export_format=export_format,
                rows=[map_row(item) for item in rows],
                columns=[(column.label, column.key) for column in shown],
                filename=f"{self.export_filename}_by_{filters['group']}" if group else self.export_filename,
                title=f"{self.export_title} {group.label.lower()}" if group else self.export_title,
                school=school,
                total=(total_key, total) if total is not None and any(column.key == total_key for column in shown) else None,
                about=describe_filters(school, filters, self.filter_serializer_class),
            )

        paginator = Paginator(rows, filters["page_size"])
        # Rows can go while someone is reading: show the last page there is, not an empty one.
        page = min(filters["page"], paginator.num_pages)
        body = {
            "count": paginator.count,
            "page": page,
            "page_size": filters["page_size"],
            "total_pages": paginator.num_pages,
            "columns": [
                {"key": c.key, "label": c.label, "money": c.kind == "money", "kind": c.kind, "sortable": bool(c.sort)} for c in columns
            ],
            "groups": [{"key": key, "label": one.label} for key, one in self.groups.items()],
            "total": None if total is None else str(total),
            "total_key": total_key if total is not None else None,
            "results": [{key: _clean(value) for key, value in map_row(item).items()} for item in paginator.page(page)],
        }
        if filters["page"] == 1:  # the figures are the same on every page: count them once
            wide = {key: value for key, value in filters.items() if key not in self.card_filters}
            body["cards"] = self.cards(found if wide == filters else self.rows(school.pk, wide), wide, school)
        return Response(body)
