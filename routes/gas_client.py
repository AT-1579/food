"""Thin HTTP proxy client for the FoodRescue Google Apps Script Web App API."""

import json
from typing import Any, Dict, Optional
from urllib import error, parse, request

from config import APPS_SCRIPT_URL, REQUEST_TIMEOUT_SECONDS

AUTH_ERROR_PHRASES = (
    "please log in",
    "session expired",
    "account is unavailable",
    "admin access denied",
    "account is blocked",
)


class GasApiError(RuntimeError):
    """Raised when the Google Apps Script Web App returns an error or cannot be reached."""

    def __init__(self, message: str, *, is_auth_error: bool = False):
        super().__init__(message)
        self.is_auth_error = is_auth_error


def _ensure_url() -> str:
    if not APPS_SCRIPT_URL:
        raise GasApiError(
            "Google Apps Script deployment URL is missing. Set FOODRESCUE_APPS_SCRIPT_URL or APPS_SCRIPT_URL in config.py."
        )
    return APPS_SCRIPT_URL


def _parse_response(raw_text: str) -> Any:
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise GasApiError("Invalid JSON response received from Google Apps Script.") from exc

    if not isinstance(parsed, dict):
        raise GasApiError("Unexpected response format from Google Apps Script.")

    if not parsed.get("success"):
        msg = str(parsed.get("message") or "Google Apps Script request failed.")
        lower = msg.lower()
        is_auth = any(phrase in lower for phrase in AUTH_ERROR_PHRASES)
        raise GasApiError(msg, is_auth_error=is_auth)

    return parsed.get("data")


def gas_get(action: str, params: Optional[Dict[str, Any]] = None) -> Any:
    """Perform a GET request against the Google Apps Script Web App."""
    base_url = _ensure_url()
    query = {"action": action}
    if params:
        for k, v in params.items():
            if v is not None and v != "":
                query[k] = str(v)

    full_url = f"{base_url}?{parse.urlencode(query)}"
    req = request.Request(full_url, method="GET")

    try:
        with request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
            raw = resp.read().decode("utf-8")
    except (error.URLError, error.HTTPError, TimeoutError) as exc:
        raise GasApiError(f"Unable to reach Google Sheets backend: {exc}") from exc

    return _parse_response(raw)


def gas_post(action: str, data: Optional[Dict[str, Any]] = None, token: str = "") -> Any:
    """Perform a POST request against the Google Apps Script Web App."""
    base_url = _ensure_url()
    body = {
        "action": action,
        "token": token or "",
        "data": data or {},
    }
    encoded = json.dumps(body).encode("utf-8")
    req = request.Request(
        base_url,
        data=encoded,
        headers={"Content-Type": "text/plain;charset=utf-8"},
        method="POST",
    )

    try:
        with request.urlopen(req, timeout=REQUEST_TIMEOUT_SECONDS) as resp:
            raw = resp.read().decode("utf-8")
    except (error.URLError, error.HTTPError, TimeoutError) as exc:
        raise GasApiError(f"Unable to reach Google Sheets backend: {exc}") from exc

    return _parse_response(raw)
