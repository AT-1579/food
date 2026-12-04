/**
 * FoodRescue — Food Listings, Google Drive Image Storage & Pickup Requests
 * Preserves FoodListings schema:
 * Food_ID, Provider_ID, Food_Name, Food_Category, Food_Description,
 * Quantity_KG, Estimated_Servings, Prepared_DateTime, Expiry_DateTime,
 * Pickup_Deadline, Pickup_Address, Latitude, Longitude, Food_Image_URL,
 * Weight_Sensor_Value, Camera_Verification_Status, Listing_Status,
 * Created_At, Updated_At
 */

function getOrCreateFoodUploadFolder_() {
  const props = PropertiesService.getScriptProperties();
  const folderId = props.getProperty("FOODRESCUE_UPLOAD_FOLDER_ID");
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {
      // Recreate if removed
    }
  }
  const existing = DriveApp.getFoldersByName("FoodRescue Uploads");
  const folder = existing.hasNext() ? existing.next() : DriveApp.createFolder("FoodRescue Uploads");
  props.setProperty("FOODRESCUE_UPLOAD_FOLDER_ID", folder.getId());
  return folder;
}

function storeFoodImageDrive_(base64Data, mimeType, fileName) {
  if (!base64Data) return "";
  const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
  const normMime = String(mimeType || "image/jpeg").toLowerCase();
  if (allowed.indexOf(normMime) === -1) {
    throw new Error("Unsupported image format. Allowed: PNG, JPG, WEBP.");
  }
  const cleanB64 = base64Data.indexOf(",") !== -1 ? base64Data.split(",")[1] : base64Data;
  const bytes = Utilities.base64Decode(cleanB64);
  if (bytes.length > 4 * 1024 * 1024) {
    throw new Error("Image exceeds 4 MB limit.");
  }
  const safeName = "food_" + Date.now() + "_" + String(fileName || "photo.jpg").replace(/[^a-zA-Z0-9._-]/g, "");
  const blob = Utilities.newBlob(bytes, normMime, safeName);
  const file = getOrCreateFoodUploadFolder_().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return "https://drive.google.com/thumbnail?id=" + file.getId() + "&sz=w1000";
}

function listFoods_(payload, sessionUser) {
  const foods = readSheetObjects_(TABS.FOODS);
  const nowStr = nowTimestamp_();

  const includeAll = Boolean(
    payload.all === "true" ||
    (sessionUser && String(pickField_(sessionUser, ["Role", "role"], "")).toLowerCase() === "admin")
  );

  const result = foods.filter(function (f) {
    if (includeAll) return true;
    const status = String(f.Listing_Status || "").trim();
    const deadline = String(f.Pickup_Deadline || "").trim();
    return (status === "Available" || status === "Requested") && (!deadline || deadline > nowStr);
  });

  return { success: true, data: result };
}

function getFoodDetail_(payload) {
  const foodId = String(pickField_(payload, ["food_id", "Food_ID", "id"], "")).trim();
  const foods = readSheetObjects_(TABS.FOODS);
  const item = foods.find(function (f) { return String(f.Food_ID || "").trim() === foodId; });
  if (!item) {
    return { success: false, message: "Food listing not found." };
  }
  return { success: true, data: item };
}

function createFood_(user, payload) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  if (role !== "provider" && role !== "admin") {
    return { success: false, message: "Only verified providers or admins can publish food listings." };
  }

  const foodName = String(pickField_(payload, ["food_name", "Food_Name"], "")).trim();
  const category = String(pickField_(payload, ["food_category", "Food_Category", "category"], "Cooked Meal")).trim();
  const description = String(pickField_(payload, ["food_description", "Food_Description", "description"], "")).trim();
  const quantityKg = Number(pickField_(payload, ["quantity_kg", "Quantity_KG"], 0));
  const servings = Math.max(0, parseInt(pickField_(payload, ["estimated_servings", "Estimated_Servings", "servings"], 0), 10) || 0);
  const preparedAt = String(pickField_(payload, ["prepared_datetime", "Prepared_DateTime", "prepared_at"], "")).trim();
  const expiryAt = String(pickField_(payload, ["expiry_datetime", "Expiry_DateTime"], "")).trim();
  const pickupDeadline = String(pickField_(payload, ["pickup_deadline", "Pickup_Deadline"], "")).trim();
  const pickupAddress = String(pickField_(payload, ["pickup_address", "Pickup_Address"], "")).trim();

  if (!foodName || !quantityKg || quantityKg <= 0 || !preparedAt || !pickupDeadline || !pickupAddress) {
    return { success: false, message: "Please complete all required food fields with a valid quantity (kg)." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    let imageUrl = String(pickField_(payload, ["food_image_url", "Food_Image_URL"], "")).trim();
    if (payload.image_base64) {
      imageUrl = storeFoodImageDrive_(payload.image_base64, payload.image_mime, payload.image_name);
    }

    const nowStr = nowTimestamp_();
    const providerId = String(pickField_(user, ["User_ID", "id"], "")).trim();
    const foodId = generateId_("FD");

    const record = {
      Food_ID: foodId,
      Provider_ID: providerId,
      Food_Name: foodName,
      Food_Category: category,
      Food_Description: description,
      Quantity_KG: quantityKg.toFixed(2),
      Estimated_Servings: String(servings),
      Prepared_DateTime: preparedAt,
      Expiry_DateTime: expiryAt || pickupDeadline,
      Pickup_Deadline: pickupDeadline,
      Pickup_Address: pickupAddress,
      Latitude: String(pickField_(payload, ["latitude", "Latitude"], "")),
      Longitude: String(pickField_(payload, ["longitude", "Longitude"], "")),
      Food_Image_URL: imageUrl,
      Weight_Sensor_Value: String(pickField_(payload, ["weight_sensor_value", "Weight_Sensor_Value"], "")),
      Camera_Verification_Status: String(pickField_(payload, ["camera_verification_status", "Camera_Verification_Status"], "Pending")),
      Listing_Status: "Available",
      Created_At: nowStr,
      Updated_At: nowStr
    };

    appendSheetObject_(TABS.FOODS, record);
    logActivity_(user, "FOOD_CREATED", "food", foodId, foodName + " (" + record.Quantity_KG + " kg)");
    notifyVerifiedReceiversOnNewFood_(record);

    return { success: true, message: "Food listing published successfully.", data: record };
  } finally {
    lock.releaseLock();
  }
}

function requestPickup_(user, payload) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  if (role !== "ngo" && role !== "volunteer") {
    return { success: false, message: "Only NGOs and volunteers can request food pickups." };
  }

  const verification = String(pickField_(user, ["Verification_Status", "verified"], "Pending")).trim();
  if (verification !== "Verified") {
    return { success: false, message: "Your account must be Verified by an admin before requesting food." };
  }

  const foodId = String(pickField_(payload, ["food_id", "Food_ID", "listing_id"], "")).trim();
  const message = String(pickField_(payload, ["message", "Message"], "")).trim().slice(0, 300);
  const requesterId = String(pickField_(user, ["User_ID", "id"], "")).trim();
  const requesterName = String(pickField_(user, ["Organization", "Name", "name"], "")).trim();

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const foods = readSheetObjects_(TABS.FOODS);
    const food = foods.find(function (f) { return String(f.Food_ID || "").trim() === foodId; });
    if (!food) {
      return { success: false, message: "Food listing not found." };
    }
    const status = String(food.Listing_Status || "").trim();
    if (status !== "Available" && status !== "Requested") {
      return { success: false, message: "This food listing is no longer available." };
    }

    const requests = readSheetObjects_(TABS.REQUESTS);
    const dup = requests.some(function (r) {
      return String(r.Food_ID || "").trim() === foodId &&
        String(r.Requester_ID || "").trim() === requesterId &&
        String(r.Request_Status || "").trim() !== "Rejected";
    });
    if (dup) {
      return { success: false, message: "You have already submitted a pickup request for this food listing." };
    }

    const nowStr = nowTimestamp_();
    const requestId = generateId_("REQ");
    const reqObj = {
      Request_ID: requestId,
      Food_ID: foodId,
      Requester_ID: requesterId,
      Requester_Name: requesterName,
      Requester_Role: pickField_(user, ["Role", "role"], ""),
      Message: message,
      Request_Status: "Pending",
      Created_At: nowStr,
      Updated_At: nowStr
    };

    appendSheetObject_(TABS.REQUESTS, reqObj);
    if (status === "Available") {
      food.Listing_Status = "Requested";
      food.Updated_At = nowStr;
      updateSheetObject_(TABS.FOODS, food._rowIndex, food);
    }

    logActivity_(user, "PICKUP_REQUESTED", "pickup_request", requestId, "Food_ID: " + foodId);
    notifyProviderOnPickupRequest_(food, reqObj);

    return { success: true, message: "Pickup request submitted.", data: reqObj };
  } finally {
    lock.releaseLock();
  }
}

function updateRequestStatus_(user, payload) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  if (role !== "provider" && role !== "admin") {
    return { success: false, message: "Only providers or active admins can update pickup requests." };
  }
  if (role === "admin") {
    requireActiveAdmin_(user);
  }

  const requestId = String(pickField_(payload, ["request_id", "Request_ID"], "")).trim();
  const op = String(pickField_(payload, ["status", "Request_Status", "operation"], "")).trim().toLowerCase();
  if (["approve", "approved", "reject", "rejected"].indexOf(op) === -1) {
    return { success: false, message: "Action must be Approved or Rejected." };
  }
  const targetStatus = (op === "approve" || op === "approved") ? "Approved" : "Rejected";

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const requests = readSheetObjects_(TABS.REQUESTS);
    const req = requests.find(function (r) { return String(r.Request_ID || "").trim() === requestId; });
    if (!req) return { success: false, message: "Pickup request not found." };

    const foods = readSheetObjects_(TABS.FOODS);
    const food = foods.find(function (f) { return String(f.Food_ID || "").trim() === String(req.Food_ID || "").trim(); });
    if (!food) return { success: false, message: "Associated food listing not found." };

    const userId = String(pickField_(user, ["User_ID", "id"], "")).trim();
    if (role === "provider" && String(food.Provider_ID || "").trim() !== userId) {
      return { success: false, message: "You do not own this food listing." };
    }
    if (String(req.Request_Status || "").trim() !== "Pending") {
      return { success: false, message: "Only Pending requests can be updated." };
    }

    const nowStr = nowTimestamp_();
    req.Request_Status = targetStatus;
    req.Updated_At = nowStr;
    updateSheetObject_(TABS.REQUESTS, req._rowIndex, req);

    if (targetStatus === "Approved") {
      food.Listing_Status = "Approved";
      food.Updated_At = nowStr;
      updateSheetObject_(TABS.FOODS, food._rowIndex, food);

      // Reject competing pending requests on the same listing
      requests.forEach(function (other) {
        if (String(other.Food_ID || "").trim() === String(food.Food_ID || "").trim() &&
            String(other.Request_ID || "").trim() !== requestId &&
            String(other.Request_Status || "").trim() === "Pending") {
          other.Request_Status = "Rejected";
          other.Updated_At = nowStr;
          updateSheetObject_(TABS.REQUESTS, other._rowIndex, other);
          notifyRequesterOnDecision_(food, other, "Rejected");
        }
      });
    } else {
      const stillOpen = requests.some(function (other) {
        return String(other.Food_ID || "").trim() === String(food.Food_ID || "").trim() &&
          String(other.Request_ID || "").trim() !== requestId &&
          (String(other.Request_Status || "").trim() === "Pending" || String(other.Request_Status || "").trim() === "Approved");
      });
      if (!stillOpen && String(food.Listing_Status || "").trim() === "Requested") {
        food.Listing_Status = "Available";
        food.Updated_At = nowStr;
        updateSheetObject_(TABS.FOODS, food._rowIndex, food);
      }
    }

    logActivity_(user, "REQUEST_" + targetStatus.toUpperCase(), "pickup_request", requestId, "Food: " + food.Food_Name);
    notifyRequesterOnDecision_(food, req, targetStatus);

    return { success: true, message: "Pickup request " + targetStatus + ".", data: req };
  } finally {
    lock.releaseLock();
  }
}
