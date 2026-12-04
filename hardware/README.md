# Raspberry Pi 5 Hardware Integration (`hardware/`)

This package isolates all Raspberry Pi 5 hardware code from the web application so development on Windows 11 stays clean and hardware modules can be deployed directly onto Raspberry Pi OS later.

## Target Hardware

- **Raspberry Pi 5 Model B**
- **Raspberry Pi Camera Module** (accessed via `picamera2`)
- **Load Cell + HX711 Amplifier** (connected to Pi 5 GPIO pins via `rpi-lgpio` + `hx711`)

## Design Principles

- **No fake sensor readings**: If physical camera or HX711 hardware is absent (such as on a Windows 11 laptop), `HardwareNotAvailableError` is raised explicitly.
- **Direct Google Apps Script Integration**: Captured photographs (base64 JPEG) and measured weights (kg) are posted via HTTP to the `piIngestListing` endpoint in `gas/FoodAndRequests.gs`.
- **Optional Local Flask Bridge**: `hardware/flask_bridge.py` retains Flask solely as an on-device station controller (`/api/health`, `/api/tare`, `/api/capture-and-publish`).

## Environment Variables (Set on the Pi)

- `FOODRESCUE_APPS_SCRIPT_URL`: Your deployed Google Apps Script Web App `/exec` URL.
- `FOODRESCUE_PI_API_KEY`: Matches the `PI_API_KEY` Script Property in Google Apps Script.
- `FOODRESCUE_PROVIDER_EMAIL`: Registered provider email associated with the hardware station.
- `FOODRESCUE_PICKUP_ADDRESS`: Default pickup location for that station.
- `FOODRESCUE_HX711_DOUT` (default `5`), `FOODRESCUE_HX711_SCK` (default `6`), `FOODRESCUE_HX711_REF_UNIT` (calibrated scale factor).
