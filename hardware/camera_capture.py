"""Raspberry Pi Camera Module capture and image preprocessing."""

import base64
from datetime import datetime
from io import BytesIO
from pathlib import Path
from typing import Tuple

from .config import HardwareConfig, HardwareNotAvailableError


class CameraCapture:
    """Interfaces with Raspberry Pi Camera Module (picamera2) on Raspberry Pi OS."""

    def __init__(self, config: HardwareConfig):
        self.config = config
        self.capture_dir = Path(config.capture_dir)

    def capture_image_file(self) -> Path:
        """Capture a single still image from the Raspberry Pi Camera Module."""
        try:
            from picamera2 import Picamera2  # type: ignore
        except ImportError as exc:
            raise HardwareNotAvailableError(
                "picamera2 is not installed or this code is not running on Raspberry Pi OS."
            ) from exc

        self.capture_dir.mkdir(parents=True, exist_ok=True)
        out_path = self.capture_dir / f"food_{datetime.now().strftime('%Y%m%d_%H%M%S')}.jpg"

        picam2 = Picamera2()
        try:
            cam_config = picam2.create_still_configuration(
                main={"size": (self.config.camera_width, self.config.camera_height)}
            )
            picam2.configure(cam_config)
            picam2.start()
            picam2.capture_file(str(out_path))
        finally:
            picam2.stop()
            picam2.close()

        return out_path


def prepare_image_for_upload(image_path: Path, max_dim: int = 1024, quality: int = 80) -> Tuple[str, str]:
    """Resize/compress an existing food photograph into base64 JPEG for upload."""
    if not image_path.exists():
        raise FileNotFoundError(f"Captured image not found: {image_path}")

    try:
        from PIL import Image  # type: ignore
    except ImportError:
        raw_bytes = image_path.read_bytes()
        return base64.b64encode(raw_bytes).decode("ascii"), "image/jpeg"

    with Image.open(image_path) as img:
        rgb = img.convert("RGB")
        rgb.thumbnail((max_dim, max_dim))
        buffer = BytesIO()
        rgb.save(buffer, format="JPEG", quality=quality, optimize=True)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
        return encoded, "image/jpeg"
