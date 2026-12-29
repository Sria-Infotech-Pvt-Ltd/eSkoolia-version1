"""The one rule for papers people upload: which files the school keeps."""
import os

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
