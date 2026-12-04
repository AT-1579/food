/**
 * FoodRescue — Authentication, Password Hashing (<salt>:<hash>),
 * Separate `Admins` Sheet Verification, Admin Email Setup & Session Tokens.
 */

const PRIMARY_ADMIN_EMAIL = "pandaat2729@gmail.com";

// ---------- Password Hashing (<salt>:<hash>) ----------

function computeSha256Hex_(inputStr) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    inputStr,
    Utilities.Charset.UTF_8
  );
  return digest.map(function (b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? "0" + v : v;
  }).join("");
}

function hashPasswordSalted_(password) {
  const salt = Utilities.getUuid();
  const hash = computeSha256Hex_(salt + password);
  return salt + ":" + hash;
}

function verifyPasswordSalted_(enteredPassword, storedPasswordHash) {
  const stored = String(storedPasswordHash || "");
  const sepIdx = stored.indexOf(":");
  if (sepIdx <= 0) {
    return false;
  }
  const salt = stored.slice(0, sepIdx);
  const expectedHash = stored.slice(sepIdx + 1);
  if (!salt || !expectedHash) {
    return false;
  }
  const actualHash = computeSha256Hex_(salt + String(enteredPassword || ""));
  return actualHash === expectedHash;
}

function generateSecureRandomPassword_(length) {
  const len = length || 16;
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*?";
  const all = upper + lower + digits + symbols;

  // Derive entropy bytes from UUID + timestamp digest
  const entropyHex = computeSha256Hex_(Utilities.getUuid() + "|" + Utilities.getUuid() + "|" + Date.now());
  const chars = [
    upper.charAt(parseInt(entropyHex.slice(0, 2), 16) % upper.length),
    lower.charAt(parseInt(entropyHex.slice(2, 4), 16) % lower.length),
    digits.charAt(parseInt(entropyHex.slice(4, 6), 16) % digits.length),
    symbols.charAt(parseInt(entropyHex.slice(6, 8), 16) % symbols.length)
  ];

  for (let i = chars.length; i < len; i++) {
    const bytePos = (i * 2) % (entropyHex.length - 2);
    const val = parseInt(entropyHex.slice(bytePos, bytePos + 2), 16);
    chars.push(all.charAt(val % all.length));
  }

  // Deterministic Fisher-Yates shuffle using fresh digest
  const shuffleHex = computeSha256Hex_(entropyHex + Utilities.getUuid());
  for (let i = chars.length - 1; i > 0; i--) {
    const j = parseInt(shuffleHex.slice((i * 2) % 60, ((i * 2) % 60) + 2), 16) % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

// ---------- One-Time Admin Sheet & Password Setup ----------

/**
 * One-time setup function:
 * 1. Creates the `Admins` sheet with exact columns:
 *    Admin_ID, User_ID, Email, Admin_Name, Admin_Status, Created_At, Last_Login
 * 2. Registers the existing Admin account from `Users` into `Admins`
 *    without creating duplicate Users or duplicate Admins rows, and without storing passwords in `Admins`.
 */
function setupAdminsSheet() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getSpreadsheet_();
    let adminsSheet = ss.getSheetByName(TABS.ADMINS);
    if (!adminsSheet) {
      adminsSheet = ss.insertSheet(TABS.ADMINS);
    }
    if (adminsSheet.getLastRow() === 0) {
      adminsSheet.getRange(1, 1, 1, ADMINS_HEADERS.length).setValues([ADMINS_HEADERS]);
      adminsSheet.getRange(1, 1, 1, ADMINS_HEADERS.length)
        .setFontWeight("bold")
        .setBackground("#e9f4ed")
        .setFontColor("#15563c");
      adminsSheet.setFrozenRows(1);
    }

    const users = readSheetObjects_(TABS.USERS);
    const existingAdminUser = users.find(function (u) {
      const email = String(pickField_(u, ["Email", "email"], "")).trim().toLowerCase();
      const role = String(pickField_(u, ["Role", "role"], "")).trim().toLowerCase();
      return email === PRIMARY_ADMIN_EMAIL || role === "admin";
    });

    if (!existingAdminUser) {
      throw new Error("Existing Admin user was not found in Users sheet. Preserve your Admin user in Users first.");
    }

    const userId = String(pickField_(existingAdminUser, ["User_ID", "id"], "")).trim();
    const adminEmail = String(pickField_(existingAdminUser, ["Email", "email"], "")).trim().toLowerCase();
    const adminName = String(pickField_(existingAdminUser, ["Name", "Full_Name", "Admin_Name", "name"], "System Administrator")).trim();

    const admins = readSheetObjects_(TABS.ADMINS);
    const alreadyRegistered = admins.some(function (a) {
      return String(a.User_ID || "").trim() === userId ||
        String(a.Email || "").trim().toLowerCase() === adminEmail;
    });

    if (!alreadyRegistered) {
      appendSheetObject_(TABS.ADMINS, {
        Admin_ID: generateId_("ADM"),
        User_ID: userId,
        Email: adminEmail,
        Admin_Name: adminName,
        Admin_Status: "Active",
        Created_At: nowTimestamp_(),
        Last_Login: ""
      });
      logActivity_(existingAdminUser, "ADMINS_SHEET_INITIALIZED", "admin", userId, "Registered existing admin in Admins sheet");
      return "Admins sheet ready. Existing admin (" + adminEmail + ") registered.";
    }

    return "Admins sheet already initialized for " + adminEmail + ". No duplicate created.";
  } finally {
    lock.releaseLock();
  }
}

/**
 * One-time setup / reset function for the existing Admin password:
 * - Matches `pandaat2729@gmail.com` (or active record in `Admins`).
 * - Generates a secure random password once.
 * - Stores `<salt>:<hash>` in `Users.Password_Hash` (never in `Admins`).
 * - Emails the generated password once via `MailApp.sendEmail`.
 */
function setupOrResetAdminPassword() {
  setupAdminsSheet();

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const admins = readSheetObjects_(TABS.ADMINS);
    const activeAdmin = admins.find(function (a) {
      return String(a.Email || "").trim().toLowerCase() === PRIMARY_ADMIN_EMAIL &&
        String(a.Admin_Status || "").trim() === "Active";
    }) || admins.find(function (a) {
      return String(a.Admin_Status || "").trim() === "Active";
    });

    if (!activeAdmin) {
      throw new Error("No Active Admin record found in Admins sheet.");
    }

    const adminEmail = String(activeAdmin.Email || "").trim().toLowerCase();
    const adminUserId = String(activeAdmin.User_ID || "").trim();

    const users = readSheetObjects_(TABS.USERS);
    const userRow = users.find(function (u) {
      return String(pickField_(u, ["User_ID", "id"], "")).trim() === adminUserId &&
        String(pickField_(u, ["Email", "email"], "")).trim().toLowerCase() === adminEmail;
    });

    if (!userRow) {
      throw new Error("Matching Admin row not found in Users sheet for " + adminEmail);
    }

    const generatedPassword = generateSecureRandomPassword_(16);
    const saltedHash = hashPasswordSalted_(generatedPassword);

    const usersSheet = getSheetStrict_(TABS.USERS);
    const userHeaders = getHeaders_(usersSheet);
    setFieldIfHeaderExists_(userHeaders, userRow, ["Password_Hash", "password_hash"], saltedHash);
    setFieldIfHeaderExists_(userHeaders, userRow, ["Account_Status", "account_status", "Status"], "Active");
    updateSheetObject_(TABS.USERS, userRow._rowIndex, userRow);

    MailApp.sendEmail({
      to: adminEmail,
      subject: "FoodRescue Admin Account Password",
      body: [
        "Hello " + (activeAdmin.Admin_Name || "Admin") + ",",
        "",
        "Your FoodRescue Administrator login password has been generated and securely hashed in the Users database.",
        "",
        "Login Email: " + adminEmail,
        "Password: " + generatedPassword,
        "",
        "Please save this password securely and use this same password every time you log in to the FoodRescue Admin dashboard.",
        "",
        "— FoodRescue System"
      ].join("\n")
    });

    logActivity_(userRow, "ADMIN_PASSWORD_PROVISIONED", "admin", adminUserId, "One-time password emailed to " + adminEmail);
    return "Admin password generated, stored as <salt>:<hash> in Users, and emailed to " + adminEmail + ".";
  } finally {
    lock.releaseLock();
  }
}

// ---------- Session Token Signing & Verification ----------

function getSigningSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("FOODRESCUE_TOKEN_SECRET");
  if (!secret) {
    secret = Utilities.getUuid() + "-" + Utilities.getUuid();
    props.setProperty("FOODRESCUE_TOKEN_SECRET", secret);
  }
  return secret;
}

function issueSessionToken_(userId, role) {
  const claims = {
    uid: userId,
    role: role,
    jti: Utilities.getUuid().slice(0, 12),
    exp: Date.now() + (12 * 60 * 60 * 1000) // 12 hours
  };
  const payloadB64 = Utilities.base64EncodeWebSafe(JSON.stringify(claims));
  const sigBytes = Utilities.computeHmacSha256Signature(payloadB64, getSigningSecret_());
  const sigB64 = Utilities.base64EncodeWebSafe(sigBytes);
  return payloadB64 + "." + sigB64;
}

function verifyTokenClaims_(token) {
  if (!token || typeof token !== "string" || token.indexOf(".") === -1) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const expectedSig = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(parts[0], getSigningSecret_())
  );
  if (parts[1] !== expectedSig) return null;

  try {
    const json = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString();
    const claims = JSON.parse(json);
    if (!claims.uid || !claims.exp || Date.now() > claims.exp) {
      return null;
    }
    // Check revocation list in CacheService (for explicit logout)
    if (claims.jti && CacheService.getScriptCache().get("REVOKED_" + claims.jti)) {
      return null;
    }
    return claims;
  } catch (e) {
    return null;
  }
}

function authenticateSession_(payload) {
  const token = String(payload.token || payload.session_token || "").trim();
  const claims = verifyTokenClaims_(token);
  if (!claims) return null;

  const users = readSheetObjects_(TABS.USERS);
  const user = users.find(function (u) {
    return String(pickField_(u, ["User_ID", "id"], "")).trim() === claims.uid;
  });
  if (!user) return null;

  const acctStatus = String(pickField_(user, ["Account_Status", "account_status", "Status"], "")).trim();
  if (acctStatus !== "Active") return null;

  // Never trust frontend role: derive role from Users sheet (+ Admins check for Admin)
  const role = String(pickField_(user, ["Role", "role"], "")).trim();
  if (role.toLowerCase() === "admin") {
    if (!isAuthorizedActiveAdmin_(user)) {
      return null;
    }
  }
  return user;
}

function isAuthorizedActiveAdmin_(user) {
  const role = String(pickField_(user, ["Role", "role"], "")).trim().toLowerCase();
  if (role !== "admin") return false;

  const userId = String(pickField_(user, ["User_ID", "id"], "")).trim();
  const email = String(pickField_(user, ["Email", "email"], "")).trim().toLowerCase();
  if (!userId || !email) return false;

  const admins = readSheetObjects_(TABS.ADMINS);
  const match = admins.find(function (a) {
    return String(a.User_ID || "").trim() === userId &&
      String(a.Email || "").trim().toLowerCase() === email;
  });
  return Boolean(match && String(match.Admin_Status || "").trim() === "Active");
}

function requireActiveAdmin_(user) {
  if (!isAuthorizedActiveAdmin_(user)) {
    throw new Error("Unauthorized: Active Admin verification in Admins sheet required.");
  }
}

function sanitizeUserRecord_(u) {
  return {
    User_ID: pickField_(u, ["User_ID", "id"], ""),
    Name: pickField_(u, ["Name", "Full_Name", "name"], ""),
    Email: pickField_(u, ["Email", "email"], ""),
    Role: pickField_(u, ["Role", "role"], ""),
    Organization: pickField_(u, ["Organization", "Organization_Name", "organization"], ""),
    Phone: pickField_(u, ["Phone", "Phone_Number", "phone"], ""),
    Verification_Status: pickField_(u, ["Verification_Status", "verified"], "Pending"),
    Account_Status: pickField_(u, ["Account_Status", "status"], "Active"),
    Registration_Date: pickField_(u, ["Registration_Date", "Created_At", "created_at"], ""),
    Last_Login: pickField_(u, ["Last_Login", "last_login"], "")
  };
}

// ---------- Public Registration & Login ----------

function registerUser_(payload) {
  const name = String(pickField_(payload, ["name", "Name", "full_name"], "")).trim();
  const email = String(pickField_(payload, ["email", "Email"], "")).trim().toLowerCase();
  const password = String(pickField_(payload, ["password", "Password"], ""));
  const rawRole = String(pickField_(payload, ["role", "Role"], "")).trim().toLowerCase();
  const organization = String(pickField_(payload, ["organization", "Organization"], "")).trim();
  const phone = String(pickField_(payload, ["phone", "Phone"], "")).trim();

  const roleMap = {
    provider: "Provider",
    ngo: "NGO",
    volunteer: "Volunteer"
  };

  if (!name || name.length > 100) {
    return { success: false, message: "Please provide a valid full name." };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, message: "Please provide a valid email address." };
  }
  if (password.length < 8) {
    return { success: false, message: "Password must be at least 8 characters long." };
  }
  if (!roleMap[rawRole]) {
    return { success: false, message: "Public registration is allowed only for Provider, NGO, or Volunteer roles." };
  }

  const normalizedRole = roleMap[rawRole];
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const usersSheet = getOrCreateSheet_(TABS.USERS);
    const headers = getHeaders_(usersSheet);
    const users = readSheetObjects_(TABS.USERS);

    const duplicate = users.some(function (u) {
      return String(pickField_(u, ["Email", "email"], "")).trim().toLowerCase() === email;
    });
    if (duplicate) {
      return { success: false, message: "An account with this email already exists." };
    }

    const nowStr = nowTimestamp_();
    const userId = generateId_("USR");
    const saltedPasswordHash = hashPasswordSalted_(password);

    const newUser = {};
    setFieldIfHeaderExists_(headers, newUser, ["User_ID", "id"], userId);
    setFieldIfHeaderExists_(headers, newUser, ["Name", "Full_Name", "name"], name);
    setFieldIfHeaderExists_(headers, newUser, ["Email", "email"], email);
    setFieldIfHeaderExists_(headers, newUser, ["Password_Hash", "password_hash"], saltedPasswordHash);
    setFieldIfHeaderExists_(headers, newUser, ["Role", "role"], normalizedRole);
    setFieldIfHeaderExists_(headers, newUser, ["Organization", "Organization_Name", "organization"], normalizedRole === "Volunteer" ? "" : organization);
    setFieldIfHeaderExists_(headers, newUser, ["Phone", "Phone_Number", "phone"], phone);
    setFieldIfHeaderExists_(headers, newUser, ["Verification_Status", "verified"], "Pending");
    setFieldIfHeaderExists_(headers, newUser, ["Account_Status", "status"], "Active");
    setFieldIfHeaderExists_(headers, newUser, ["Registration_Date", "Created_At", "created_at"], nowStr);
    setFieldIfHeaderExists_(headers, newUser, ["Last_Login", "last_login"], "");

    appendSheetObject_(TABS.USERS, newUser);
    logActivity_(newUser, "USER_REGISTERED", "user", userId, "Role: " + normalizedRole);

    return {
      success: true,
      message: "Registration successful. Your account verification status is Pending.",
      data: { User_ID: userId, Role: normalizedRole, Verification_Status: "Pending" }
    };
  } finally {
    lock.releaseLock();
  }
}

function loginUser_(payload) {
  const email = String(pickField_(payload, ["email", "Email"], "")).trim().toLowerCase();
  const password = String(pickField_(payload, ["password", "Password"], ""));

  if (!email || !password) {
    return { success: false, message: "Email and password are required." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const usersSheet = getSheetStrict_(TABS.USERS);
    const userHeaders = getHeaders_(usersSheet);
    const users = readSheetObjects_(TABS.USERS);

    const user = users.find(function (u) {
      return String(pickField_(u, ["Email", "email"], "")).trim().toLowerCase() === email;
    });

    if (!user) {
      return { success: false, message: "Invalid email or password." };
    }

    const accountStatus = String(pickField_(user, ["Account_Status", "account_status", "Status"], "")).trim();
    if (accountStatus !== "Active") {
      return { success: false, message: "Your account is not active. Please contact an administrator." };
    }

    const storedHash = String(pickField_(user, ["Password_Hash", "password_hash"], ""));
    if (!verifyPasswordSalted_(password, storedHash)) {
      return { success: false, message: "Invalid email or password." };
    }

    const userId = String(pickField_(user, ["User_ID", "id"], "")).trim();
    const role = String(pickField_(user, ["Role", "role"], "")).trim();
    const nowStr = nowTimestamp_();

    // Admin secondary authorization against `Admins` sheet
    if (role.toLowerCase() === "admin") {
      const admins = readSheetObjects_(TABS.ADMINS);
      const adminRec = admins.find(function (a) {
        return String(a.User_ID || "").trim() === userId &&
          String(a.Email || "").trim().toLowerCase() === email;
      });

      if (!adminRec || String(adminRec.Admin_Status || "").trim() !== "Active") {
        logActivity_(user, "ADMIN_LOGIN_DENIED", "admin", userId, "Missing or disabled Admins record");
        return { success: false, message: "Admin access denied. Account is disabled or not registered in Admins." };
      }

      adminRec.Last_Login = nowStr;
      updateSheetObject_(TABS.ADMINS, adminRec._rowIndex, adminRec);
    }

    setFieldIfHeaderExists_(userHeaders, user, ["Last_Login", "last_login"], nowStr);
    updateSheetObject_(TABS.USERS, user._rowIndex, user);

    const token = issueSessionToken_(userId, role);
    logActivity_(user, "USER_LOGIN", "user", userId, "Role: " + role);

    return {
      success: true,
      message: "Login successful.",
      data: {
        token: token,
        User_ID: userId,
        Role: role,
        user: sanitizeUserRecord_(user)
      }
    };
  } finally {
    lock.releaseLock();
  }
}

function logoutUser_(user, payload) {
  const token = String(payload.token || payload.session_token || "").trim();
  const claims = verifyTokenClaims_(token);
  if (claims && claims.jti) {
    CacheService.getScriptCache().put("REVOKED_" + claims.jti, "1", 12 * 60 * 60);
  }
  logActivity_(user, "USER_LOGOUT", "user", pickField_(user, ["User_ID", "id"], ""), "Signed out");
  return { success: true, message: "Signed out successfully." };
}

// ---------- Admin User Management (Protected) ----------

function verifyUser_(adminUser, payload) {
  requireActiveAdmin_(adminUser);

  const targetUserId = String(pickField_(payload, ["user_id", "User_ID"], "")).trim();
  const decision = String(pickField_(payload, ["status", "Verification_Status", "operation"], "Verified")).trim();
  const mappedStatus = (decision.toLowerCase() === "reject" || decision.toLowerCase() === "rejected")
    ? "Rejected"
    : "Verified";

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const usersSheet = getSheetStrict_(TABS.USERS);
    const headers = getHeaders_(usersSheet);
    const users = readSheetObjects_(TABS.USERS);
    const target = users.find(function (u) {
      return String(pickField_(u, ["User_ID", "id"], "")).trim() === targetUserId;
    });
    if (!target) {
      return { success: false, message: "Target user not found." };
    }

    setFieldIfHeaderExists_(headers, target, ["Verification_Status", "verified"], mappedStatus);
    updateSheetObject_(TABS.USERS, target._rowIndex, target);
    logActivity_(adminUser, "USER_VERIFICATION_" + mappedStatus.toUpperCase(), "user", targetUserId, "Updated by admin");

    return {
      success: true,
      message: "User verification updated to " + mappedStatus + ".",
      data: sanitizeUserRecord_(target)
    };
  } finally {
    lock.releaseLock();
  }
}

function adminUpdateUserStatus_(adminUser, payload) {
  requireActiveAdmin_(adminUser);

  const targetUserId = String(pickField_(payload, ["user_id", "User_ID"], "")).trim();
  const nextStatus = String(pickField_(payload, ["account_status", "Account_Status", "status"], "")).trim();
  if (["Active", "Blocked", "Disabled"].indexOf(nextStatus) === -1) {
    return { success: false, message: "Account status must be Active, Blocked, or Disabled." };
  }
  if (targetUserId === String(pickField_(adminUser, ["User_ID", "id"], "")).trim() && nextStatus !== "Active") {
    return { success: false, message: "Administrators cannot disable their own account." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const usersSheet = getSheetStrict_(TABS.USERS);
    const headers = getHeaders_(usersSheet);
    const users = readSheetObjects_(TABS.USERS);
    const target = users.find(function (u) {
      return String(pickField_(u, ["User_ID", "id"], "")).trim() === targetUserId;
    });
    if (!target) {
      return { success: false, message: "User not found." };
    }

    setFieldIfHeaderExists_(headers, target, ["Account_Status", "status"], nextStatus);
    updateSheetObject_(TABS.USERS, target._rowIndex, target);
    logActivity_(adminUser, "ADMIN_ACCOUNT_" + nextStatus.toUpperCase(), "user", targetUserId, "Status set to " + nextStatus);

    return {
      success: true,
      message: "User account status updated to " + nextStatus + ".",
      data: sanitizeUserRecord_(target)
    };
  } finally {
    lock.releaseLock();
  }
}
