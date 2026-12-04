"""HX711 Load Cell Amplifier interface for Raspberry Pi 5."""

from statistics import median
from typing import Optional

from .config import HardwareConfig, HardwareNotAvailableError


class LoadCellSensor:
    """Reads real food weight measurements from a load cell via HX711 on Pi GPIO."""

    def __init__(self, config: HardwareConfig):
        self.config = config
        self._hx = None
        self._tare_offset: float = 0.0

    def _ensure_driver(self) -> None:
        if self._hx is not None:
            return
        try:
            # On Raspberry Pi 5, lgpio / rpi-lgpio + hx711 driver is required.
            from hx711 import HX711  # type: ignore
        except ImportError as exc:
            raise HardwareNotAvailableError(
                "HX711 driver is not available. Connect HX711 on Raspberry Pi 5 and install Pi dependencies."
            ) from exc

        self._hx = HX711(
            dout_pin=self.config.hx711_dout_pin,
            pd_sck_pin=self.config.hx711_sck_pin,
        )

    def tare(self, samples: int = 15) -> float:
        """Zero the scale with an empty tray and store the tare offset."""
        self._ensure_driver()
        raw_values = self._hx.get_raw_data(times=samples)
        if not raw_values:
            raise HardwareNotAvailableError("No signal received from HX711 during tare.")
        self._tare_offset = float(median(raw_values))
        return self._tare_offset

    def read_weight_kg(self, samples: int = 10) -> float:
        """Return median-filtered weight in kilograms from the physical load cell."""
        self._ensure_driver()
        if self.config.hx711_reference_unit <= 0:
            raise ValueError("hx711_reference_unit must be calibrated and positive.")

        raw_values = self._hx.get_raw_data(times=samples)
        if not raw_values:
            raise HardwareNotAvailableError("No weight data returned from HX711 sensor.")

        net_raw = float(median(raw_values)) - self._tare_offset
        grams = net_raw / self.config.hx711_reference_unit
        kg = max(0.0, round(grams / 1000.0, 3))
        return kg
