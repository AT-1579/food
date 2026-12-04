"""HTTP client for sending Raspberry Pi captured food data to Google Apps Script."""

import json
from pathlib import Path
from typing import Any, Dict, Optional
from urllib import request

from .camera_capture import prepare_image_for_upload
from .config import HardwareConfig


class FoodRescuePiClient:
    """Sends real camera + load-cell food listing payloads to Google Apps Script."""

    def __init__(self, config: HardwareConfig):
        self.config = config

    def publish_listing(
        self,
        *,
        food_name: str,
        quantity_kg: float,
        prepared_at: str,
        pickup_deadline: str,
        pickup_address: Optional[str] = None,
        description: str = "",
        category: str = "Cooked Meals",
        servings: int = 0,
        image_path: Optional[Path] = None,
    ) -> Dict[str, Any]:
        if not self.config.apps_script_url:
            raise ValueError("FOODRESCUE_APPS_SCRIPT_URL is not configured.")
        if not self.config.pi_api_key:
            raise ValueError("FOODRESCUE_PI_API_KEY is not configured.")
        if not self.config.provider_email:
            raise ValueError("FOODRESCUE_PROVIDER_EMAIL is not configured.")
        if quantity_kg <= 0:
            raise ValueError("Measured weight (quantity_kg) must be greater than zero.")

        payload: Dict[str, Any] = {
            "action": "piIngestListing",
            "pi_api_key": self.config.pi_api_key,
            "provider_email": self.config.provider_email,
            "food_name": food_name,
            "category": category,
            "quantity_kg": round(float(quantity_kg), 2),
            "servings": max(0, int(servings)),
            "prepared_at": prepared_at,
            "pickup_deadline": pickup_deadline,
            "pickup_address": pickup_address or self.config.default_pickup_address,
            "description": description,
        }

        if image_path is not None:
            encoded, mime = prepare_image_for_upload(image_path)
            payload["image_base64"] = encoded
            payload["image_mime"] = mime
            payload["image_name"] = image_path.name

        data = json.dumps(payload).encode("utf-8")
        req = request.Request(
            self.config.apps_script_url,
            data=data,
            headers={"Content-Type": "text/plain;charset=utf-8"},
            method="POST",
        )
        with request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
