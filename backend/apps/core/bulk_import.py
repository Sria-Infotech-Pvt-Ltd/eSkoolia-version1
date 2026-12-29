"""Adding many records from one spreadsheet, for any viewset.

Every row goes through the same checks and the same save as the form on the screen, so a list can
never put something in the database that the form would refuse. Checking a file saves each row
and then takes it all back; importing keeps the good rows and says what is wrong with the others.
The browser sends the file once per small batch, so a long list never runs into a time limit.
"""
import csv
import io
import re
import time
from collections import namedtuple
from datetime import date, datetime

from django.db import IntegrityError, transaction
from django.http import HttpResponse
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 1000
BATCH = 20
STEP_SECONDS = 8  # one request stops here even when the batch is not finished, so a slow line cannot time it out
DATE_FORMATS = ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y")

# `kind` is "text" or "date"; `choices` names a list from import_lists().
Column = namedtuple("Column", "key label required example kind choices hint", defaults=(False, "", "text", "", ""))


def _plain(text):
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def _as_date(text):
    """"25-06-2018" and its cousins as "2018-06-25"; None when it is not a date."""
    for style in DATE_FORMATS:
        try:
            return datetime.strptime(text, style).date().isoformat()
        except ValueError:
            continue
    return None


def _value(raw):
    if raw is None:
        return ""
    if isinstance(raw, (datetime, date)):
        return raw.strftime("%Y-%m-%d")
    if isinstance(raw, float) and raw.is_integer():
        raw = int(raw)  # Excel hands over 9876543210 as 9876543210.0
    return re.sub(r"\s+", " ", str(raw)).strip()


def _table(upload):
    """The filled rows of a CSV or Excel file, as lists of raw cells."""
    name = (upload.name or "").lower()
    if upload.size > MAX_BYTES:
        raise ValidationError({"detail": "The file is larger than 5 MB. Split the list."})
    if name.endswith(".csv"):
        data = upload.read()
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
        yield from csv.reader(io.StringIO(text))
    elif name.endswith(".xlsx"):
        try:
            book = load_workbook(upload, read_only=True, data_only=True)
        except Exception:
            raise ValidationError({"detail": "This Excel file could not be opened. Save it again as .xlsx and retry."}) from None
        yield from book.worksheets[0].iter_rows(values_only=True)
    else:
        raise ValidationError({"detail": "Choose an Excel (.xlsx) or CSV file."})


def _is_example(row, columns):
    """The sample row of the template, left in the file. Its list words differ per school, the rest does not."""
    return all(
        (_as_date(row[c.key]) == _as_date(c.example)) if c.kind == "date" else row[c.key] == c.example
        for c in columns if c.required and not c.choices)


def read_rows(upload, columns):
    """[(row number in the sheet, {key: text})], empty rows and the template's sample row left out."""
    if upload is None:
        raise ValidationError({"detail": "Choose the file to import."})
    table = _table(upload)
    header = [_plain(cell) for cell in next(table, [])]
    places = {}
    for column in columns:
        found = [i for i, cell in enumerate(header) if cell and cell in (_plain(column.label), _plain(column.key))]
        if found:
            places[column.key] = found[0]
    missing = [column.label for column in columns if column.required and column.key not in places]
    if missing:
        raise ValidationError({"detail": f"These columns are missing: {', '.join(missing)}. Download the template and copy your list into it."})
    rows = []
    for number, cells in enumerate(table, start=2):
        row = {column.key: _value(cells[places[column.key]]) if places.get(column.key, len(cells)) < len(cells) else "" for column in columns}
        if not any(row.values()) or _is_example(row, columns):
            continue
        if len(rows) == MAX_ROWS:
            raise ValidationError({"detail": f"One file can hold {MAX_ROWS:,} people. Split the list."})
        rows.append((number, row))
    if not rows:
        raise ValidationError({"detail": "The file has no rows under its headings."})
    return rows


def _problems(detail, labels):
    """DRF's nested errors as plain sentences that name the column."""
    if isinstance(detail, dict):
        out = []
        for key, value in detail.items():
            for text in _problems(value, labels):
                label = labels.get(key)
                out.append(f"{label}: {text}" if label and label.lower() not in text.lower() else text)
        return out
    if isinstance(detail, (list, tuple)):
        return [text for item in detail for text in _problems(item, labels)]
    return [str(detail)]


class BulkImportMixin:
    """Adds `bulk-import/` (POST file, start, save) and `bulk-import/template/` (GET) to a viewset."""

    import_columns = ()
    import_unique = ()  # groups of keys that may not repeat inside one file
    import_filename = "import-template"

    def import_lists(self):
        """{list name: [allowed words]}, shown as dropdowns in the template."""
        return {}

    def import_row(self, row, save):
        """Check and store one row. Returns (the new login {"name", "username", "password"} or None, [things staff should know]).

        `save` is False while checking: everything is taken back, so slow work such as logins can be left out.
        """
        raise NotImplementedError

    def _checked(self, row):
        """Required boxes, dates and list words, with the spelling the school uses."""
        lists, errors, clean = self._lists, {}, dict(row)
        for column in self.import_columns:
            text = row[column.key]
            if not text:
                if column.required:
                    errors[column.key] = f"{column.label} is missing."
            elif re.fullmatch(r"\d+(\.\d+)?E\+\d+", text, re.IGNORECASE):
                # What a spreadsheet saves in a CSV in place of a long number: the last digits are gone.
                errors[column.key] = f'the spreadsheet shortened the number to "{text}". Set the column to Text and type it again.'
            elif column.kind == "date":
                clean[column.key] = _as_date(text)
                if clean[column.key] is None:
                    errors[column.key] = f'"{text}" is not a date. Write it as 25-06-2018.'
            elif column.choices:
                match = next((word for word in lists[column.choices] if _plain(word) == _plain(text)), None)
                if match is None:
                    errors[column.key] = f'"{text}" was not found in the school\'s list.'
                else:
                    clean[column.key] = match
        if errors:
            raise ValidationError(errors)
        return clean

    def _repeats(self, rows):
        """{row number: sentence} for rows that repeat an earlier row of the same file."""
        out, seen = {}, {}
        for number, row in rows:
            for keys in self.import_unique:
                identity = tuple(_plain(row[key]) for key in keys)
                if not all(identity):
                    continue
                first = seen.setdefault((keys, identity), number)
                if first != number:
                    out.setdefault(number, f"This repeats row {first}.")
        return out

    @action(detail=False, methods=["post"], url_path="bulk-import")
    def bulk_import(self, request):
        save = str(request.data.get("save", "")).lower() == "true"
        start = str(request.data.get("start", "0"))
        start = int(start) if start.isdigit() else 0
        rows = read_rows(request.FILES.get("file"), self.import_columns)
        repeats = self._repeats(rows)
        labels = {column.key: column.label for column in self.import_columns}
        self._lists = self.import_lists()
        errors, logins, notes, done, end = [], [], [], 0, start
        stop_at = time.monotonic() + STEP_SECONDS
        with transaction.atomic():
            for number, row in rows[start:start + BATCH]:
                if end > start and time.monotonic() > stop_at:
                    break
                end += 1
                try:
                    if number in repeats:
                        raise ValidationError(repeats[number])
                    with transaction.atomic():
                        login, remarks = self.import_row(self._checked(row), save)
                    done += 1
                    if login:
                        logins.append(login)
                    notes += [{"row": number, "name": self.import_label(row), "note": text} for text in remarks]
                except (ValidationError, NotFound) as problem:
                    errors.append({"row": number, "name": self.import_label(row), "problems": _problems(problem.detail, labels)})
                except IntegrityError:
                    errors.append({"row": number, "name": self.import_label(row), "problems": ["This person is already in the school."]})
            if not save:
                transaction.set_rollback(True)
        return Response({
            "total": len(rows), "next": end if end < len(rows) else None,
            "good": done, "errors": errors, "logins": logins, "notes": notes,
        })

    def import_label(self, row):
        return f"{row.get('first_name', '')} {row.get('last_name', '')}".strip()

    @action(detail=False, methods=["get"], url_path="bulk-import/template")
    def bulk_import_template(self, request):
        """The empty list to fill in: Excel with dropdowns and a guide, or ?type=csv. Both carry one sample row."""
        lists = self.import_lists()
        # The usual example where this school has it, so the row makes sense as a whole; else the school's own first entry.
        sample = [c.example if not c.choices or c.example in lists[c.choices] else (lists[c.choices] or [""])[0] for c in self.import_columns]
        if request.query_params.get("type") == "csv":
            out = io.StringIO()
            csv.writer(out).writerows([[column.label for column in self.import_columns], sample])
            response = HttpResponse("\ufeff" + out.getvalue(), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = f'attachment; filename="{self.import_filename}.csv"'
            return response
        book = Workbook()
        sheet, guide, words = book.active, book.create_sheet("How to fill"), book.create_sheet("Lists")
        sheet.title = "Fill this"
        sheet.freeze_panes = "A2"
        guide.append(["Column", "Needed?", "Example", "What to write"])
        places = {}
        for number, (name, allowed) in enumerate(lists.items(), start=1):
            letter = get_column_letter(number)
            for line, word in enumerate((name, *allowed), start=1):
                words.cell(line, number, word)
            places[name] = f"Lists!${letter}$2:${letter}${len(allowed) + 1}"
        for number, column in enumerate(self.import_columns, start=1):
            letter = get_column_letter(number)
            sheet.cell(1, number, column.label).font = Font(bold=True, color="B42318" if column.required else "15172A")
            sheet.column_dimensions[letter].width = max(14, len(column.label) + 4)
            example = sheet.cell(2, number, sample[number - 1])
            example.font = Font(italic=True, color="7A7F8C")
            # Text, so Excel keeps leading zeros and does not turn a long number into 9.8E+09.
            shown_as = "dd-mm-yyyy" if column.kind == "date" else "@"
            sheet.column_dimensions[letter].number_format = shown_as
            if column.kind == "date":
                example.value = date.fromisoformat(_as_date(column.example))
            for line in range(2, MAX_ROWS + 2):
                sheet.cell(line, number).number_format = shown_as
            hint = column.hint or ("A date, day first" if column.kind == "date" else "Pick from the list" if column.choices else "")
            guide.append([column.label, "Yes" if column.required else "If known", sample[number - 1], hint])
            if column.choices and lists[column.choices]:
                rule = DataValidation(type="list", formula1=places[column.choices], allow_blank=True)
                sheet.add_data_validation(rule)
                rule.add(f"{letter}2:{letter}{MAX_ROWS + 1}")
        guide.append([])
        guide.append(["Red headings must be filled in. The grey sample row is skipped, so you may leave it or type over it."])
        for cell in guide[1]:
            cell.font = Font(bold=True)
        for letter, width in zip("ABCD", (26, 12, 30, 46)):
            guide.column_dimensions[letter].width = width
        out = io.BytesIO()
        book.save(out)
        response = HttpResponse(out.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        response["Content-Disposition"] = f'attachment; filename="{self.import_filename}.xlsx"'
        return response
