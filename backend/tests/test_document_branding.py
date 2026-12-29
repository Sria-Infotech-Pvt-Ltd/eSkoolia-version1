"""The school's header and wording must reach every printed document, whoever prints it."""
from datetime import datetime, timezone
import io

import fitz
import pytest
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image
from rest_framework.test import APIClient

from apps.reports.export_utils import export_pdf
from apps.settings import branding
from apps.settings.models import DocumentBrandingSettings
from apps.tenancy.models import School

pytestmark = pytest.mark.django_db

BASE = "/api/v1/settings/document-branding/"


def size(png):
    return Image.open(io.BytesIO(png)).size


def client_for(school, username):
    user = get_user_model().objects.create_user(username=username, email=f"{username}@example.com", password="TestPass@123", school=school)
    client = APIClient()
    client.force_authenticate(user)
    return client


def test_staff_without_settings_access_still_get_header_and_wording(school):
    DocumentBrandingSettings.objects.create(school=school, declaration_fee_receipt="Fees are not refundable.")
    client = client_for(school, "cashier")
    assert client.get(BASE).status_code == 403
    assert client.get(f"{BASE}header-image/").status_code == 200
    info = client.get(f"{BASE}print-info/").data
    assert info["school"]["name"] == school.name
    assert info["declarations"]["fee_receipt"] == "Fees are not refundable."


def test_wording_stays_inside_its_own_school(school):
    DocumentBrandingSettings.objects.create(school=school, declaration_payslip="Only ours.")
    other = School.objects.create(name="Other School", code="OTHER-BRAND")
    info = client_for(other, "elsewhere").get(f"{BASE}print-info/").data
    assert info["school"]["name"] == "Other School" and info["declarations"]["payslip"] == ""


@pytest.mark.parametrize("style", [value for value, _ in DocumentBrandingSettings._meta.get_field("header_style").choices])
def test_every_style_fits_its_content(school, style):
    DocumentBrandingSettings.objects.create(school=school, header_style=style)
    school.name = "Sri Venkateswara Vidya Mandir International English Medium High School and Junior College"
    width, height = size(branding.render_generated_header_png(school))
    assert width >= 1600 and 4 < width / height < 16


def test_letterhead_keeps_only_the_top_band():
    page = Image.new("RGB", (1240, 1754), "white")
    page.paste("navy", (100, 60, 1100, 200))
    page.paste("navy", (100, 1650, 1100, 1700))  # footer
    raw = io.BytesIO()
    page.save(raw, "PNG")
    assert 140 <= size(branding.crop_letterhead(raw.getvalue()))[1] < 400
    blank = io.BytesIO()
    Image.new("RGB", (1240, 1754), "white").save(blank, "PNG")
    with pytest.raises(ValueError):
        branding.crop_letterhead(blank.getvalue())


def test_letterhead_stops_at_its_rule_and_leaves_out_the_reference_line():
    page = Image.new("RGB", (1240, 1754), "white")
    page.paste("green", (0, 0, 1240, 20))  # coloured bar at the very top
    page.paste("black", (100, 80, 700, 200))  # name
    page.paste("grey", (100, 270, 1130, 272))  # rule, thicker at one end
    page.paste("green", (100, 269, 300, 273))
    page.paste("black", (100, 345, 500, 360))  # Ref. No.
    page.paste("green", (0, 1650, 1240, 1754))  # footer
    raw = io.BytesIO()
    page.save(raw, format="PNG")
    assert 273 <= size(branding.crop_letterhead(raw.getvalue()))[1] < 300


def test_blank_letterhead_upload_is_refused(admin_client):
    blank = io.BytesIO()
    Image.new("RGB", (800, 1000), "white").save(blank, "PNG")
    response = admin_client.post(f"{BASE}upload-letterhead/", {"file": SimpleUploadedFile("a.png", blank.getvalue(), "image/png")}, format="multipart")
    assert response.status_code == 400


def test_wide_report_stays_on_the_page_under_the_school_header(school):
    columns = [(f"Column number {n}", f"c{n}") for n in range(14)]
    rows = [{f"c{n}": datetime(2026, 12, 28, 11, tzinfo=timezone.utc) if n == 1 else f"A fairly long value {n}" for n in range(14)}] * 60
    response = export_pdf(rows, columns, "wide.pdf", "Wide report", school=school)
    document = fitz.open(stream=response.content, filetype="pdf")
    assert document[0].get_images()
    for page in document:
        for word in page.get_text("words"):
            assert 0 <= word[0] and word[2] <= page.rect.width
    text = document[0].get_text()
    assert "28-12-2026" in text and "T11:00" not in text


def test_filled_staff_form_copes_with_any_typed_text(admin_client, school):
    DocumentBrandingSettings.objects.create(school=school, declaration_staff_onboarding="I, {staffName}, agree.\nFees < Rs. 5 & more. Signed {staffName}.")
    response = admin_client.post("/api/v1/hr/onboard/filled-form/", {
        "form_data": {"first_name": "Asha <b", "last_name": "& Rao", "joining_date": "2026-06-01", "basic_salary_input": "20000"},
    }, format="json")
    assert response.status_code == 200
    text = "".join(page.get_text() for page in fitz.open(stream=response.content, filetype="pdf"))
    assert "I, Asha <b & Rao, agree.\nFees < Rs. 5 & more. Signed Asha <b & Rao." in text
    assert "01-06-2026" in text and "Rs." in text
    assert school.name in text
