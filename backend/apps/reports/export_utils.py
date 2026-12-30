import csv
import re
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from io import BytesIO, StringIO
from typing import Iterable, Sequence
from xml.sax.saxutils import escape

from django.http import HttpResponse
from django.utils import timezone

from apps.fees.services import SCHOOL_TZ

FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")
PLAIN_NUMBER = re.compile(r"[+-]?[\d\s().]+")  # +91 98765 43210


def _cell(value):
    """A value ready for a spreadsheet: local time, two decimals, and text that can never run as a formula."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, Decimal):
        return value.quantize(Decimal("0.01"), ROUND_HALF_UP)
    if isinstance(value, datetime):
        return value.astimezone(SCHOOL_TZ).replace(tzinfo=None, second=0, microsecond=0) if timezone.is_aware(value) else value
    if isinstance(value, str) and value.lstrip().startswith(FORMULA_STARTS) and not PLAIN_NUMBER.fullmatch(value):
        return "'" + value
    return value


def _csv_cell(value):
    value = _cell(value)
    if isinstance(value, datetime):
        return value.strftime("%d-%m-%Y %H:%M")
    return value.strftime("%d-%m-%Y") if isinstance(value, date) else value


def _total_row(columns, total):
    """The closing line: "Total" at the left and the sum under its own column."""
    row = dict.fromkeys((key for _, key in columns), "")
    row[columns[0][1]] = "Total"
    row[total[0]] = total[1]
    return row


def export_csv(rows: Iterable[dict], columns: Sequence[tuple[str, str]], filename: str) -> HttpResponse:
    stream = StringIO()
    stream.write("\ufeff")  # tells Excel the file is UTF-8, so names in Indian languages open correctly
    writer = csv.writer(stream)
    writer.writerow([header for header, _ in columns])
    for row in rows:
        writer.writerow([_csv_cell(row.get(key)) for _, key in columns])

    response = HttpResponse(stream.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="{filename}.csv"'
    return response

def export_excel(rows: Iterable[dict], columns: Sequence[tuple[str, str]], filename: str, title="Report", about=()) -> HttpResponse:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font
        from openpyxl.utils import get_column_letter
    except ImportError as exc:
        raise RuntimeError("openpyxl is required for Excel export") from exc

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Report"
    sheet.append([header for header, _ in columns])
    widths = [len(header) for header, _ in columns]
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    sheet.freeze_panes = "A2"

    for row in rows:
        sheet.append([_cell(row.get(key)) for _, key in columns])
    for line in sheet.iter_rows(min_row=2):
        for i, cell in enumerate(line):
            if isinstance(cell.value, datetime):
                cell.number_format = "dd-mm-yyyy hh:mm"
            elif isinstance(cell.value, date):
                cell.number_format = "dd-mm-yyyy"
            elif isinstance(cell.value, Decimal):
                cell.number_format = "#,##0.00"
            widths[i] = max(widths[i], 16 if isinstance(cell.value, datetime) else len(str(cell.value or "")))
    for i, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(i)].width = min(width, 48) + 2

    if about:  # what was asked for, on a page of its own so the list stays clean
        notes = workbook.create_sheet("About")
        for line in (("Report", title), *about):
            notes.append([_cell(part) for part in line])
        for cell in notes["A"]:
            cell.font = Font(bold=True)
        notes.column_dimensions["A"].width, notes.column_dimensions["B"].width = 20, 48

    output = BytesIO()
    workbook.save(output)
    output.seek(0)

    response = HttpResponse(
        output.getvalue(),
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    response["Content-Disposition"] = f'attachment; filename="{filename}.xlsx"'
    return response

def _pdf_cell(value):
    """Cell text for paper. Nothing runs there, so text is printed exactly as it was written."""
    if isinstance(value, Decimal):
        return f"{_cell(value):,}"
    return value if isinstance(value, str) else str(_csv_cell(value))


def _fit_to_page(table_rows, page_width):
    """Column widths that keep a wide table on the page. A table that already
    fits is left as it is; otherwise long text wraps inside its column."""
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.platypus import Paragraph

    count = len(table_rows[0])
    natural = [
        max(stringWidth(r[i], "Helvetica-Bold" if n == 0 else "Helvetica", 10) for n, r in enumerate(table_rows)) + 13
        for i in range(count)
    ]
    if sum(natural) <= page_width:
        return natural, table_rows
    # Narrow columns keep their width; the wide ones share what is left.
    fair, remaining, open_cols = 0, page_width, sorted(range(count), key=natural.__getitem__)
    widths = [0] * count
    while open_cols:
        fair = remaining / len(open_cols)
        i = open_cols.pop(0)
        widths[i] = min(natural[i], fair)
        remaining -= widths[i]
    body = ParagraphStyle("cell", fontName="Helvetica", fontSize=8, leading=9.5, splitLongWords=1)
    head = ParagraphStyle("head", parent=body, fontName="Helvetica-Bold", textColor=colors.whitesmoke)
    return widths, [
        [Paragraph(escape(text), head if n == 0 else body) for text in row] for n, row in enumerate(table_rows)
    ]


def export_pdf(
    rows: Iterable[dict], columns: Sequence[tuple[str, str]], filename: str, title: str, school=None, about=(),
) -> HttpResponse:
    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import getSampleStyleSheet
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    except ImportError as exc:
        raise RuntimeError("reportlab is required for PDF export") from exc

    output = BytesIO()
    document = SimpleDocTemplate(
        output, pagesize=landscape(A4), title=title, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36,
    )
    styles = getSampleStyleSheet()

    table_rows = [[header for header, _ in columns]]
    for row in rows:
        table_rows.append([_pdf_cell(row.get(key)) for _, key in columns])
    col_widths, table_rows = _fit_to_page(table_rows, document.width)

    table = Table(table_rows, repeatRows=1, colWidths=col_widths)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1f2937")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )

    from apps.settings.branding import reportlab_header

    story = [
        *reportlab_header(school, document.width),
        Paragraph(escape(title), styles["Heading2"]),
        *([Paragraph(" &nbsp;|&nbsp; ".join(f"<b>{escape(label)}:</b> {escape(text)}" for label, text in about), styles["BodyText"])] if about else []),
        Spacer(1, 12), table,
    ]
    document.build(story)

    output.seek(0)

    response = HttpResponse(output.getvalue(), content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{filename}.pdf"'
    return response

def build_export_response(
    export_format: str,
    rows: list[dict],
    columns: Sequence[tuple[str, str]],
    filename: str,
    title: str,
    school=None,
    total=None,
    about=(),
) -> HttpResponse:
    """`school` puts that school's document header on the PDF; `total` is (column key, amount); `about` says what was asked for."""
    if total and rows:
        rows = [*rows, _total_row(columns, total)]
    if export_format == "csv":
        return export_csv(rows, columns, filename)
    if export_format == "excel":
        return export_excel(rows, columns, filename, title, about)
    if export_format == "pdf":
        return export_pdf(rows, columns, filename, title, school, about)
    raise ValueError(f"Unsupported export format: {export_format}")
