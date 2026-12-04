"""FoodRescue configuration for Flask and Google Apps Script integration."""

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
SECRET_FILE = BASE_DIR / ".flask_secret"


def get_flask_secret() -> str:
    """Load Flask session secret from env or a local instance-only secret file."""
    env_secret = os.environ.get("FOODRESCUE_SECRET", "").strip()
    if env_secret:
        return env_secret
    if SECRET_FILE.exists():
        stored = SECRET_FILE.read_text(encoding="utf-8").strip()
        if stored:
            return stored
    generated = secrets.token_hex(32)
    SECRET_FILE.write_text(generated, encoding="utf-8")
    return generated


# Google Apps Script Web App deployment URL (override with FOODRESCUE_APPS_SCRIPT_URL env var)
APPS_SCRIPT_URL = os.environ.get(
    "FOODRESCUE_APPS_SCRIPT_URL",
    "https://script.google.com/macros/s/AKfycbwo_ZSgQ8kvEdgGu3WtFZ-P8mA_tLeec0DqonlRmWHeEGZiDe9JCyCUSGvQwL-yJYWd/exec",
).strip()

REQUEST_TIMEOUT_SECONDS = int(os.environ.get("FOODRESCUE_API_TIMEOUT", "25"))
ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}
MAX_IMAGE_BYTES = 4 * 1024 * 1024
