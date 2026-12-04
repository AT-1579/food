"""Configuration for Raspberry Pi 5 FoodRescue hardware station."""

from dataclasses import dataclass
import os


class HardwareNotAvailableError(RuntimeError):
    """Raised when physical Pi camera or HX711 load-cell hardware is unavailable."""


@dataclass(frozen=True)
class HardwareConfig:
    apps_script_url: str = os.environ.get("FOODRESCUE_APPS_SCRIPT_URL", "")
    pi_api_key: str = os.environ.get("FOODRESCUE_PI_API_KEY", "")
    provider_email: str = os.environ.get("FOODRESCUE_PROVIDER_EMAIL", "")
    default_pickup_address: str = os.environ.get("FOODRESCUE_PICKUP_ADDRESS", "")

    # Camera settings (Raspberry Pi Camera Module)
    camera_width: int = int(os.environ.get("FOODRESCUE_CAM_WIDTH", "1280"))
    camera_height: int = int(os.environ.get("FOODRESCUE_CAM_HEIGHT", "720"))
    capture_dir: str = os.environ.get("FOODRESCUE_CAPTURE_DIR", "captures")

    # HX711 Load Cell GPIO pins (BCM numbering for Raspberry Pi 5)
    hx711_dout_pin: int = int(os.environ.get("FOODRESCUE_HX711_DOUT", "5"))
    hx711_sck_pin: int = int(os.environ.get("FOODRESCUE_HX711_SCK", "6"))
    hx711_reference_unit: float = float(os.environ.get("FOODRESCUE_HX711_REF_UNIT", "1.0"))
