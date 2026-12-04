/**
 * FoodRescue — Collections, Role Dashboards & Deduplicated Email Notifications
 */

function markCollected_(user, payload) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  if (role !== "provider" && role !== "admin") {
    return { success: false, message: "Only the provider or an active admin can mark food collected." };
  }
  if (role === "admin") {
    requireActiveAdmin_(user);
  }

  const requestId = String(pickField_(payload, ["request_id", "Request_ID"], "")).trim();
  const collectedKg = Number(pickField_(payload, ["collected_kg", "Collected_KG"], 0));
  const notes = String(pickField_(payload, ["notes", "Notes"], "")).trim();

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const requests = readSheetObjects_(TABS.REQUESTS);
    const req = requests.find(function (r) { return String(r.Request_ID || "").trim() === requestId; });
    if (!req) return { success: false, message: "Pickup request not found." };
    if (String(req.Request_Status || "").trim() !== "Approved") {
      return { success: false, message: "Only an Approved request can be marked Collected." };
    }

    const foods = readSheetObjects_(TABS.FOODS);
    const food = foods.find(function (f) { return String(f.Food_ID || "").trim() === String(req.Food_ID || "").trim(); });
    if (!food) return { success: false, message: "Associated food listing not found." };

    const userId = String(pickField_(user, ["User_ID", "id"], "")).trim();
    if (role === "provider" && String(food.Provider_ID || "").trim() !== userId) {
      return { success: false, message: "Permission denied for this listing." };
    }

    const nowStr = nowTimestamp_();
    const finalKg = collectedKg > 0 ? collectedKg : Number(food.Quantity_KG || 0);

    req.Request_Status = "Completed";
    req.Updated_At = nowStr;
    updateSheetObject_(TABS.REQUESTS, req._rowIndex, req);

    food.Listing_Status = "Collected";
    food.Updated_At = nowStr;
    updateSheetObject_(TABS.FOODS, food._rowIndex, food);

    const collection = {
      Collection_ID: generateId_("COL"),
      Food_ID: food.Food_ID,
      Request_ID: req.Request_ID,
      Provider_ID: food.Provider_ID,
      Collector_ID: req.Requester_ID,
      Collector_Name: req.Requester_Name,
      Collector_Role: req.Requester_Role,
      Food_Name: food.Food_Name,
      Expected_KG: food.Quantity_KG,
      Collected_KG: finalKg.toFixed(2),
      Collection_Status: "Collected",
      Notes: notes,
      Collected_At: nowStr,
      Created_At: nowStr
    };

    appendSheetObject_(TABS.COLLECTIONS, collection);
    logActivity_(user, "FOOD_COLLECTED", "collection", collection.Collection_ID, finalKg.toFixed(2) + " kg");
    notifyProviderOnCollected_(food, collection);

    return { success: true, message: "Food marked collected.", data: collection };
  } finally {
    lock.releaseLock();
  }
}

function getDashboard_(user) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  const userId = String(pickField_(user, ["User_ID", "id"], "")).trim();

  const foods = readSheetObjects_(TABS.FOODS);
  const requests = readSheetObjects_(TABS.REQUESTS);
  const collections = readSheetObjects_(TABS.COLLECTIONS);

  if (role === "admin") {
    requireActiveAdmin_(user);
    const users = readSheetObjects_(TABS.USERS).map(sanitizeUserRecord_);
    const admins = readSheetObjects_(TABS.ADMINS);
    const logs = readSheetObjects_(TABS.LOGS);
    return {
      success: true,
      data: {
        user: sanitizeUserRecord_(user),
        users: users,
        admins: admins,
        foods: foods,
        requests: requests,
        collections: collections,
        logs: logs.slice(-50).reverse()
      }
    };
  }

  if (role === "provider") {
    const myFoods = foods.filter(function (f) { return String(f.Provider_ID || "").trim() === userId; });
    const myFoodIds = {};
    myFoods.forEach(function (f) { myFoodIds[String(f.Food_ID || "").trim()] = true; });

    const myRequests = requests.filter(function (r) { return Boolean(myFoodIds[String(r.Food_ID || "").trim()]); });
    const myCollections = collections.filter(function (c) { return String(c.Provider_ID || "").trim() === userId; });
    return {
      success: true,
      data: {
        user: sanitizeUserRecord_(user),
        foods: myFoods,
        requests: myRequests,
        collections: myCollections
      }
    };
  }

  // NGO or Volunteer
  const nowStr = nowTimestamp_();
  const availableFoods = foods.filter(function (f) {
    const st = String(f.Listing_Status || "").trim();
    const dl = String(f.Pickup_Deadline || "").trim();
    return (st === "Available" || st === "Requested") && (!dl || dl > nowStr);
  });
  const myRequests = requests.filter(function (r) { return String(r.Requester_ID || "").trim() === userId; });
  const myCollections = collections.filter(function (c) { return String(c.Collector_ID || "").trim() === userId; });

  return {
    success: true,
    data: {
      user: sanitizeUserRecord_(user),
      foods: availableFoods,
      requests: myRequests,
      collections: myCollections
    }
  };
}

// ---------- Deduplicated Email Notifications ----------

function sendEmailOnce_(dedupeKey, toEmail, subject, body) {
  if (!toEmail || toEmail.indexOf("@") === -1) return false;
  const cache = CacheService.getScriptCache();
  const cacheKey = "MAIL_SENT_" + computeSha256Hex_(dedupeKey).slice(0, 32);
  if (cache.get(cacheKey)) {
    return false;
  }
  try {
    MailApp.sendEmail({ to: toEmail, subject: subject, body: body });
    cache.put(cacheKey, "1", 21600); // 6-hour dedupe guard
    return true;
  } catch (e) {
    return false;
  }
}

function notifyVerifiedReceiversOnNewFood_(food) {
  const users = readSheetObjects_(TABS.USERS);
  users.forEach(function (u) {
    const role = String(pickField_(u, ["Role", "role"], "")).trim().toLowerCase();
    const verified = String(pickField_(u, ["Verification_Status", "verified"], "")).trim();
    const acct = String(pickField_(u, ["Account_Status", "status"], "")).trim();
    const email = String(pickField_(u, ["Email", "email"], "")).trim();
    if ((role === "ngo" || role === "volunteer") && verified === "Verified" && acct === "Active" && email) {
      sendEmailOnce_(
        "NEW_FOOD|" + food.Food_ID + "|" + email,
        email,
        "FoodRescue: New surplus food available — " + food.Food_Name,
        "New surplus food is available for pickup:\n\n" +
        "Food: " + food.Food_Name + "\n" +
        "Quantity: " + food.Quantity_KG + " kg\n" +
        "Pickup Address: " + food.Pickup_Address + "\n" +
        "Pickup Deadline: " + food.Pickup_Deadline + "\n\nSign in to FoodRescue to submit a pickup request."
      );
    }
  });
}

function findUserEmailById_(userId) {
  const users = readSheetObjects_(TABS.USERS);
  const u = users.find(function (row) {
    return String(pickField_(row, ["User_ID", "id"], "")).trim() === String(userId || "").trim();
  });
  return u ? String(pickField_(u, ["Email", "email"], "")).trim() : "";
}

function notifyProviderOnPickupRequest_(food, req) {
  const providerEmail = findUserEmailById_(food.Provider_ID);
  sendEmailOnce_(
    "REQ_CREATED|" + req.Request_ID + "|" + providerEmail,
    providerEmail,
    "FoodRescue: Pickup request for " + food.Food_Name,
    (req.Requester_Name || "A verified partner") + " (" + req.Requester_Role + ") requested pickup for " +
    food.Food_Name + " (" + food.Quantity_KG + " kg).\n\nMessage: " + (req.Message || "None")
  );
}

function notifyRequesterOnDecision_(food, req, decision) {
  const requesterEmail = findUserEmailById_(req.Requester_ID);
  sendEmailOnce_(
    "REQ_DECISION|" + req.Request_ID + "|" + decision + "|" + requesterEmail,
    requesterEmail,
    "FoodRescue: Pickup request " + decision + " — " + food.Food_Name,
    "Your pickup request for " + food.Food_Name + " has been " + decision + ".\n" +
    (decision === "Approved" ? "Pickup Address: " + food.Pickup_Address + "\nDeadline: " + food.Pickup_Deadline : "")
  );
}

function notifyProviderOnCollected_(food, collection) {
  const providerEmail = findUserEmailById_(food.Provider_ID);
  sendEmailOnce_(
    "FOOD_COLLECTED|" + collection.Collection_ID + "|" + providerEmail,
    providerEmail,
    "FoodRescue: Food collected — " + food.Food_Name,
    "Your surplus food listing '" + food.Food_Name + "' (" + collection.Collected_KG + " kg) has been marked collected by " +
    collection.Collector_Name + "."
  );
}
