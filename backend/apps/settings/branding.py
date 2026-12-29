"""Renders the single header image every PDF/print feature in the ERP
fetches — student & staff verification forms, fee receipts, payslips, and
anything added later. This is the one place that knows how to build a
header; nothing else should duplicate this logic.

Two paths, chosen by DocumentBrandingSettings.header_mode:
  - "generated": composed live, on every call, from SchoolTenant identity
    fields plus this settings row's style/color. Deliberately never
    cached — see the "generated mode" comment on DocumentBrandingSettings
    for why a cached image here would be a staleness bug waiting to happen.
  - "uploaded": the PNG already rasterized once at upload time (see
    apps.settings.views.DocumentBrandingUploadLetterheadView) is read back
    as-is — safe to cache because a new upload is the only thing that can
    invalidate it, and that's exactly what regenerates it.

Six generated styles (all designed to look good in black-and-white print):
  classic     — centered logo, name, address stack
  modern      — left logo, right-aligned detail column
  minimal     — small left logo, single compact line
  executive   — logo + vertical separator + right text block
  letterpress — double-rule borders top/bottom, centered stack
  banner      — solid dark band header with white text, details below
"""
import io
import logging
import os

from django.conf import settings as django_settings
from PIL import Image, ImageDraw, ImageFont, ImageOps

logger = logging.getLogger(__name__)

HEADER_WIDTH = 1600

# Text and logo sizes per "Header size" choice. The image height is not fixed:
# it is whatever the content needs plus an even margin, so no size or style
# leaves an empty band between the text and the divider.
_SIZES = {
    "compact": {"name": 54, "sub": 27, "small": 25, "logo": 110, "pad": 18},
    "standard": {"name": 68, "sub": 32, "small": 29, "logo": 150, "pad": 24},
    "tall": {"name": 84, "sub": 38, "small": 33, "logo": 200, "pad": 32},
}
_SIDE_MARGIN = 40
_DIVIDER_SPACE = 20
_MIN_ASPECT = 5.2  # width / height


# ---------------------------------------------------------------------------
# Font helpers
# ---------------------------------------------------------------------------

def _load_font(size, bold=False):
    """Best-effort TrueType font loading, falling back to PIL's built-in
    bitmap font so rendering never raises even on a minimal server image
    without common system fonts installed."""
    candidates = [
        "arialbd.ttf" if bold else "arial.ttf",
        "Arial Bold.ttf" if bold else "Arial.ttf",
        "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold
        else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "LiberationSans-Bold.ttf" if bold else "LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold
        else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for name in candidates:
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    # A slim server image usually has no system fonts at all. ReportLab ships
    # Vera with the package, so the header keeps its real sizes there instead
    # of dropping to PIL's tiny built-in font.
    try:
        import reportlab

        path = os.path.join(os.path.dirname(reportlab.__file__), "fonts", "VeraBd.ttf" if bold else "Vera.ttf")
        return ImageFont.truetype(path, size)
    except Exception:
        pass
    try:
        return ImageFont.load_default(size)
    except TypeError:  # Pillow < 10.1
        return ImageFont.load_default()


# ---------------------------------------------------------------------------
# Color helpers
# ---------------------------------------------------------------------------

def _hex_to_rgb(hex_color: str):
    """Convert '#RRGGBB' to (R, G, B) ints. Returns a safe dark fallback on
    malformed input so rendering never crashes due to a bad settings value."""
    hex_color = (hex_color or "").lstrip("#")
    if len(hex_color) != 6:
        return (26, 26, 46)
    try:
        return (int(hex_color[0:2], 16), int(hex_color[2:4], 16), int(hex_color[4:6], 16))
    except ValueError:
        return (26, 26, 46)


# ---------------------------------------------------------------------------
# Logo helper
# ---------------------------------------------------------------------------

def _resolve_local_logo(logo_url):
    """Only load the logo if it resolves to a file already on this
    server's disk (i.e. was uploaded through this app). Deliberately does
    NOT fetch arbitrary external URLs from inside a server-side render —
    that would add a slow, unreliable, and security-sensitive network call
    (SSRF surface) to a path that needs to be fast and safe on every
    request. An external logo URL just renders as a text-only header
    instead of failing, hanging, or reaching out to an arbitrary host.
    """
    if not logo_url or "://" in logo_url:
        return None
    rel = logo_url.lstrip("/")
    if rel.startswith("media/"):
        rel = rel[len("media/"):]
    abs_path = os.path.join(django_settings.MEDIA_ROOT, rel)
    if not os.path.isfile(abs_path):
        return None
    try:
        return Image.open(abs_path).convert("RGBA")
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Drawing helpers
# ---------------------------------------------------------------------------

def _text_width(font, text):
    left, _top, right, _bottom = font.getbbox(text)
    return right - left


def _fit(text, size, bold, max_width, min_size):
    """The largest font, up to `size`, at which `text` fits in `max_width`;
    text that is still too wide at `min_size` is cut with an ellipsis."""
    while True:
        font = _load_font(size, bold)
        if _text_width(font, text) <= max_width:
            return text, font
        if size <= min_size:
            break
        size = max(min_size, size - 2)
    while text and _text_width(font, text + "…") > max_width:
        text = text[:-1]
    return text.rstrip() + "…", font


class _TextBlock:
    """Lines of text measured together, so a style can centre the block in
    the space it has instead of drawing from a fixed offset."""

    def __init__(self, max_width):
        self.max_width = max_width
        self.lines = []

    def add_name(self, name, size, color):
        """The school name. A name too long for one line at a readable size
        goes onto two, because a letterhead must never cut it short."""
        _text, font = _fit(name, size, True, self.max_width, 1)
        words = name.split()
        if font.size >= size * 0.7 or len(words) < 2:
            return self.add(name, size, color, bold=True, min_size=20)
        font = _load_font(size, True)
        cut = min(
            range(1, len(words)),
            key=lambda i: max(_text_width(font, " ".join(words[:i])), _text_width(font, " ".join(words[i:]))),
        )
        self.add(" ".join(words[:cut]), int(size * 0.8), color, bold=True)
        return self.add(" ".join(words[cut:]), int(size * 0.8), color, bold=True, gap=0)

    def add(self, text, size, color, bold=False, gap=8, min_size=20):
        if not text:
            return self
        text, font = _fit(text, size, bold, self.max_width, min_size)
        ascent, descent = font.getmetrics()
        self.lines.append((text, font, color, ascent + descent, gap if self.lines else 0))
        return self

    @property
    def height(self):
        return sum(h + gap for _t, _f, _c, h, gap in self.lines)

    def draw(self, draw, y, left=None, center=None):
        for text, font, color, h, gap in self.lines:
            y += gap
            x = left if left is not None else center - _text_width(font, text) // 2
            draw.text((x, y), text, font=font, fill=color)
            y += h
        return y


def _draw_divider(draw, width: int, height: int, style: str, color_rgb: tuple) -> None:
    """Draw a bottom-edge decorative divider on the header image.

    Placed 9 px from the bottom so it sits cleanly inside the image bounds
    while still appearing as a 'closing rule' for the header area.
    """
    y = height - 9
    if style == "solid":
        draw.line([(0, y), (width, y)], fill=color_rgb, width=2)
    elif style == "double":
        draw.line([(0, y - 4), (width, y - 4)], fill=color_rgb, width=1)
        draw.line([(0, y + 2), (width, y + 2)], fill=color_rgb, width=2)
    elif style == "dashed":
        segment, gap, x = 50, 18, 0
        while x < width:
            draw.line([(x, y), (min(x + segment, width), y)], fill=color_rgb, width=2)
            x += segment + gap
    elif style == "thick_rule":
        draw.line([(0, y - 4), (width, y - 4)], fill=color_rgb, width=5)
        draw.line([(0, y + 3), (width, y + 3)], fill=color_rgb, width=1)
    # "none" → draw nothing


def _add_watermark(img: Image.Image, text: str, color_hex: str) -> Image.Image:
    """Composite one faint line of text, slightly tilted, behind the header.

    Sized to the strip so the whole text shows whatever the header's height.
    Uses 22/255 alpha: subtle on screen, still visible on a B&W printout.
    """
    r, g, b = _hex_to_rgb(color_hex)
    text, font = _fit(text, int(img.height * 0.5), True, int(img.width * 0.8), 24)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((img.width // 2, img.height // 2), text, font=font, fill=(r, g, b, 22), anchor="mm")
    layer = layer.rotate(4, resample=Image.BICUBIC)
    return Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")


# ---------------------------------------------------------------------------
# Style renderers (private) — each returns a finished RGB image sized to its
# own content.
# ---------------------------------------------------------------------------

def _canvas(height):
    # A tall header (logo above the name) gets a wider canvas, so that on
    # paper it still spans the page instead of shrinking to a narrow block.
    width = max(HEADER_WIDTH, round(height * _MIN_ASPECT))
    img = Image.new("RGB", (width, int(height)), "white")
    return img, ImageDraw.Draw(img)


def _details(block, d, sz, color, affiliation_label="Affiliation No"):
    block.add(d["motto"], sz["sub"], color)
    block.add(d["address"], sz["small"], color)
    block.add(d["contact"], sz["small"], color)
    if d["affiliation"]:
        block.add(f"{affiliation_label}: {d['affiliation']}", sz["small"], color)
    return block


def _render_stacked(d, sz, logo, color, logo_pos, frame):
    """Classic (logo left, centre or right) and Letterpress (framed)."""
    pad = sz["pad"] + (14 if frame else 0)
    side_logo = logo if logo is not None and logo_pos in ("left", "right") else None
    reserved = (logo.width + 40) if side_logo else 0
    # Keep the text centred on the page itself, as printed letterheads do.
    block = _TextBlock(HEADER_WIDTH - 2 * (_SIDE_MARGIN + reserved))
    block.add_name(d["name"], sz["name"], color)
    _details(block, d, sz, color)

    top_logo = logo if logo is not None and side_logo is None else None
    stack = block.height + ((top_logo.height + 12) if top_logo else 0)
    inner = max(stack, side_logo.height if side_logo else 0)
    img, draw = _canvas(inner + 2 * pad)
    y = pad + (inner - stack) // 2
    if top_logo:
        img.paste(top_logo, ((img.width - top_logo.width) // 2, y), top_logo)
        y += top_logo.height + 12
    if side_logo:
        x = _SIDE_MARGIN if logo_pos == "left" else img.width - _SIDE_MARGIN - side_logo.width
        img.paste(side_logo, (x, (img.height - side_logo.height) // 2), side_logo)
    block.draw(draw, y, center=img.width // 2)
    return img


def _frame(img, color_rgb):
    draw = ImageDraw.Draw(img)
    left, right, h = _SIDE_MARGIN, img.width - _SIDE_MARGIN, img.height
    for y, width in ((8, 3), (15, 1), (h - 16, 1), (h - 9, 3)):
        draw.line([(left, y), (right, y)], fill=color_rgb, width=width)
    return img


def _render_side(d, sz, logo, color, rule_rgb=None, one_line=False):
    """Modern, Executive (with a vertical rule) and Minimal (one detail line)."""
    x = _SIDE_MARGIN + ((logo.width + 36) if logo is not None else 0)
    rule_x = x if rule_rgb else None
    if rule_rgb:
        x += 28
    block = _TextBlock(HEADER_WIDTH - _SIDE_MARGIN - x)
    block.add_name(d["name"], sz["name"], color)
    if one_line:
        block.add("  ·  ".join(p for p in (d["address"], d["contact"]) if p), sz["small"], color)
    else:
        _details(block, d, sz, color)
    inner = max(block.height, logo.height if logo is not None else 0)
    img, draw = _canvas(inner + 2 * sz["pad"])
    if logo is not None:
        img.paste(logo, (_SIDE_MARGIN, (img.height - logo.height) // 2), logo)
    if rule_rgb:
        draw.rectangle([(rule_x, sz["pad"]), (rule_x + 4, img.height - sz["pad"])], fill=rule_rgb)
    block.draw(draw, (img.height - block.height) // 2, left=x)
    return img


def _render_banner(d, sz, logo, color, color_rgb):
    """School name in white on a solid band, details on white below it."""
    pad = sz["pad"]
    reserved = (logo.width + 40) if logo is not None else 0
    head = _TextBlock(HEADER_WIDTH - 2 * (_SIDE_MARGIN + reserved))
    head.add_name(d["name"], sz["name"], "#FFFFFF")
    head.add(d["motto"], sz["sub"], "#FFFFFF")
    band = max(head.height, logo.height if logo is not None else 0) + 2 * pad
    details = _details(_TextBlock(HEADER_WIDTH - 2 * _SIDE_MARGIN), {**d, "motto": ""}, sz, color)
    img, draw = _canvas(band + (details.height + 24 if details.lines else 0))
    draw.rectangle([(0, 0), (img.width, band)], fill=color_rgb)
    if logo is not None:
        img.paste(logo, (_SIDE_MARGIN, (band - logo.height) // 2), logo)
    head.draw(draw, (band - head.height) // 2, center=img.width // 2)
    details.draw(draw, band + 12, center=img.width // 2)
    return img


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def _join_address(*parts):
    """Comma-joined address that does not repeat a city, state or PIN the
    school already typed into the address line."""
    out = ""
    for part in parts:
        part = str(part or "").strip().strip(",")
        if part and part.lower() not in out.lower():
            out = f"{out}, {part}" if out else part
    return out


def school_identity(school):
    """The school details printed on documents (Settings > School Info)."""
    from apps.tenancy.models import SchoolTenant

    tenant = SchoolTenant.objects.filter(school_id=school.id).first()

    def first(*names):
        return next((str(v).strip() for v in (getattr(tenant, n, None) for n in names) if v), "")

    return {
        "name": first("name") or school.name,
        "motto": first("motto"),
        "address": _join_address(first("campus_address"), first("city"), first("state"), first("pin_code")),
        "phone": first("school_phone", "principal_phone"),
        "email": first("school_email", "principal_email"),
        "website": first("website"),
        "affiliation": first("affiliation_number"),
        "logo_url": first("logo_url"),
    }


def render_generated_header_png(school, branding_override=None) -> bytes:
    from .models import DocumentBrandingSettings as DBS

    branding = branding_override if branding_override is not None else getattr(school, "document_branding", None)
    if branding is None:
        branding = DBS()

    d = school_identity(school)
    d["contact"] = "  |  ".join(p for p in (d["phone"], d["email"], d["website"]) if p)

    style = branding.header_style
    color = "#%02X%02X%02X" % _hex_to_rgb(branding.header_text_color)
    color_rgb = _hex_to_rgb(color)
    accent_rgb = _hex_to_rgb(branding.accent_color or color)
    sz = _SIZES.get(branding.header_size, _SIZES["standard"])

    logo = _resolve_local_logo(d["logo_url"]) if branding.show_logo else None
    if logo is not None:
        # Fit the box in both directions: a small logo is enlarged too.
        scale = min(sz["logo"] * 2 / logo.width, sz["logo"] / logo.height)
        logo = logo.resize((max(1, round(logo.width * scale)), max(1, round(logo.height * scale))), Image.LANCZOS)

    if style == DBS.STYLE_BANNER:
        img = _render_banner(d, sz, logo, color, color_rgb)
    elif style == DBS.STYLE_EXECUTIVE:
        img = _render_side(d, sz, logo, color, rule_rgb=accent_rgb)
    elif style == DBS.STYLE_LETTERPRESS:
        img = _frame(_render_stacked(d, sz, logo, color, branding.logo_position, frame=True), color_rgb)
    elif style == DBS.STYLE_MINIMAL:
        img = _render_side(d, sz, logo, color, one_line=True)
    elif style == DBS.STYLE_MODERN:
        img = _render_side(d, sz, logo, color)
    else:  # classic (default / fallback)
        img = _render_stacked(d, sz, logo, color, branding.logo_position, frame=False)

    # Letterpress has its own rules and Banner its band edge, so neither
    # takes the extra divider.
    if branding.show_divider and branding.divider_style != DBS.DIVIDER_NONE and style not in (
        DBS.STYLE_LETTERPRESS, DBS.STYLE_BANNER,
    ):
        taller = Image.new("RGB", (img.width, img.height + _DIVIDER_SPACE - sz["pad"] // 2), "white")
        taller.paste(img, (0, 0))
        _draw_divider(ImageDraw.Draw(taller), taller.width, taller.height, branding.divider_style, accent_rgb)
        img = taller

    if branding.show_watermark:
        img = _add_watermark(img, (branding.watermark_text or d["name"]).upper(), color)

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def crop_letterhead(png_bytes: bytes) -> bytes:
    """Cut an uploaded letterhead down to its header strip.

    Schools usually upload a whole A4 page: the header, then blank paper,
    then perhaps a footer. Used whole, it shrinks to a postage stamp on every
    document. The header is the first run of printed rows; it ends at the
    first blank gap taller than 7% of the page (smaller gaps, such as the one
    under a coloured bar at the very top, are part of the header). It ends
    earlier at a rule drawn across the page with clear space under it: what
    follows is the letter itself ("Ref. No. ... Date ..."), which must not
    print on every receipt. A page with no such gap (a full-page border or
    background) keeps its top quarter.
    """
    img = Image.open(io.BytesIO(png_bytes))
    if img.mode != "RGB":
        rgba = img.convert("RGBA")
        img = Image.new("RGB", rgba.size, "white")
        img.paste(rgba, (0, 0), rgba)

    ink = ImageOps.invert(img.convert("L")).point(lambda v: 255 if v > 14 else 0)
    box = ink.getbbox()
    if box is None:
        raise ValueError("The letterhead is blank.")
    top, bottom = box[1], box[3]
    if img.height > img.width * 0.5:
        gap_limit, gap, end = max(12, int(img.height * 0.07)), 0, None
        rule_gap, first_rule_row = int(img.height * 0.025), top + int(img.height * 0.05)
        start, wide = top, False  # the run of printed rows being read
        for y in range(top, bottom):
            row = ink.crop((0, y, img.width, y + 1))
            has_ink = row.getbbox() is not None
            if has_ink:
                if gap:
                    start, wide = y, False
                wide = wide or row.histogram()[255] >= img.width * 0.7
            gap = 0 if has_ink else gap + 1
            after_rule = wide and start >= first_rule_row and y - gap - start < img.height * 0.01
            if gap >= gap_limit or (after_rule and gap >= rule_gap):
                end = y - gap + 1
                break
        limit = top + int(img.height * 0.35)
        bottom = end if end is not None and end <= limit else min(bottom, top + img.height // 4)
    margin = max(4, img.width // 200)
    img = img.crop((0, max(0, top - margin), img.width, min(img.height, bottom + margin)))
    if img.width > 2000:
        img = img.resize((2000, max(1, round(img.height * 2000 / img.width))), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def rasterize_pdf_first_page(file_bytes: bytes, dpi: int = 240) -> bytes:
    """Render the first page of an uploaded letterhead PDF to a PNG using
    PyMuPDF — no external system binaries (e.g. poppler) required, so this
    works the same on every deployment target without extra setup."""
    import fitz  # PyMuPDF

    doc = fitz.open(stream=file_bytes, filetype="pdf")
    try:
        if doc.page_count == 0:
            raise ValueError("PDF has no pages.")
        page = doc.load_page(0)
        zoom = dpi / 72
        matrix = fitz.Matrix(zoom, zoom)
        pixmap = page.get_pixmap(matrix=matrix, alpha=False)
        return pixmap.tobytes("png")
    finally:
        doc.close()


def normalize_image_to_png(file_bytes: bytes) -> bytes:
    """Re-encode an uploaded image (JPEG/PNG/etc.) to PNG for a single
    consistent stored format, regardless of what the school uploaded."""
    img = Image.open(io.BytesIO(file_bytes))
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def get_header_image_bytes(school) -> bytes:
    """The one function every consumer should go through — directly from
    Python (server-side PDF generation), or via
    DocumentBrandingHeaderImageView over HTTP for frontend callers."""
    from .models import DocumentBrandingSettings

    branding = getattr(school, "document_branding", None)
    if (
        branding is not None
        and branding.header_mode == DocumentBrandingSettings.MODE_UPLOADED
        and branding.letterhead_rendered_image
    ):
        branding.letterhead_rendered_image.open("rb")
        try:
            data = branding.letterhead_rendered_image.read()
        finally:
            branding.letterhead_rendered_image.close()
        # Letterheads uploaded before cropping existed were stored as the
        # whole page; cut those down here too.
        with Image.open(io.BytesIO(data)) as stored:
            whole_page = stored.height > stored.width * 0.5
        return crop_letterhead(data) if whole_page else data
    return render_generated_header_png(school)


def reportlab_header(school, max_width, max_height=None):
    """The school header as ReportLab flowables, for PDFs built on the
    server. Returns [] if it cannot be built, so a branding problem never
    stops someone downloading their document."""
    if school is None:
        return []
    from reportlab.lib.units import mm
    from reportlab.platypus import Image as PdfImage
    from reportlab.platypus import Spacer

    try:
        image = PdfImage(
            io.BytesIO(get_header_image_bytes(school)),
            width=max_width, height=max_height or 46 * mm, kind="proportional",
        )
    except Exception:
        logger.exception("Could not build the document header for school %s", school.pk)
        return []
    return [image, Spacer(1, 10)]


def declaration_text(school, kind, fallback, **names):
    """The school's own declaration for a document (Settings > Document
    Branding), or the fallback, ready for a ReportLab Paragraph. `names` fills
    placeholders like {staffName}."""
    import re
    from xml.sax.saxutils import escape

    from .models import DocumentBrandingSettings

    branding = DocumentBrandingSettings.objects.filter(school=school).first() if school else None
    text = (getattr(branding, f"declaration_{kind}", "") or "").strip() or fallback
    for key, value in names.items():
        text = re.sub(r"\{\s*%s\s*\}" % key, lambda _m, v=value: v, text, flags=re.IGNORECASE)
    return escape(text).replace("\r\n", "\n").replace("\n", "<br/>")
