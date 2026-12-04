"""Optional Flask local hardware bridge for the Raspberry Pi 5 station.

Runs exclusively on the Raspberry Pi hardware node to expose local endpoints
for triggering the Pi Camera and HX711 load cell and forwarding real readings
to the Google Apps Script API.
"""

from flask import Flask, jsonify, request

from .camera_capture import CameraCapture
from .config import HardwareConfig, HardwareNotAvailableError
from .pi_client import FoodRescuePiClient
from .weight_sensor import LoadCellSensor

config = HardwareConfig()
camera = CameraCapture(config)
scale = LoadCellSensor(config)
client = FoodRescuePiClient(config)

bridge_app = Flask(__name__)


@bridge_app.get("/api/health")
def health():
    return jsonify({
        "ok": True,
        "service": "FoodRescue Raspberry Pi Hardware Bridge",
        "apps_script_configured": bool(config.apps_script_url),
        "pi_api_key_configured": bool(config.pi_api_key),
    })


@bridge_app.post("/api/tare")
def tare_scale():
    try:
        offset = scale.tare()
        return jsonify({"ok": True, "tare_offset": offset})
    except HardwareNotAvailableError as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503


@bridge_app.post("/api/capture-and-publish")
def capture_and_publish():
    body = request.get_json(silent=True) or {}
    required = ["food_name", "prepared_at", "pickup_deadline"]
    missing = [k for k in required if not body.get(k)]
    if missing:
        return jsonify({"ok": False, "error": f"Missing fields: {', '.join(missing)}"}), 400

    try:
        weight_kg = scale.read_weight_kg()
        image_path = camera.capture_image_file()
        result = client.publish_listing(
            food_name=str(body["food_name"]),
            quantity_kg=weight_kg,
            prepared_at=str(body["prepared_at"]),
            pickup_deadline=str(body["pickup_deadline"]),
            pickup_address=body.get("pickup_address"),
            description=str(body.get("description", "")),
            category=str(body.get("category", "Cooked Meals")),
            servings=int(body.get("servings", 0) or 0),
            image_path=image_path,
        )
        return jsonify(result), 200 if result.get("ok") else 400
    except (HardwareNotAvailableError, ValueError) as exc:
        return jsonify({"ok": False, "error": str(exc)}), 503


if __name__ == "__main__":
    bridge_app.run(host="127.0.0.1", port=5050, debug=False)
