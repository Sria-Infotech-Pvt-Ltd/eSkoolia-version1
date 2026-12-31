"""The one rule for papers people upload: which files the school keeps."""
import os

from django.conf import settings
from PIL import Image, UnidentifiedImageError

CONTENT_TYPES = {"application/pdf", "image/jpeg", "image/png", "image/jpg"}
ENDINGS = {".pdf", ".jpg", ".jpeg", ".png"}
MAX_BYTES = 5 * 1024 * 1024


def upload_problem(file):
    """What is wrong with an uploaded paper, in words; empty when it can be kept."""
    if file.size > MAX_BYTES:
        return "File size must be 5 MB or less."
    if (file.content_type or "") not in CONTENT_TYPES or os.path.splitext(file.name or "")[1].lower() not in ENDINGS:
        return "Only PDF, JPEG, and PNG files are allowed."
    return ""


def save_picture(file, folder, name, longest=1200, max_mb=5):
    """Keep an uploaded logo as a PNG under MEDIA_ROOT/folder and give its address. Raises ValueError with what is wrong, in words.

    The picture is opened and written again, so what is stored is a real picture that also prints on PDFs.
    """
    if file is None:
        raise ValueError("Choose a picture first.")
    if file.size > max_mb * 1024 * 1024:
        raise ValueError(f"The picture must be {max_mb} MB or less.")
    try:
        picture = Image.open(file)
        if picture.format not in ("PNG", "JPEG", "WEBP"):
            raise UnidentifiedImageError
        picture = picture.convert("RGBA")
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise ValueError("Choose a PNG, JPG or WEBP picture.") from None
    picture.thumbnail((longest, longest))
    os.makedirs(os.path.join(settings.MEDIA_ROOT, folder), exist_ok=True)
    picture.save(os.path.join(settings.MEDIA_ROOT, folder, f"{name}.png"), "PNG")
    return f"{settings.MEDIA_URL}{folder}/{name}.png"
