#!/usr/bin/env python
import os
import sys
from pathlib import Path


def main() -> None:
    try:
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parent / ".env")  # may name the settings to use, so it is read first
    except ImportError:
        pass  # Django's own message below says what is missing
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.local")
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError("Django is not installed.") from exc
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    main()
