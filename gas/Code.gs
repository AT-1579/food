/************************************************************
 * FOODRESCUE - COMPLETE GOOGLE APPS SCRIPT BACKEND
 * Database: Google Sheets (FoodRescue_Database)
 * Email: MailApp (with deduplication guard)
 ************************************************************/

const CONFIG = {
  SHEETS: {
    USERS: "Users",
    ADMINS: "Admins",
    FOODS: "FoodListings",
    REQUESTS: "PickupRequests",
    COLLECTIONS: "Collections",
    LOGS: "ActivityLogs",
    SETTINGS: "SystemSettings"
  },

  HEADERS: {
    Users: [
      "User_ID", "Full_Name", "Email", "Phone", "Password_Hash",
      "Role", "Organization_Name", "Address", "Verification_Status",
      "Account_Status", "Registration_Date", "Last_Login"
    ],

    Admins: [
      "Admin_ID", "User_ID", "Email", "Admin_Name",
      "Admin_Status", "Created_At", "Last_Login"
    ],

    FoodListings: [
      "Food_ID", "Provider_ID", "Food_Name", "Food_Category",
      "Food_Description", "Quantity_KG", "Estimated_Servings",
      "Prepared_DateTime", "Expiry_DateTime", "Pickup_Deadline",
      "Pickup_Address", "Latitude", "Longitude", "Food_Image_URL",
      "Weight_Sensor_Value", "Camera_Verification_Status",
      "Listing_Status", "Created_At", "Updated_At"
    ],

    PickupRequests: [
      "Request_ID", "Food_ID", "Requester_ID", "Requester_Role",
      "Requested_Quantity_KG", "Number_Of_People", "Pickup_DateTime",
      "Request_Message", "Request_Status", "Provider_Response",
      "Created_At", "Updated_At"
    ],

    Collections: [
      "Collection_ID", "Request_ID", "Food_ID", "Provider_ID",
      "Collector_ID", "Collector_Role", "Collected_Quantity_KG",
      "Collection_DateTime", "Distribution_Location",
      "People_Benefited", "Collection_Status", "Proof_Image_URL",
      "Remarks"
    ],

    ActivityLogs: [
      "Log_ID", "User_ID", "Action", "Description",
      "Related_Record_ID", "Timestamp"
    ],

    SystemSettings: [
      "Setting_ID", "Setting_Name", "Setting_Value",
      "Description", "Updated_At"
    ]
  }
};

const EMAIL_CONFIG = {
  APP_NAME: "FoodRescue",
  SENDER_NAME: "FoodRescue Team"
};

const PRIMARY_ADMIN_EMAIL = "pandaat2729@gmail.com";

/******************** SETUP ********************/

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (!ss) {
    throw new Error("Open this script from your FoodRescue spreadsheet.");
  }

  PropertiesService.getScriptProperties()
    .setProperty("SPREADSHEET_ID", ss.getId());

  Object.keys(CONFIG.HEADERS).forEach(name => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
    }

    const headers = CONFIG.HEADERS[name];

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);
    } else {
      const existing = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getDisplayValues()[0];

      const missing = headers.filter(h => !existing.includes(h));

      if (missing.length) {
        throw new Error(
          "Sheet " + name + " has unexpected headers. " +
          "Review before changing its structure. Missing: " +
          missing.join(", ")
        );
      }
    }

    sheet.setFrozenRows(1);

    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight("bold")
      .setFontColor("#ffffff")
      .setBackground("#166534");

    sheet.autoResizeColumns(1, headers.length);
    sheet.setRowHeight(1, 30);
  });

  Logger.log("FoodRescue database setup completed.");
}

/******************** DATABASE HELPERS (REQUEST-MEMOIZED & BATCHED) ********************/

const _EXEC_CACHE = {
  ss: null,
  records: {}
};

const PUBLIC_CACHE_TTL_SEC = 15;
const LIST_FOODS_CACHE_KEY = "public_list_foods_v1";

function invalidateFoodCache_() {
  try {
    CacheService.getScriptCache().remove(LIST_FOODS_CACHE_KEY);
  } catch (e) {
    // Non-fatal cache guard
  }
}

function db() {
  if (_EXEC_CACHE.ss) return _EXEC_CACHE.ss;

  let id = PropertiesService.getScriptProperties()
    .getProperty("SPREADSHEET_ID");

  if (!id) {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      id = active.getId();
      PropertiesService.getScriptProperties().setProperty("SPREADSHEET_ID", id);
    } else {
      throw new Error("Run setup() first.");
    }
  }

  _EXEC_CACHE.ss = SpreadsheetApp.openById(id);
  return _EXEC_CACHE.ss;
}

function getSheet(name) {
  const sheet = db().getSheetByName(name);

  if (!sheet) throw new Error("Sheet not found: " + name);

  return sheet;
}

function getRecords(name) {
  if (_EXEC_CACHE.records[name]) {
    return _EXEC_CACHE.records[name];
  }

  const sheet = getSheet(name);
  const values = sheet.getDataRange().getDisplayValues();

  if (values.length < 2) {
    _EXEC_CACHE.records[name] = [];
    return [];
  }

  const headers = values[0];

  const rows = values.slice(1)
    .filter(row => row.some(value => value !== ""))
    .map(row => {
      const record = {};

      headers.forEach((header, index) => {
        record[header] = row[index];
      });

      return record;
    });

  _EXEC_CACHE.records[name] = rows;
  return rows;
}

function appendRecord(name, record) {
  const headers = CONFIG.HEADERS[name];

  const row = headers.map(header =>
    record[header] !== undefined ? record[header] : ""
  );

  getSheet(name).appendRow(row);
  delete _EXEC_CACHE.records[name];
  if (name === "FoodListings") invalidateFoodCache_();
}

function findRecord(name, column, value) {
  const target = String(value).trim().toLowerCase();

  return getRecords(name).find(record =>
    String(record[column]).trim().toLowerCase() === target
  ) || null;
}

function updateRecord(name, idColumn, id, updates) {
  const sheet = getSheet(name);
  const values = sheet.getDataRange().getDisplayValues();

  if (values.length < 2) return false;

  const headers = values[0];
  const idIndex = headers.indexOf(idColumn);

  if (idIndex === -1) throw new Error("Invalid ID column.");

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idIndex]) === String(id)) {
      const updatedRow = values[i].slice();
      let changed = false;

      Object.keys(updates).forEach(key => {
        const column = headers.indexOf(key);
        if (column !== -1) {
          updatedRow[column] = updates[key];
          changed = true;
        }
      });

      if (changed) {
        // Single batch write per row instead of per-cell setValue calls
        sheet.getRange(i + 1, 1, 1, headers.length).setValues([updatedRow]);
        delete _EXEC_CACHE.records[name];
        if (name === "FoodListings") invalidateFoodCache_();
      }

      return true;
    }
  }

  return false;
}

function makeId(prefix) {
  return prefix + "-" +
    Utilities.getUuid().replace(/-/g, "").substring(0, 12)
      .toUpperCase();
}

function now() {
  return Utilities.formatDate(
    new Date(),
    "Asia/Kolkata",
    "yyyy-MM-dd HH:mm:ss"
  );
}

function required(value, field) {
  if (value === undefined || value === null ||
      String(value).trim() === "") {
    throw new Error(field + " is required.");
  }

  return String(value).trim();
}

function logActivity(userId, action, description, relatedId) {
  appendRecord("ActivityLogs", {
    Log_ID: makeId("LOG"),
    User_ID: userId || "SYSTEM",
    Action: action,
    Description: description,
    Related_Record_ID: relatedId || "",
    Timestamp: now()
  });
}

/******************** PASSWORD ********************/

function hashPassword(password, salt) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + password,
    Utilities.Charset.UTF_8
  );

  return digest.map(byte =>
    ("0" + ((byte + 256) % 256).toString(16)).slice(-2)
  ).join("");
}

function generateSecurePassword(length) {
  const targetLen = length || 16;
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*?";
  const pool = upper + lower + digits + symbols;

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + "|" + Utilities.getUuid() + "|" + Date.now(),
    Utilities.Charset.UTF_8
  );

  const bytes = digest.map(b => (b + 256) % 256);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length]
  ];

  for (let i = chars.length; i < targetLen; i++) {
    chars.push(pool[bytes[i % bytes.length] % pool.length]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[(i + 7) % bytes.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join("");
}

/******************** ADMIN AUTHORIZATION ********************/

function isAuthorizedAdmin(user) {
  if (!user || user.Role !== "Admin") return false;

  const userId = String(user.User_ID || "").trim();
  const email = String(user.Email || "").trim().toLowerCase();

  return getRecords("Admins").some(admin =>
    String(admin.User_ID || "").trim() === userId &&
    String(admin.Email || "").trim().toLowerCase() === email &&
    String(admin.Admin_Status || "").trim() === "Active"
  );
}

function requireAdmin(user) {
  if (user.Role !== "Admin" || !isAuthorizedAdmin(user)) {
    throw new Error("Admin access denied.");
  }
}

function syncExistingAdminToAdmins() {
  const users = getRecords("Users");

  const admin = users.find(user =>
    user.Role === "Admin" &&
    user.Account_Status === "Active" &&
    user.Verification_Status === "Verified"
  );

  if (!admin) {
    throw new Error("No active verified Admin found in Users.");
  }

  const existing = findRecord("Admins", "User_ID", admin.User_ID);

  if (existing) {
    Logger.log("This Admin is already registered in Admins.");
    return existing;
  }

  const entry = {
    Admin_ID: makeId("ADM"),
    User_ID: admin.User_ID,
    Email: admin.Email,
    Admin_Name: admin.Full_Name,
    Admin_Status: "Active",
    Created_At: now(),
    Last_Login: ""
  };

  appendRecord("Admins", entry);

  logActivity(
    admin.User_ID,
    "ADMIN_ALLOWLIST_CREATED",
    "Existing administrator added to Admins sheet.",
    admin.User_ID
  );

  Logger.log("Existing administrator added to Admins.");
  return entry;
}

/******************** SESSIONS ********************/

function createSession(user) {
  const token = Utilities.getUuid() + Utilities.getUuid();

  const safeUser = {
    User_ID: user.User_ID,
    Full_Name: user.Full_Name,
    Email: user.Email,
    Role: user.Role,
    Verification_Status: user.Verification_Status
  };

  CacheService.getScriptCache().put(
    "session_" + token,
    JSON.stringify(safeUser),
    21600
  );

  return { token: token, user: safeUser };
}

function getSession(token) {
  if (!token) throw new Error("Please log in.");

  const value = CacheService.getScriptCache()
    .get("session_" + token);

  if (!value) throw new Error("Session expired. Please log in again.");

  const user = JSON.parse(value);

  const current = findRecord("Users", "User_ID", user.User_ID);

  if (!current || current.Account_Status !== "Active") {
    CacheService.getScriptCache().remove("session_" + token);
    throw new Error("Account is unavailable.");
  }

  if (current.Role === "Admin" && !isAuthorizedAdmin(current)) {
    CacheService.getScriptCache().remove("session_" + token);
    throw new Error("Admin access denied.");
  }

  return {
    User_ID: current.User_ID,
    Full_Name: current.Full_Name,
    Email: current.Email,
    Role: current.Role,
    Verification_Status: current.Verification_Status
  };
}

function requireRole(user, roles) {
  if (!roles.includes(user.Role)) {
    throw new Error("You do not have permission.");
  }
}

/******************** GOOGLE DRIVE IMAGE UPLOAD ********************/

function saveBase64ImageToDrive(base64Data, mimeType, fileName) {
  if (!base64Data) return "";

  const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
  const normMime = String(mimeType || "image/jpeg").toLowerCase();

  if (!allowed.includes(normMime)) {
    throw new Error("Unsupported image type. Allowed: PNG, JPG, WEBP.");
  }

  const cleanB64 = base64Data.indexOf(",") !== -1
    ? base64Data.split(",")[1]
    : base64Data;

  const bytes = Utilities.base64Decode(cleanB64);

  if (bytes.length > 4 * 1024 * 1024) {
    throw new Error("Image exceeds 4 MB limit.");
  }

  const props = PropertiesService.getScriptProperties();
  let folderId = props.getProperty("UPLOAD_FOLDER_ID");
  let folder = null;

  if (folderId) {
    try {
      folder = DriveApp.getFolderById(folderId);
    } catch (e) {
      folder = null;
    }
  }

  if (!folder) {
    const existing = DriveApp.getFoldersByName("FoodRescue Uploads");
    folder = existing.hasNext()
      ? existing.next()
      : DriveApp.createFolder("FoodRescue Uploads");
    props.setProperty("UPLOAD_FOLDER_ID", folder.getId());
  }

  const safeName = "food_" + Date.now() + "_" +
    String(fileName || "photo.jpg").replace(/[^a-zA-Z0-9._-]/g, "");

  const blob = Utilities.newBlob(bytes, normMime, safeName);
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return "https://drive.google.com/thumbnail?id=" + file.getId() + "&sz=w1000";
}

/******************** ASYNC EMAIL NOTIFICATION QUEUE ********************/

const EMAIL_QUEUE_PROP = "FOODRESCUE_EMAIL_QUEUE";
const EMAIL_TRIGGER_FLAG = "FOODRESCUE_EMAIL_TRIGGER_ACTIVE";

function enqueueEmailBatch_(jobs) {
  if (!jobs || !jobs.length) return;

  const cache = CacheService.getScriptCache();
  const props = PropertiesService.getScriptProperties();

  const existingRaw = props.getProperty(EMAIL_QUEUE_PROP);
  const queue = existingRaw ? JSON.parse(existingRaw) : [];

  let added = 0;
  jobs.forEach(job => {
    if (!job.to) return;
    const dedupeKey = job.dedupeKey || (job.to + "|" + job.subject);
    const cacheKey = "mail_q_" + hashPassword(dedupeKey, "MAIL").slice(0, 32);
    if (cache.get(cacheKey)) {
      return;
    }
    cache.put(cacheKey, "1", 21600);
    queue.push({
      to: job.to,
      subject: job.subject,
      body: job.body,
      attempts: 0
    });
    added++;
  });

  if (added > 0) {
    props.setProperty(EMAIL_QUEUE_PROP, JSON.stringify(queue));
    scheduleAsyncEmailDrain_();
  }
}

function scheduleAsyncEmailDrain_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(EMAIL_TRIGGER_FLAG) === "1") {
    return;
  }

  try {
    props.setProperty(EMAIL_TRIGGER_FLAG, "1");
    ScriptApp.newTrigger("processEmailQueue")
      .timeBased()
      .after(1500)
      .create();
  } catch (e) {
    // If ScriptApp triggers are not authorized yet, process synchronously as safe fallback
    props.deleteProperty(EMAIL_TRIGGER_FLAG);
    processEmailQueue();
  }
}

/**
 * Background trigger handler (also safe to run manually or via 1-min recurring trigger).
 * Drains queued email notifications without blocking web request responses.
 */
function processEmailQueue() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;

  const props = PropertiesService.getScriptProperties();
  try {
    const raw = props.getProperty(EMAIL_QUEUE_PROP);
    const queue = raw ? JSON.parse(raw) : [];
    const remaining = [];

    queue.forEach(job => {
      try {
        MailApp.sendEmail({
          to: job.to,
          subject: job.subject,
          body: job.body,
          name: EMAIL_CONFIG.SENDER_NAME
        });
      } catch (err) {
        const attempts = (job.attempts || 0) + 1;
        if (attempts < 3) {
          remaining.push({
            to: job.to,
            subject: job.subject,
            body: job.body,
            attempts: attempts
          });
        }
        Logger.log("Queued email attempt " + attempts + " failed: " + err.message);
      }
    });

    if (remaining.length > 0) {
      props.setProperty(EMAIL_QUEUE_PROP, JSON.stringify(remaining));
    } else {
      props.deleteProperty(EMAIL_QUEUE_PROP);
    }

    // Clean up completed one-shot triggers for processEmailQueue
    try {
      ScriptApp.getProjectTriggers().forEach(t => {
        if (t.getHandlerFunction() === "processEmailQueue" &&
            t.getEventType() === ScriptApp.EventType.CLOCK) {
          // Keep a recurring minute trigger if user configured one via setupEmailQueueTrigger,
          // remove one-shot triggers that have already fired.
          if (!props.getProperty("FOODRESCUE_RECURRING_EMAIL_TRIGGER_ID") ||
              t.getUniqueId() !== props.getProperty("FOODRESCUE_RECURRING_EMAIL_TRIGGER_ID")) {
            ScriptApp.deleteTrigger(t);
          }
        }
      });
    } catch (e) {
      // Non-fatal trigger cleanup guard
    }
    props.deleteProperty(EMAIL_TRIGGER_FLAG);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Optional one-time setup for a 1-minute safety sweep trigger in Apps Script.
 */
function setupEmailQueueTrigger() {
  const props = PropertiesService.getScriptProperties();
  const existingId = props.getProperty("FOODRESCUE_RECURRING_EMAIL_TRIGGER_ID");
  const triggers = ScriptApp.getProjectTriggers();
  const found = existingId && triggers.some(t => t.getUniqueId() === existingId);

  if (!found) {
    const created = ScriptApp.newTrigger("processEmailQueue")
      .timeBased()
      .everyMinutes(1)
      .create();
    props.setProperty("FOODRESCUE_RECURRING_EMAIL_TRIGGER_ID", created.getUniqueId());
  }
  Logger.log("Email queue background trigger active.");
}

function sendFoodRescueEmail(to, subject, message, dedupeKey) {
  if (!to) return;
  enqueueEmailBatch_([{
    to: to,
    subject: subject,
    body: message,
    dedupeKey: dedupeKey
  }]);
}

function notifyNewFood(food) {
  const users = getRecords("Users");

  const recipients = users.filter(user =>
    ["NGO", "Volunteer"].includes(user.Role) &&
    user.Verification_Status === "Verified" &&
    user.Account_Status === "Active" &&
    user.Email
  );

  const subject = "New Food Donation Available - FoodRescue";

  const jobs = recipients.map(user => ({
    to: user.Email,
    subject: subject,
    dedupeKey: "NEW_FOOD|" + food.Food_ID + "|" + user.Email,
    body:
      "Hello " + user.Full_Name + ",\n\n" +
      "A new food donation is available!\n\n" +
      "Food: " + food.Food_Name + "\n" +
      "Category: " + food.Food_Category + "\n" +
      "Quantity: " + food.Quantity_KG + " KG\n" +
      "Servings: " + food.Estimated_Servings + "\n" +
      "Location: " + food.Pickup_Address + "\n" +
      "Pickup deadline: " + food.Pickup_Deadline + "\n\n" +
      "Log in to FoodRescue to request this food.\n\n" +
      "Regards,\nFoodRescue Team"
  }));

  enqueueEmailBatch_(jobs);
}

function notifyProvider(request, food, requester) {
  const provider = findRecord("Users", "User_ID", food.Provider_ID);

  if (!provider || !provider.Email) return;

  const subject = "New Pickup Request - FoodRescue";

  const message =
    "Hello " + provider.Full_Name + ",\n\n" +
    "You have received a pickup request.\n\n" +
    "Food: " + food.Food_Name + "\n" +
    "Requested by: " + requester.Full_Name + "\n" +
    "Role: " + requester.Role + "\n" +
    "Quantity: " + request.Requested_Quantity_KG + " KG\n\n" +
    "Log in to your dashboard to review it.\n\n" +
    "Regards,\nFoodRescue Team";

  sendFoodRescueEmail(
    provider.Email,
    subject,
    message,
    "REQ_NEW|" + request.Request_ID + "|" + provider.Email
  );
}

function notifyRequestStatus(request, status) {
  const requester = findRecord(
    "Users", "User_ID", request.Requester_ID
  );

  const food = findRecord(
    "FoodListings", "Food_ID", request.Food_ID
  );

  if (!requester || !requester.Email) return;

  const subject = "Pickup Request " + status + " - FoodRescue";

  const message =
    "Hello " + requester.Full_Name + ",\n\n" +
    "Your pickup request has been " + status.toLowerCase() + ".\n\n" +
    "Food: " + (food ? food.Food_Name : request.Food_ID) + "\n" +
    "Quantity: " + request.Requested_Quantity_KG + " KG\n" +
    "Status: " + status + "\n\n" +
    "Regards,\nFoodRescue Team";

  sendFoodRescueEmail(
    requester.Email,
    subject,
    message,
    "REQ_STATUS|" + request.Request_ID + "|" + status + "|" + requester.Email
  );
}

function notifyCollection(collection) {
  const provider = findRecord(
    "Users", "User_ID", collection.Provider_ID
  );

  if (!provider || !provider.Email) return;

  const subject = "Food Collection Completed - FoodRescue";

  const message =
    "Hello " + provider.Full_Name + ",\n\n" +
    "Your food donation has been collected.\n\n" +
    "Quantity: " + collection.Collected_Quantity_KG + " KG\n" +
    "People benefited: " + collection.People_Benefited + "\n\n" +
    "Thank you for helping reduce food waste!\n\n" +
    "Regards,\nFoodRescue Team";

  sendFoodRescueEmail(
    provider.Email,
    subject,
    message,
    "COL_DONE|" + collection.Collection_ID + "|" + provider.Email
  );
}

/******************** REGISTRATION ********************/

function registerUser(data) {
  const name = required(data.name, "Name");
  const email = required(data.email, "Email").toLowerCase();
  const phone = required(data.phone, "Phone");
  const password = required(data.password, "Password");
  const role = required(data.role, "Role");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }

  if (!["Provider", "NGO", "Volunteer"].includes(role)) {
    throw new Error("Invalid registration role.");
  }

  if (password.length < 8) {
    throw new Error("Password must have at least 8 characters.");
  }

  if (findRecord("Users", "Email", email)) {
    throw new Error("Email is already registered.");
  }

  const salt = Utilities.getUuid();

  const user = {
    User_ID: makeId("USR"),
    Full_Name: name,
    Email: email,
    Phone: phone,
    Password_Hash: salt + ":" + hashPassword(password, salt),
    Role: role,
    Organization_Name: data.organization || "",
    Address: data.address || "",
    Verification_Status: "Pending",
    Account_Status: "Active",
    Registration_Date: now(),
    Last_Login: ""
  };

  appendRecord("Users", user);

  logActivity(user.User_ID, "REGISTER",
    role + " registered.", user.User_ID);

  return {
    message: "Registration successful. Awaiting admin verification.",
    verificationStatus: user.Verification_Status
  };
}

/******************** LOGIN ********************/

function loginUser(data) {
  const email = required(data.email, "Email").toLowerCase();
  const password = required(data.password, "Password");

  const user = findRecord("Users", "Email", email);

  if (!user) throw new Error("Invalid email or password.");

  if (user.Account_Status !== "Active") {
    throw new Error("Your account is blocked.");
  }

  const parts = String(user.Password_Hash || "").split(":");

  if (parts.length !== 2 ||
      !parts[0] ||
      !parts[1] ||
      hashPassword(password, parts[0]).toLowerCase() !==
        String(parts[1]).toLowerCase()) {
    throw new Error("Invalid email or password.");
  }

  if (user.Role === "Admin" && !isAuthorizedAdmin(user)) {
    throw new Error("Admin access is not authorized.");
  }

  updateRecord("Users", "User_ID", user.User_ID, {
    Last_Login: now()
  });

  if (user.Role === "Admin") {
    updateRecord("Admins", "User_ID", user.User_ID, {
      Last_Login: now()
    });
  }

  const session = createSession(user);

  logActivity(user.User_ID, "LOGIN", "User logged in.", user.User_ID);

  return {
    message: "Login successful.",
    token: session.token,
    user: session.user,
    Role: session.user.Role,
    User_ID: session.user.User_ID
  };
}

function logoutUser(token) {
  if (token) {
    CacheService.getScriptCache().remove("session_" + token);
  }

  return { message: "Logged out successfully." };
}

/******************** FOOD LISTINGS ********************/

function listFoods() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(LIST_FOODS_CACHE_KEY);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {
      // Fall through to sheet read
    }
  }

  const active = getRecords("FoodListings").filter(food =>
    ["Available", "Requested"].includes(food.Listing_Status) &&
    (!food.Pickup_Deadline ||
      new Date(String(food.Pickup_Deadline).replace(" ", "T")).getTime() > Date.now())
  );

  try {
    cache.put(LIST_FOODS_CACHE_KEY, JSON.stringify(active), PUBLIC_CACHE_TTL_SEC);
  } catch (e) {
    // Ignore cache size limits
  }
  return active;
}

function createFood(data, user) {
  requireRole(user, ["Provider"]);

  if (user.Verification_Status !== "Verified") {
    throw new Error("Your provider account must be verified first.");
  }

  const name = required(data.foodName, "Food name");
  const quantity = Number(data.quantityKg);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Enter a valid food quantity.");
  }

  const deadline = required(data.pickupDeadline, "Pickup deadline");

  if (isNaN(new Date(String(deadline).replace(" ", "T")).getTime()) ||
      new Date(String(deadline).replace(" ", "T")).getTime() <= Date.now()) {
    throw new Error("Pickup deadline must be in the future.");
  }

  let imageUrl = data.imageUrl || "";
  if (data.imageBase64) {
    imageUrl = saveBase64ImageToDrive(data.imageBase64, data.imageMime, data.imageName);
  }

  const food = {
    Food_ID: makeId("FOOD"),
    Provider_ID: user.User_ID,
    Food_Name: name,
    Food_Category: data.category || "Other",
    Food_Description: data.description || "",
    Quantity_KG: quantity,
    Estimated_Servings: Number(data.servings) || "",
    Prepared_DateTime: data.preparedDateTime || "",
    Expiry_DateTime: data.expiryDateTime || "",
    Pickup_Deadline: deadline,
    Pickup_Address: required(data.address, "Pickup address"),
    Latitude: data.latitude || "",
    Longitude: data.longitude || "",
    Food_Image_URL: imageUrl,
    Weight_Sensor_Value: "",
    Camera_Verification_Status: "Not Connected",
    Listing_Status: "Available",
    Created_At: now(),
    Updated_At: now()
  };

  appendRecord("FoodListings", food);

  logActivity(user.User_ID, "FOOD_CREATED",
    "New food listing: " + name, food.Food_ID);

  notifyNewFood(food);

  return {
    message: "Food listing created.",
    foodId: food.Food_ID,
    imageUrl: imageUrl
  };
}

/******************** PICKUP REQUESTS ********************/

function requestPickup(data, user) {
  requireRole(user, ["NGO", "Volunteer"]);

  if (user.Verification_Status !== "Verified") {
    throw new Error("Your account must be verified first.");
  }

  const foodId = required(data.foodId, "Food ID");
  const food = findRecord("FoodListings", "Food_ID", foodId);

  if (!food || !["Available", "Requested"].includes(food.Listing_Status)) {
    throw new Error("Food is not available.");
  }

  if (new Date(String(food.Pickup_Deadline).replace(" ", "T")).getTime() <= Date.now()) {
    throw new Error("Pickup deadline has passed.");
  }

  const existingRequests = getRecords("PickupRequests").filter(r =>
    r.Food_ID === foodId &&
    r.Requester_ID === user.User_ID &&
    r.Request_Status !== "Rejected"
  );
  if (existingRequests.length > 0) {
    throw new Error("You have already requested this food listing.");
  }

  const quantity = Number(data.quantityKg);

  if (!Number.isFinite(quantity) || quantity <= 0 ||
      quantity > Number(food.Quantity_KG)) {
    throw new Error("Invalid requested quantity.");
  }

  const request = {
    Request_ID: makeId("REQ"),
    Food_ID: foodId,
    Requester_ID: user.User_ID,
    Requester_Role: user.Role,
    Requested_Quantity_KG: quantity,
    Number_Of_People: Number(data.people) || "",
    Pickup_DateTime: data.pickupDateTime || "",
    Request_Message: data.message || "",
    Request_Status: "Pending",
    Provider_Response: "",
    Created_At: now(),
    Updated_At: now()
  };

  appendRecord("PickupRequests", request);

  if (food.Listing_Status === "Available") {
    updateRecord("FoodListings", "Food_ID", food.Food_ID, {
      Listing_Status: "Requested",
      Updated_At: now()
    });
  }

  logActivity(user.User_ID, "PICKUP_REQUESTED",
    "Pickup request created.", request.Request_ID);

  notifyProvider(request, food, user);

  return {
    message: "Pickup request submitted.",
    requestId: request.Request_ID
  };
}

/******************** PROVIDER REQUEST MANAGEMENT ********************/

function updateRequestStatus(data, user) {
  requireRole(user, ["Provider"]);

  const requestId = required(data.requestId, "Request ID");
  const status = required(data.status, "Status");

  if (!["Approved", "Rejected"].includes(status)) {
    throw new Error("Invalid request status.");
  }

  const request = findRecord("PickupRequests", "Request_ID", requestId);

  if (!request || request.Request_Status !== "Pending") {
    throw new Error("Pending request not found.");
  }

  const food = findRecord("FoodListings", "Food_ID", request.Food_ID);

  if (!food || food.Provider_ID !== user.User_ID) {
    throw new Error("You cannot manage this request.");
  }

  if (status === "Approved" &&
      Number(request.Requested_Quantity_KG) > Number(food.Quantity_KG)) {
    throw new Error("Not enough food is available.");
  }

  updateRecord("PickupRequests", "Request_ID", requestId, {
    Request_Status: status,
    Provider_Response: data.response || "",
    Updated_At: now()
  });

  if (status === "Approved") {
    updateRecord("FoodListings", "Food_ID", food.Food_ID, {
      Listing_Status: "Approved",
      Updated_At: now()
    });

    // Reject competing Pending requests on the same listing and batch-enqueue emails
    const allRequests = getRecords("PickupRequests");
    const rejectionEmails = [];
    allRequests.forEach(other => {
      if (other.Food_ID === food.Food_ID &&
          other.Request_ID !== requestId &&
          other.Request_Status === "Pending") {
        updateRecord("PickupRequests", "Request_ID", other.Request_ID, {
          Request_Status: "Rejected",
          Provider_Response: "Another request was approved.",
          Updated_At: now()
        });
        const reqUser = findRecord("Users", "User_ID", other.Requester_ID);
        if (reqUser && reqUser.Email) {
          rejectionEmails.push({
            to: reqUser.Email,
            subject: "Pickup Request Rejected - FoodRescue",
            dedupeKey: "REQ_STATUS|" + other.Request_ID + "|Rejected|" + reqUser.Email,
            body:
              "Hello " + reqUser.Full_Name + ",\n\n" +
              "Your pickup request has been rejected because another request was approved.\n\n" +
              "Food: " + food.Food_Name + "\n" +
              "Quantity: " + other.Requested_Quantity_KG + " KG\n\n" +
              "Regards,\nFoodRescue Team"
          });
        }
      }
    });
    enqueueEmailBatch_(rejectionEmails);
  } else {
    const remainingOpen = getRecords("PickupRequests").some(other =>
      other.Food_ID === food.Food_ID &&
      other.Request_ID !== requestId &&
      ["Pending", "Approved"].includes(other.Request_Status)
    );
    if (!remainingOpen && food.Listing_Status === "Requested") {
      updateRecord("FoodListings", "Food_ID", food.Food_ID, {
        Listing_Status: "Available",
        Updated_At: now()
      });
    }
  }

  logActivity(user.User_ID, "REQUEST_" + status.toUpperCase(),
    "Pickup request " + status.toLowerCase(), requestId);

  notifyRequestStatus(request, status);

  return { message: "Request " + status.toLowerCase() + "." };
}

/******************** COLLECTION ********************/

function markCollected(data, user) {
  requireRole(user, ["Provider", "NGO", "Volunteer"]);

  const requestId = required(data.requestId, "Request ID");
  const request = findRecord("PickupRequests", "Request_ID", requestId);

  if (!request || request.Request_Status !== "Approved") {
    throw new Error("Approved request not found.");
  }

  const food = findRecord("FoodListings", "Food_ID", request.Food_ID);

  if (!food) throw new Error("Food listing not found.");

  const isProvider =
    user.Role === "Provider" && food.Provider_ID === user.User_ID;

  const isCollector = user.User_ID === request.Requester_ID;

  if (!isProvider && !isCollector) {
    throw new Error("You cannot update this collection.");
  }

  const collection = {
    Collection_ID: makeId("COL"),
    Request_ID: requestId,
    Food_ID: food.Food_ID,
    Provider_ID: food.Provider_ID,
    Collector_ID: request.Requester_ID,
    Collector_Role: request.Requester_Role,
    Collected_Quantity_KG: request.Requested_Quantity_KG,
    Collection_DateTime: now(),
    Distribution_Location: data.location || "",
    People_Benefited: Number(data.peopleBenefited) || "",
    Collection_Status: "Collected",
    Proof_Image_URL: data.proofImageUrl || "",
    Remarks: data.remarks || ""
  };

  appendRecord("Collections", collection);

  updateRecord("PickupRequests", "Request_ID", requestId, {
    Request_Status: "Collected",
    Updated_At: now()
  });

  updateRecord("FoodListings", "Food_ID", food.Food_ID, {
    Listing_Status: "Collected",
    Updated_At: now()
  });

  logActivity(user.User_ID, "FOOD_COLLECTED",
    "Food collection completed.", collection.Collection_ID);

  notifyCollection(collection);

  return { message: "Collection recorded successfully." };
}

/******************** ADMIN ********************/

function verifyUser(data, user) {
  requireAdmin(user);

  const userId = required(data.userId, "User ID");
  const status = required(data.status, "Status");

  if (!["Verified", "Rejected"].includes(status)) {
    throw new Error("Invalid verification status.");
  }

  const target = findRecord("Users", "User_ID", userId);

  if (!target || !["Provider", "NGO", "Volunteer"].includes(target.Role)) {
    throw new Error("Provider, NGO, or Volunteer account not found.");
  }

  updateRecord("Users", "User_ID", userId, {
    Verification_Status: status
  });

  logActivity(user.User_ID, "USER_" + status.toUpperCase(),
    "User verification updated.", userId);

  return { message: "User verification updated." };
}

function setUserAccountStatus(data, user) {
  requireAdmin(user);

  const userId = required(data.userId, "User ID");
  const status = required(data.status, "Account status");

  if (!["Active", "Blocked"].includes(status)) {
    throw new Error("Invalid account status.");
  }

  const target = findRecord("Users", "User_ID", userId);

  if (!target || target.Role === "Admin") {
    throw new Error("Cannot modify this account.");
  }

  updateRecord("Users", "User_ID", userId, {
    Account_Status: status
  });

  logActivity(user.User_ID, "ACCOUNT_" + status.toUpperCase(),
    "Account status changed.", userId);

  return { message: "Account status updated." };
}

function adminStats(user) {
  requireAdmin(user);

  const users = getRecords("Users");
  const foods = getRecords("FoodListings");
  const requests = getRecords("PickupRequests");
  const collections = getRecords("Collections");

  return {
    totalUsers: users.length,

    pendingVerifications: users.filter(
      u => u.Verification_Status === "Pending"
    ).length,

    totalFoodListings: foods.length,

    availableFoodListings: foods.filter(
      f => f.Listing_Status === "Available"
    ).length,

    pendingRequests: requests.filter(
      r => r.Request_Status === "Pending"
    ).length,

    completedCollections: collections.length,

    totalFoodCollectedKg: collections.reduce(
      (sum, c) => sum + (Number(c.Collected_Quantity_KG) || 0), 0
    )
  };
}

/******************** DASHBOARDS ********************/

function myDashboard(user) {
  const foods = getRecords("FoodListings");
  const requests = getRecords("PickupRequests");
  const collections = getRecords("Collections");

  if (user.Role === "Admin") {
    requireAdmin(user);

    return {
      stats: adminStats(user),

      users: getRecords("Users").map(u => ({
        User_ID: u.User_ID,
        Full_Name: u.Full_Name,
        Email: u.Email,
        Phone: u.Phone,
        Role: u.Role,
        Organization_Name: u.Organization_Name,
        Verification_Status: u.Verification_Status,
        Account_Status: u.Account_Status,
        Registration_Date: u.Registration_Date,
        Last_Login: u.Last_Login
      })),

      admins: getRecords("Admins"),

      foods: foods,
      requests: requests,
      collections: collections,
      logs: getRecords("ActivityLogs").slice(-50).reverse()
    };
  }

  if (user.Role === "Provider") {
    const myFoods = foods.filter(f =>
      f.Provider_ID === user.User_ID
    );

    const foodIds = myFoods.map(f => f.Food_ID);

    return {
      user: user,
      foods: myFoods,
      requests: requests.filter(r => foodIds.includes(r.Food_ID)),
      collections: collections.filter(c => c.Provider_ID === user.User_ID)
    };
  }

  return {
    user: user,
    requests: requests.filter(r =>
      r.Requester_ID === user.User_ID
    ),

    collections: collections.filter(c =>
      c.Collector_ID === user.User_ID
    ),

    availableFoods: listFoods()
  };
}

/******************** API RESPONSE ********************/

function jsonResponse(data) {
  return ContentService.createTextOutput(
    JSON.stringify(data)
  ).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || "health";

    if (action === "health") {
      return jsonResponse({
        success: true,
        message: "FoodRescue API is running."
      });
    }

    if (action === "listFoods") {
      return jsonResponse({
        success: true,
        data: listFoods()
      });
    }

    return jsonResponse({
      success: false,
      message: "Unknown GET action."
    });

  } catch (error) {
    return jsonResponse({
      success: false,
      message: error.message
    });
  }
}

/******************** API ROUTER ********************/

function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;

  try {
    const payload = JSON.parse(
      (e && e.postData && e.postData.contents) || "{}"
    );

    const action = payload.action;
    const data = payload.data || {};
    const token = payload.token || "";

    let result;

    if (action === "register") {
      lock.waitLock(10000);
      locked = true;
      result = registerUser(data);

    } else if (action === "login") {
      result = loginUser(data);

    } else if (action === "logout") {
      result = logoutUser(token);

    } else if (action === "listFoods") {
      result = listFoods();

    } else {
      const user = getSession(token);

      switch (action) {
        case "createFood":
        case "requestPickup":
        case "updateRequestStatus":
        case "markCollected":
        case "verifyUser":
        case "setUserAccountStatus":
          lock.waitLock(10000);
          locked = true;
          break;
      }

      switch (action) {
        case "createFood":
          result = createFood(data, user);
          break;

        case "requestPickup":
          result = requestPickup(data, user);
          break;

        case "updateRequestStatus":
          result = updateRequestStatus(data, user);
          break;

        case "markCollected":
          result = markCollected(data, user);
          break;

        case "verifyUser":
          result = verifyUser(data, user);
          break;

        case "setUserAccountStatus":
          result = setUserAccountStatus(data, user);
          break;

        case "dashboard":
          result = myDashboard(user);
          break;

        default:
          throw new Error("Unknown API action.");
      }
    }

    return jsonResponse({
      success: true,
      data: result
    });

  } catch (error) {
    return jsonResponse({
      success: false,
      message: error.message
    });

  } finally {
    if (locked && lock.hasLock()) {
      lock.releaseLock();
    }
  }
}

/******************** EMAIL PERMISSION TEST ********************/

function setupEmailPermission() {
  Logger.log(
    "Remaining daily email recipients: " +
    MailApp.getRemainingDailyQuota()
  );
}

/******************** ADMIN PASSWORD SETUP / RESET ********************/

/**
 * Run manually from the Apps Script editor.
 *
 * Finds the already-existing Admin account for PRIMARY_ADMIN_EMAIL (or active Admins row),
 * confirms that the matching Admins-sheet allowlist row is Active, generates a new
 * random password, stores only its salted SHA-256 hash (<salt>:<hash>) in Users,
 * and emails the password once to the administrator via MailApp.sendEmail.
 */
function setupOrResetAdminPassword() {
  const adminEntry = syncExistingAdminToAdmins();
  const adminEmail = String(adminEntry.Email || PRIMARY_ADMIN_EMAIL).trim().toLowerCase();

  if (String(adminEntry.Admin_Status || "").trim() !== "Active") {
    throw new Error("Admin record in Admins sheet is not Active.");
  }

  const user = findRecord("Users", "User_ID", adminEntry.User_ID);
  if (!user || String(user.Email || "").trim().toLowerCase() !== adminEmail) {
    throw new Error("Matching Admin user row not found in Users sheet.");
  }

  const generatedPassword = generateSecurePassword(16);
  const salt = Utilities.getUuid();
  const saltedHash = salt + ":" + hashPassword(generatedPassword, salt);

  updateRecord("Users", "User_ID", user.User_ID, {
    Password_Hash: saltedHash,
    Account_Status: "Active"
  });

  MailApp.sendEmail({
    to: adminEmail,
    subject: "FoodRescue Admin Password Setup",
    name: EMAIL_CONFIG.SENDER_NAME,
    body: [
      "Hello " + (adminEntry.Admin_Name || "Admin") + ",",
      "",
      "Your FoodRescue administrator password has been configured.",
      "",
      "Login Email: " + adminEmail,
      "Password: " + generatedPassword,
      "",
      "Please store this password safely and use this same password every time you sign in.",
      "",
      "Regards,",
      "FoodRescue Team"
    ].join("\n")
  });

  logActivity(
    user.User_ID,
    "ADMIN_PASSWORD_CONFIGURED",
    "One-time admin password hashed in Users and emailed to administrator.",
    user.User_ID
  );

  Logger.log("Admin password hashed in Users and emailed to " + adminEmail);
}
