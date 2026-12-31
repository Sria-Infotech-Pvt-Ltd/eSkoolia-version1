"""Invoices and receipts as PDF. The super user and the school download the same file, in the format set under Billing."""
import io
from decimal import Decimal
from xml.sax.saxutils import escape

from django.utils import timezone
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from apps.settings.branding import _resolve_local_logo

from .billing import in_words, money, rupees, shown_status, upi_link
from .states import state_code

INK, SOFT, LINE = colors.HexColor("#1F2333"), colors.HexColor("#6B7280"), colors.HexColor("#D9DCE5")
SIDE = 16 * mm
WIDTH = A4[0] - 2 * SIDE


class _Look:
    """Sizes and colours of the chosen format."""

    def __init__(self, company):
        self.company = company
        self.kind = company.template
        self.accent = colors.HexColor(company.accent_color) if self.kind != "classic" else INK
        small = self.kind == "compact"
        self.size, self.gap = (8, 3 * mm) if small else (9, 5 * mm)

    def style(self, name, **more):
        return ParagraphStyle(name, **{"fontName": "Helvetica", "fontSize": self.size, "leading": self.size * 1.4, "textColor": INK, **more})

    def text(self, value, **more):
        return Paragraph(_clean(value), self.style("text", **more))

    def label(self, value, **more):
        return Paragraph(_clean(value).upper(), self.style("label", fontName="Helvetica-Bold", fontSize=self.size - 2, textColor=SOFT, **more))

    def lines(self, title, rows):
        """A small block: a grey title over lines of (text, bold)."""
        return [self.label(title), Spacer(1, 1 * mm), *[self.text(text, fontName="Helvetica-Bold" if bold else "Helvetica") for text, bold in rows if text]]


def _clean(value):
    """The standard PDF letters have no rupee sign."""
    return escape(str(value or "").replace("\u20b9", "Rs. ")).replace("\n", "<br/>")


def _day(value):
    return f"{value:%d %b %Y}" if value else ""


def _grid(rows, widths, *more):
    return Table(rows, colWidths=widths, style=TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 0), *more]))


def _logo(company, height):
    picture = _resolve_local_logo(company.logo_url)
    if picture is None:
        return None
    file = io.BytesIO()
    picture.save(file, "PNG")
    file.seek(0)
    scale = min(height / picture.height, 45 * mm / picture.width)
    return Image(file, picture.width * scale, picture.height * scale)


def _head(look, title, under):
    """The company on the left, the name of the paper on the right."""
    company, band = look.company, look.kind == "modern"
    ink = colors.white if band else INK
    name = look.text(company.company_name or "Your company name", fontName="Helvetica-Bold", fontSize=look.size + 4, leading=look.size + 8, textColor=ink)
    about = [", ".join(company.address.splitlines()), " | ".join(filter(None, (company.phone, company.email, company.website))), " | ".join(filter(None, (
        f"GSTIN {company.gstin}" if company.gst_registered and company.gstin else "", f"PAN {company.pan}" if company.pan else "")))]
    left = [name, *[look.text(line, fontSize=look.size - 1, leading=look.size * 1.3, textColor=ink if band else SOFT) for line in about if line]]
    logo = _logo(company, 16 * mm)
    right = [look.text(title, fontName="Helvetica-Bold", fontSize=look.size + 7, leading=look.size + 11, alignment=TA_RIGHT, textColor=ink if band else look.accent),
             look.text(under, fontSize=look.size - 1, alignment=TA_RIGHT, textColor=ink if band else SOFT)]
    cells, widths = ([[logo, left, right]], [logo.drawWidth + 4 * mm, 0, 62 * mm]) if logo else ([[left, right]], [0, 62 * mm])
    pad = 4 * mm if band else 0
    widths[-2] = WIDTH - sum(widths)
    rules = [("LINEBELOW", (0, 0), (-1, -1), 1.2 if look.kind == "classic" else .8, look.accent), ("BOTTOMPADDING", (0, 0), (-1, -1), 3 * mm)]
    if band:
        rules = [("BACKGROUND", (0, 0), (-1, -1), look.accent), ("TOPPADDING", (0, 0), (-1, -1), pad), ("BOTTOMPADDING", (0, 0), (-1, -1), pad),
                 ("LEFTPADDING", (0, 0), (0, -1), pad), ("RIGHTPADDING", (-1, 0), (-1, -1), pad)]
    return _grid(cells, widths, *rules)


def _sums(look, rows):
    """[(name, amount, strong)] on the right half of the page."""
    body = [[look.text(name, fontName="Helvetica-Bold" if strong else "Helvetica"), look.text(amount, alignment=TA_RIGHT, fontName="Helvetica-Bold" if strong else "Helvetica")]
            for name, amount, strong in rows]
    rules = [("BOTTOMPADDING", (0, 0), (-1, -1), 1.2 * mm), ("TOPPADDING", (0, 0), (-1, -1), 1.2 * mm)]
    rules += [("LINEABOVE", (0, n), (-1, n), .8, look.accent) for n, row in enumerate(rows) if row[2]]
    return _grid([["", _grid(body, [WIDTH * .28, WIDTH * .2], *rules)]], [WIDTH * .52, WIDTH * .48])


def _words(look, amount):
    return _grid([[look.text(f"Amount in words: {in_words(amount)}", fontName="Helvetica-Oblique")]], [WIDTH], ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F5F6FA")),
                 ("LEFTPADDING", (0, 0), (-1, -1), 3 * mm), ("TOPPADDING", (0, 0), (-1, -1), 2 * mm), ("BOTTOMPADDING", (0, 0), (-1, -1), 2 * mm))


def _qr(link, size=26 * mm):
    code = QrCodeWidget(link, barLevel="M")
    x1, y1, x2, y2 = code.getBounds()
    drawing = Drawing(size, size, transform=[size / (x2 - x1), 0, 0, size / (y2 - y1), 0, 0])
    drawing.add(code)
    return drawing


def _signature(look):
    company = look.company
    return [look.text(f"For {company.company_name or 'your company'}", alignment=TA_RIGHT), Spacer(1, 9 * mm),
            look.text(company.signatory_name or "Authorised signatory", fontName="Helvetica-Bold", alignment=TA_RIGHT),
            *([look.text(company.signatory_title, alignment=TA_RIGHT, textColor=SOFT)] if company.signatory_name and company.signatory_title else [])]


def _build(look, title, story, stamp):
    company, out = look.company, io.BytesIO()

    def paint(canvas, doc):
        canvas.saveState()
        if stamp:
            canvas.setFont("Helvetica-Bold", 74)
            canvas.setFillColor(colors.HexColor("#B42318" if stamp in ("CANCELLED", "REVERSED") else "#6B7280"), alpha=.12)
            canvas.translate(A4[0] / 2, A4[1] / 2)
            canvas.rotate(35)
            canvas.drawCentredString(0, 0, stamp)
            canvas.restoreState()
            canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(SOFT)
        note = company.footer_note or "This is a computer-generated document and needs no signature."
        canvas.drawString(SIDE, 9 * mm, note.replace("\u20b9", "Rs. ")[:140])
        canvas.drawRightString(A4[0] - SIDE, 9 * mm, f"Page {doc.page}")
        canvas.restoreState()

    SimpleDocTemplate(out, pagesize=A4, leftMargin=SIDE - 6, rightMargin=SIDE - 6, topMargin=13 * mm, bottomMargin=17 * mm, title=title, author=company.company_name).build(
        story, onFirstPage=paint, onLaterPages=paint)
    return out.getvalue()


def invoice_pdf(invoice, company):
    look, tax = _Look(company), invoice.tax_breakdown or {}
    # The seller is printed as on the day of the invoice, also after the company has moved.
    if invoice.status != "draft" and invoice.seller_name:
        company.company_name, company.address = invoice.seller_name, invoice.seller_address or company.address
        company.gstin, company.gst_registered = invoice.seller_gstin, bool(invoice.seller_gstin)
    taxed, rate = company.gst_registered, Decimal(str(tax.get("gst_percent") or next((line.get("gst_percent") for line in invoice.line_items if line.get("gst_percent")), 18)))
    place = " - ".join(filter(None, (state_code(invoice.buyer_state), invoice.buyer_state)))
    third = WIDTH / 3
    gap = ("RIGHTPADDING", (0, 0), (-2, -1), 5 * mm)
    story = [_head(look, "TAX INVOICE" if taxed else "INVOICE", "Original for recipient"), Spacer(1, look.gap), _grid([[
        look.lines("Billed to", [(invoice.buyer_name, True), (invoice.buyer_address, False), (invoice.buyer_state, False), (f"GSTIN {invoice.buyer_gstin}" if invoice.buyer_gstin else "GSTIN: unregistered" if taxed else "", False)]),
        look.lines("Invoice", [(f"No. {invoice.invoice_number}", True), (f"Date {_day(invoice.invoice_date)}", False), (f"Due by {_day(invoice.due_date)}", True)]),
        look.lines("Supply", [(f"Place of supply: {place}" if place else "", False), (f"Period: {_day(invoice.period_start)} to {_day(invoice.period_end)}" if invoice.period_start and invoice.period_end else "", False),
                              (f"Reverse charge: {'Yes' if invoice.reverse_charge else 'No'}" if taxed else "", False)]),
    ]], [third] * 3, gap), Spacer(1, look.gap)]

    def number(text, bold=False):
        return look.text(text, alignment=TA_RIGHT, fontName="Helvetica-Bold" if bold else "Helvetica")

    head_ink = colors.white if look.kind == "modern" else INK
    rows = [[look.text(name, fontName="Helvetica-Bold", textColor=head_ink, **({"alignment": TA_RIGHT} if right else {})) for name, right in
             (("#", 0), ("Description", 0), ("SAC", 0), ("Qty", 1), ("Rate (Rs.)", 1), ("Amount (Rs.)", 1))]]
    rows += [[look.text(n), look.text(line.get("description")), look.text(line.get("sac_code")), number(line.get("quantity")), number(rupees(line.get("unit_price"))), number(rupees(line.get("amount")))]
             for n, line in enumerate(invoice.line_items, 1)]
    pad = 1.6 * mm if look.kind == "compact" else 2.4 * mm
    rules = [("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), pad), ("BOTTOMPADDING", (0, 0), (-1, -1), pad), ("LEFTPADDING", (0, 0), (-1, -1), 2 * mm),
             ("RIGHTPADDING", (0, 0), (-1, -1), 2 * mm), ("LINEBELOW", (0, 0), (-1, -1), .5, LINE)]
    rules += [("BACKGROUND", (0, 0), (-1, 0), look.accent)] if look.kind == "modern" else [("LINEABOVE", (0, 0), (-1, 0), .8, look.accent), ("LINEBELOW", (0, 0), (-1, 0), .8, look.accent)]
    if look.kind == "classic":
        rules.append(("BOX", (0, 0), (-1, -1), .5, LINE))
    story.append(Table(rows, colWidths=[9 * mm, WIDTH - 125 * mm, 20 * mm, 16 * mm, 38 * mm, 42 * mm], style=TableStyle(rules), repeatRows=1))

    sums = [("Taxable value" if taxed else "Subtotal", rupees(tax.get("subtotal")), False)]
    if taxed:
        sums += [(f"IGST @ {float(rate):g}%", rupees(tax.get("igst")), False)] if money(tax.get("igst")) else [
            (f"{name} @ {float(rate) / 2:g}%", rupees(tax.get(name.lower())), False) for name in ("CGST", "SGST")]
    sums.append(("Total payable", f"Rs. {rupees(tax.get('grand_total'))}", True))
    if invoice.status != "cancelled" and invoice.paid_amount:
        sums += [("Received", rupees(invoice.paid_amount), False), ("Balance due", f"Rs. {rupees(invoice.due_amount)}", True)]
    story += [Spacer(1, 2 * mm), _sums(look, sums), Spacer(1, look.gap), _words(look, tax.get("grand_total")), Spacer(1, look.gap)]
    if invoice.reverse_charge and taxed:
        story += [look.text(f"GST of Rs. {rupees(tax.get('total_tax'))} is payable by the recipient under reverse charge and is not part of the total.", textColor=SOFT), Spacer(1, 2 * mm)]

    pay, link = [], upi_link(company, invoice)
    if shown_status(invoice) == "paid":
        pay = look.lines("Payment", [(f"Paid in full on {_day(invoice.last_payment_on)}. Thank you.", True)])
    elif invoice.status not in ("cancelled",):
        pay = look.lines("How to pay", [(company.account_name and f"Account name: {company.account_name}", False), (company.bank_name and f"Bank: {company.bank_name}", False),
                                        (company.account_number and f"Account no.: {company.account_number}", True), (company.ifsc and f"IFSC: {company.ifsc}", False),
                                        (company.upi_id and f"UPI: {company.upi_id}", False), (company.payment_note, False), (f"Please quote {invoice.invoice_number} with the payment.", False)])
    qr = [_qr(link), look.text("Scan to pay by UPI", fontSize=look.size - 2, textColor=SOFT)] if link else []
    story.append(KeepTogether([_grid([[pay, qr, _signature(look)]], [WIDTH * .45, WIDTH * .2, WIDTH * .35])]))
    for name, text in (("Terms", invoice.terms_conditions), ("Notes", invoice.notes), ("Reason for cancelling", invoice.cancel_reason if invoice.status == "cancelled" else "")):
        if text:
            story += [Spacer(1, look.gap), *look.lines(name, [(text, False)])]
    return _build(look, f"Invoice {invoice.invoice_number}", story, {"draft": "DRAFT", "cancelled": "CANCELLED", "paid": "PAID"}.get(invoice.status, ""))


def receipt_pdf(payment, company):
    look, invoice = _Look(company), payment.invoice
    if invoice.seller_name:
        company.company_name, company.address = invoice.seller_name, invoice.seller_address or company.address
        company.gstin, company.gst_registered = invoice.seller_gstin, bool(invoice.seller_gstin)
    # What was still due when this money came in, so the receipt reads the same on every later day.
    before = sum((p.amount for p in invoice.payments.all() if p.pk != payment.pk and p.created_at < payment.created_at and (not p.reversed_at or p.reversed_at > payment.created_at)), Decimal("0")) if invoice.pk and payment.created_at else Decimal("0")
    total = money((invoice.tax_breakdown or {}).get("grand_total"))
    credit = payment.method == "adjustment"
    half = WIDTH / 2
    story = [_head(look, "CREDIT ADJUSTMENT" if credit else "PAYMENT RECEIPT", f"No. {payment.receipt_number or '-'}"), Spacer(1, look.gap), _grid([[
        look.lines("Credited to" if credit else "Received from", [(invoice.buyer_name, True), (invoice.buyer_address, False), (invoice.buyer_state, False), (f"GSTIN {invoice.buyer_gstin}" if invoice.buyer_gstin else "", False)]),
        look.lines("Credit" if credit else "Payment", [(f"Date {_day(payment.paid_on)}", True), (f"Method: {payment.get_method_display()}", False), (f"Reference: {payment.reference_no}" if payment.reference_no else "", False),
                               (f"For invoice {invoice.invoice_number} of {_day(invoice.invoice_date)}", False)]),
    ]], [half] * 2, ("RIGHTPADDING", (0, 0), (0, 0), 5 * mm)), Spacer(1, look.gap),
        _grid([[look.text("Amount credited" if credit else "Amount received", fontName="Helvetica-Bold", fontSize=look.size + 2), look.text(f"Rs. {rupees(payment.amount)}", fontName="Helvetica-Bold", fontSize=look.size + 8, leading=look.size + 12, alignment=TA_RIGHT, textColor=look.accent)]],
              [half] * 2, ("BOX", (0, 0), (-1, -1), 1, look.accent), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (0, 0), 4 * mm), ("RIGHTPADDING", (1, 0), (1, 0), 4 * mm), ("TOPPADDING", (0, 0), (-1, -1), 3 * mm), ("BOTTOMPADDING", (0, 0), (-1, -1), 3 * mm)),
        Spacer(1, look.gap), _words(look, payment.amount), Spacer(1, look.gap),
        _sums(look, [("Invoice total", rupees(total), False), *([("Received earlier", rupees(before), False)] if before else []), ("This credit" if credit else "This payment", rupees(payment.amount), False),
                     ("Balance after this", f"Rs. {rupees(max(total - before - payment.amount, Decimal('0')))}", True)]),
        Spacer(1, look.gap)]
    if payment.notes:
        story += [*look.lines("Notes", [(payment.notes, False)]), Spacer(1, look.gap)]
    if payment.reversed_at:
        story += [*look.lines("Reversed", [(f"This payment was reversed on {_day(timezone.localtime(payment.reversed_at))}: {payment.reversal_reason}", True)]), Spacer(1, look.gap)]
    story.append(KeepTogether(_signature(look)))
    return _build(look, f"Receipt {payment.receipt_number}", story, "REVERSED" if payment.reversed_at else "")
