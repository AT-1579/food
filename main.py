import base64
from datetime import datetime
from functools import wraps
from flask import Flask, abort, flash, g, jsonify, redirect, render_template, request, session, url_for

from config import ALLOWED_IMAGE_EXTENSIONS, MAX_IMAGE_BYTES, get_flask_secret
from routes.gas_client import GasApiError, gas_get, gas_post

app = Flask(__name__)
app.config["SECRET_KEY"] = get_flask_secret()
app.config["MAX_CONTENT_LENGTH"] = 5 * 1024 * 1024


def _clear_session_with_notice(message: str, category: str = "warning") -> None:
    session.clear()
    flash(message, category)


def _handle_gas_error(err: GasApiError):
    if err.is_auth_error:
        _clear_session_with_notice(str(err), "warning")
        return redirect(url_for("login"))
    flash(str(err), "danger")
    return None


@app.before_request
def load_user():
    user = session.get("user")
    token = session.get("token")
    if isinstance(user, dict) and token:
        g.user = user
    else:
        g.user = None


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not g.user or not session.get("token"):
            flash("Please sign in to continue.", "warning")
            return redirect(url_for("login"))
        return view(*args, **kwargs)
    return wrapped


def roles_required(*roles):
    normalized = {r.lower() for r in roles}

    def decorator(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            if not g.user or not session.get("token"):
                flash("Please sign in to continue.", "warning")
                return redirect(url_for("login"))
            user_role = str(g.user.get("Role", "")).strip().lower()
            if user_role not in normalized:
                abort(403)
            return view(*args, **kwargs)
        return wrapped
    return decorator


def _allowed_image(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_IMAGE_EXTENSIONS


def _to_float(val, default=0.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _format_gas_dt(raw_dt: str) -> str:
    """Normalize HTML datetime-local (YYYY-MM-DDTHH:MM) to YYYY-MM-DD HH:MM:SS."""
    val = str(raw_dt or "").strip()
    if not val:
        return ""
    if "T" in val and len(val) == 16:
        return val.replace("T", " ") + ":00"
    return val.replace("T", " ")


@app.route("/")
def index():
    listings = []
    try:
        raw_foods = gas_get("listFoods") or []
        if isinstance(raw_foods, list):
            listings = raw_foods
    except GasApiError as err:
        flash(f"Could not load live listings from Google Sheets: {err}", "warning")

    total_kg = sum(_to_float(item.get("Quantity_KG")) for item in listings)
    stats = {
        "available": len(listings),
        "kg": round(total_kg, 1),
        "categories": len({item.get("Food_Category") for item in listings if item.get("Food_Category")}),
    }
    return render_template("index.html", listings=listings[:6], stats=stats)


@app.route("/register", methods=["GET", "POST"])
def register():
    if g.user:
        return redirect(url_for("admin_dashboard" if g.user.get("Role") == "Admin" else "dashboard"))

    form_data = {}
    if request.method == "POST":
        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        phone = request.form.get("phone", "").strip()
        role = request.form.get("role", "").strip()
        organization = request.form.get("organization", "").strip()
        address = request.form.get("address", "").strip()
        password = request.form.get("password", "")
        form_data = {
            "name": name,
            "email": email,
            "phone": phone,
            "role": role,
            "organization": organization,
            "address": address,
        }

        if not name or not email or not phone or len(password) < 8 or role not in {"Provider", "NGO", "Volunteer"}:
            flash("Enter all required fields. Phone is required and password must contain at least 8 characters.", "danger")
            return render_template("register.html", form=form_data)

        try:
            res = gas_post(
                "register",
                {
                    "name": name,
                    "email": email,
                    "phone": phone,
                    "password": password,
                    "role": role,
                    "organization": "" if role == "Volunteer" else organization,
                    "address": address,
                },
            )
            msg = res.get("message") if isinstance(res, dict) else "Registration successful."
            flash(f"{msg} Accounts require admin verification before full access.", "success")
            return redirect(url_for("login"))
        except GasApiError as err:
            flash(str(err), "danger")
            return render_template("register.html", form=form_data)

    return render_template("register.html", form=form_data)


@app.route("/login", methods=["GET", "POST"])
def login():
    if g.user:
        return redirect(url_for("admin_dashboard" if g.user.get("Role") == "Admin" else "dashboard"))

    entered_email = ""
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        entered_email = email

        if not email or not password:
            flash("Email and password are required.", "danger")
            return render_template("login.html", email=entered_email)

        try:
            res = gas_post("login", {"email": email, "password": password})
            token = res.get("token") if isinstance(res, dict) else ""
            user = res.get("user") if isinstance(res, dict) else None
            if not token or not isinstance(user, dict):
                flash("Authentication response was incomplete. Please try again.", "danger")
                return render_template("login.html", email=entered_email)

            session.clear()
            session["token"] = token
            session["user"] = {
                "User_ID": user.get("User_ID", ""),
                "Full_Name": user.get("Full_Name", ""),
                "Email": user.get("Email", email),
                "Role": user.get("Role", ""),
                "Verification_Status": user.get("Verification_Status", "Pending"),
            }
            flash(f"Welcome back, {session['user']['Full_Name'] or session['user']['Email']}!", "success")
            if session["user"]["Role"] == "Admin":
                return redirect(url_for("admin_dashboard"))
            return redirect(url_for("dashboard"))
        except GasApiError as err:
            flash(str(err), "danger")
            return render_template("login.html", email=entered_email)

    return render_template("login.html", email=entered_email)


@app.route("/logout", methods=["POST", "GET"])
def logout():
    token = session.get("token", "")
    if token:
        try:
            gas_post("logout", {}, token=token)
        except GasApiError:
            pass
    session.clear()
    flash("You have been signed out.", "info")
    return redirect(url_for("login"))


def _sync_session_verification(data: dict) -> None:
    """Keep Verification_Status in Flask session aligned with latest Google Sheets state."""
    fresh_user = data.get("user") if isinstance(data, dict) else None
    if isinstance(fresh_user, dict) and isinstance(session.get("user"), dict):
        updated = dict(session["user"])
        if fresh_user.get("Verification_Status"):
            updated["Verification_Status"] = fresh_user["Verification_Status"]
        if fresh_user.get("Full_Name"):
            updated["Full_Name"] = fresh_user["Full_Name"]
        session["user"] = updated
        g.user = updated


def _build_dashboard_payload(role: str, data: dict) -> dict:
    if role == "Admin":
        return {
            "role": "Admin",
            "user": g.user,
            "stats": data.get("stats", {}),
            "users": data.get("users", []),
            "admins": data.get("admins", []),
            "listings": data.get("foods", []),
            "requests": data.get("requests", []),
            "collections": data.get("collections", []),
            "logs": data.get("logs", []),
        }

    if role == "Provider":
        foods = data.get("foods", [])
        food_map = {f.get("Food_ID"): f for f in foods}
        requests_list = data.get("requests", [])
        for r in requests_list:
            matched = food_map.get(r.get("Food_ID"), {})
            r.setdefault("Food_Name", matched.get("Food_Name", r.get("Food_ID", "")))
        collections = data.get("collections", [])
        return {
            "role": "Provider",
            "user": g.user,
            "listings": foods,
            "pickup_requests": requests_list,
            "collections": collections,
        }

    available_foods = data.get("availableFoods", [])
    requests_list = data.get("requests", [])
    collections = data.get("collections", [])
    food_map = {f.get("Food_ID"): f for f in available_foods}
    for r in requests_list:
        matched = food_map.get(r.get("Food_ID"), {})
        r.setdefault("Food_Name", matched.get("Food_Name", r.get("Food_ID", "")))
    return {
        "role": role,
        "user": g.user,
        "listings": available_foods,
        "requests": requests_list,
        "collections": collections,
    }


@app.route("/dashboard")
@login_required
def dashboard():
    if g.user.get("Role") == "Admin":
        return redirect(url_for("admin_dashboard"))

    try:
        data = gas_post("dashboard", {}, token=session["token"]) or {}
        _sync_session_verification(data)
    except GasApiError as err:
        auth_redir = _handle_gas_error(err)
        if auth_redir:
            return auth_redir
        data = {}

    payload = _build_dashboard_payload(g.user.get("Role", ""), data)
    if g.user.get("Role") == "Provider":
        return render_template(
            "provider_dashboard.html",
            listings=payload["listings"],
            pickup_requests=payload["pickup_requests"],
            collections=payload["collections"],
        )

    return render_template(
        "receiver_dashboard.html",
        listings=payload["listings"],
        requests=payload["requests"],
        collections=payload["collections"],
    )


@app.route("/admin")
@roles_required("Admin")
def admin_dashboard():
    try:
        data = gas_post("dashboard", {}, token=session["token"]) or {}
    except GasApiError as err:
        auth_redir = _handle_gas_error(err)
        if auth_redir:
            return auth_redir
        data = {}

    payload = _build_dashboard_payload("Admin", data)
    return render_template(
        "admin_dashboard.html",
        stats=payload["stats"],
        users=payload["users"],
        admins=payload["admins"],
        listings=payload["listings"],
        requests=payload["requests"],
        collections=payload["collections"],
        logs=payload["logs"],
    )


@app.route("/api/dashboard-sync")
def api_dashboard_sync():
    """Lightweight JSON endpoint polled every 15s by all role dashboards."""
    if not g.user or not session.get("token"):
        return jsonify({"ok": False, "auth_error": True, "message": "Please sign in to continue."}), 401

    try:
        data = gas_post("dashboard", {}, token=session["token"]) or {}
        _sync_session_verification(data)
        payload = _build_dashboard_payload(g.user.get("Role", ""), data)
        payload["ok"] = True
        payload["synced_at"] = datetime.now().strftime("%H:%M:%S")
        return jsonify(payload), 200
    except GasApiError as err:
        if err.is_auth_error:
            session.clear()
            return jsonify({"ok": False, "auth_error": True, "message": str(err)}), 401
        return jsonify({"ok": False, "auth_error": False, "message": str(err)}), 502


@app.route("/admin/user/<user_id>/verify", methods=["POST"])
@roles_required("Admin")
def verify_user(user_id):
    status = request.form.get("status", "Verified").strip()
    if status not in {"Verified", "Rejected"}:
        abort(400)
    try:
        res = gas_post("verifyUser", {"userId": user_id, "status": status}, token=session["token"])
        flash(res.get("message", f"User verification set to {status}."), "success")
    except GasApiError as err:
        auth_redir = _handle_gas_error(err)
        if auth_redir:
            return auth_redir
    return redirect(url_for("admin_dashboard"))


@app.route("/admin/user/<user_id>/account-status", methods=["POST"])
@roles_required("Admin")
def set_user_account_status(user_id):
    status = request.form.get("status", "").strip()
    if status not in {"Active", "Blocked"}:
        abort(400)
    try:
        res = gas_post("setUserAccountStatus", {"userId": user_id, "status": status}, token=session["token"])
        flash(res.get("message", f"Account status updated to {status}."), "success")
    except GasApiError as err:
        auth_redir = _handle_gas_error(err)
        if auth_redir:
            return auth_redir
    return redirect(url_for("admin_dashboard"))


@app.route("/food/new", methods=["GET", "POST"])
@roles_required("Provider")
def new_food():
    if g.user.get("Verification_Status") != "Verified":
        flash("Your provider account must be verified by an admin before publishing food.", "warning")
        return redirect(url_for("dashboard"))

    form_data = {}
    if request.method == "POST":
        food_name = request.form.get("food_name", "").strip()
        category = request.form.get("category", "Cooked Meal").strip()
        description = request.form.get("description", "").strip()
        prepared_at = request.form.get("prepared_at", "").strip()
        expiry_at = request.form.get("expiry_at", "").strip()
        deadline = request.form.get("pickup_deadline", "").strip()
        address = request.form.get("pickup_address", "").strip()
        image_url = request.form.get("image_url", "").strip()

        form_data = {
            "food_name": food_name,
            "category": category,
            "description": description,
            "quantity_kg": request.form.get("quantity_kg", ""),
            "servings": request.form.get("servings", ""),
            "prepared_at": prepared_at,
            "expiry_at": expiry_at,
            "pickup_deadline": deadline,
            "pickup_address": address,
            "image_url": image_url,
        }

        try:
            quantity = float(request.form.get("quantity_kg", "0"))
            servings = max(0, int(request.form.get("servings", "0") or 0))
        except ValueError:
            quantity, servings = 0, 0

        if not food_name or quantity <= 0 or not prepared_at or not deadline or not address:
            flash("Complete all required fields and enter a positive quantity (kg).", "danger")
            return render_template("food_form.html", form=form_data)

        try:
            prep_dt = datetime.fromisoformat(prepared_at)
            deadline_dt = datetime.fromisoformat(deadline)
            if deadline_dt <= datetime.now() or deadline_dt <= prep_dt:
                raise ValueError()
        except ValueError:
            flash("Pickup deadline must be in the future and after preparation time.", "danger")
            return render_template("food_form.html", form=form_data)

        payload = {
            "foodName": food_name,
            "category": category,
            "description": description,
            "quantityKg": quantity,
            "servings": servings,
            "preparedDateTime": _format_gas_dt(prepared_at),
            "expiryDateTime": _format_gas_dt(expiry_at or deadline),
            "pickupDeadline": _format_gas_dt(deadline),
            "address": address,
            "imageUrl": image_url,
        }

        upload = request.files.get("food_image")
        if upload and upload.filename:
            if not _allowed_image(upload.filename):
                flash("Unsupported image format. Please upload PNG, JPG, or WEBP.", "danger")
                return render_template("food_form.html", form=form_data)
            raw_bytes = upload.read()
            if len(raw_bytes) > MAX_IMAGE_BYTES:
                flash("Uploaded image exceeds the 4 MB limit.", "danger")
                return render_template("food_form.html", form=form_data)
            ext = upload.filename.rsplit(".", 1)[1].lower()
            mime = "image/jpeg" if ext in {"jpg", "jpeg"} else f"image/{ext}"
            payload["imageBase64"] = base64.b64encode(raw_bytes).decode("ascii")
            payload["imageMime"] = mime
            payload["imageName"] = upload.filename

        try:
            res = gas_post("createFood", payload, token=session["token"])
            flash(res.get("message", "Food listing published to Google Sheets."), "success")
            return redirect(url_for("dashboard"))
        except GasApiError as err:
            auth_redir = _handle_gas_error(err)
            if auth_redir:
                return auth_redir
            return render_template("food_form.html", form=form_data)

    return render_template("food_form.html", form=form_data)


@app.route("/food/<food_id>")
def food_detail(food_id):
    listing = None
    try:
        foods = gas_get("listFoods") or []
        listing = next((f for f in foods if f.get("Food_ID") == food_id), None)
    except GasApiError as err:
        flash(str(err), "warning")

    if not listing and g.user and session.get("token"):
        try:
            dash = gas_post("dashboard", {}, token=session["token"]) or {}
            pool = dash.get("foods") or dash.get("availableFoods") or []
            listing = next((f for f in pool if f.get("Food_ID") == food_id), None)
        except GasApiError:
            pass

    if not listing:
        abort(404)
    return render_template("food_detail.html", listing=listing)


@app.route("/food/<food_id>/request", methods=["POST"])
@roles_required("NGO", "Volunteer")
def request_pickup(food_id):
    if g.user.get("Verification_Status") != "Verified":
        flash("Your account must be verified by an admin before requesting pickups.", "warning")
        return redirect(url_for("dashboard"))

    try:
        quantity_kg = float(request.form.get("quantity_kg", "0"))
    except ValueError:
        quantity_kg = 0

    if quantity_kg <= 0:
        flash("Enter a valid requested quantity in kilograms.", "danger")
        return redirect(url_for("food_detail", food_id=food_id))

    payload = {
        "foodId": food_id,
        "quantityKg": quantity_kg,
        "people": request.form.get("people", "").strip(),
        "pickupDateTime": _format_gas_dt(request.form.get("pickup_datetime", "")),
        "message": request.form.get("message", "").strip()[:300],
    }
    try:
        res = gas_post("requestPickup", payload, token=session["token"])
        flash(res.get("message", "Pickup request submitted."), "success")
    except GasApiError as err:
        auth_redir = _handle_gas_error(err)
        if auth_redir:
            return auth_redir
    return redirect(url_for("dashboard"))


@app.route("/request/<request_id>/<action>", methods=["POST"])
@roles_required("Provider", "NGO", "Volunteer")
def update_request(request_id, action):
    if action in {"approve", "reject"}:
        if g.user.get("Role") != "Provider":
            abort(403)
        status = "Approved" if action == "approve" else "Rejected"
        try:
            res = gas_post(
                "updateRequestStatus",
                {
                    "requestId": request_id,
                    "status": status,
                    "response": request.form.get("response", "").strip(),
                },
                token=session["token"],
            )
            flash(res.get("message", f"Pickup request {status.lower()}."), "success")
        except GasApiError as err:
            auth_redir = _handle_gas_error(err)
            if auth_redir:
                return auth_redir
        return redirect(url_for("dashboard"))

    if action == "collect":
        try:
            res = gas_post(
                "markCollected",
                {
                    "requestId": request_id,
                    "location": request.form.get("location", "").strip(),
                    "peopleBenefited": request.form.get("people_benefited", "").strip(),
                    "remarks": request.form.get("remarks", "").strip(),
                },
                token=session["token"],
            )
            flash(res.get("message", "Collection recorded."), "success")
        except GasApiError as err:
            auth_redir = _handle_gas_error(err)
            if auth_redir:
                return auth_redir
        return redirect(url_for("dashboard"))

    abort(400)


@app.errorhandler(403)
def forbidden(error):
    return render_template("message.html", title="Access denied", message="Your account does not have permission to view this page."), 403


@app.errorhandler(404)
def not_found(error):
    return render_template("message.html", title="Page not found", message="The page or food listing could not be found."), 404


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
