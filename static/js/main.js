document.addEventListener("DOMContentLoaded", () => {
  // Registration organisation toggle
  const roleSelect = document.getElementById("roleSelect");
  const orgField = document.getElementById("orgField");
  const updateOrg = () => {
    if (!roleSelect || !orgField) return;
    orgField.style.display = roleSelect.value.toLowerCase() === "volunteer" ? "none" : "grid";
  };
  if (roleSelect) {
    roleSelect.addEventListener("change", updateOrg);
    updateOrg();
  }

  // Auto-fade flash messages
  document.querySelectorAll(".flash").forEach((el) => {
    window.setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(-5px)";
      window.setTimeout(() => el.remove(), 350);
    }, 5500);
  });

  // Admin dashboard tab switching
  const tabBtns = document.querySelectorAll("[data-admin-tab]");
  const tabPanels = document.querySelectorAll("[data-admin-panel]");
  if (tabBtns.length && tabPanels.length) {
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-admin-tab");
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        tabPanels.forEach((p) => {
          p.style.display = p.getAttribute("data-admin-panel") === target ? "block" : "none";
        });
      });
    });
  }

  // Real-time 15-second dashboard synchronization
  const syncRoot = document.getElementById("dashboardSyncRoot");
  if (!syncRoot) return;

  const SYNC_INTERVAL_MS = 15000;
  const syncUrl = syncRoot.dataset.syncUrl || "/api/dashboard-sync";
  const syncDot = document.getElementById("syncDot");
  const syncLabel = document.getElementById("syncLabel");
  const syncLastUpdated = document.getElementById("syncLastUpdated");
  const manualRefreshBtn = document.getElementById("manualRefreshBtn");
  const syncAlert = document.getElementById("syncAlert");

  let inFlight = false;
  let timerId = null;
  let activeController = null;
  const sigCache = {};

  const esc = (v) => String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const statusClass = (val) => "status-" + String(val || "").toLowerCase().replace(/[^a-z0-9_-]/g, "");

  const hasChanged = (key, data) => {
    const sig = JSON.stringify(data);
    if (sigCache[key] === sig) return false;
    sigCache[key] = sig;
    return true;
  };

  const setSyncState = (state, text) => {
    if (syncDot) {
      syncDot.classList.remove("is-syncing", "is-paused", "is-error");
      if (state === "syncing") syncDot.classList.add("is-syncing");
      if (state === "paused") syncDot.classList.add("is-paused");
      if (state === "error") syncDot.classList.add("is-error");
    }
    if (syncLabel && text) syncLabel.textContent = text;
  };

  const showSyncError = (msg) => {
    if (!syncAlert) return;
    if (!msg) {
      syncAlert.innerHTML = "";
      return;
    }
    syncAlert.innerHTML = `<div class="flash flash-warning">${esc(msg)}</div>`;
  };

  const renderSkeletonOverlay = (show) => {
    const skel = document.getElementById("manualSyncSkeleton");
    if (!skel) return;
    skel.style.display = show ? "grid" : "none";
  };

  // ---------- Provider DOM Updater ----------
  const updateProviderDom = (data) => {
    const listings = data.listings || [];
    const requests = data.pickup_requests || [];
    const user = data.user || {};

    const verifyBadge = document.getElementById("providerVerifyBadge");
    const addBtn = document.getElementById("providerAddBtn");
    const verifyWarn = document.getElementById("providerVerifyWarning");
    const isVerified = user.Verification_Status === "Verified";
    if (verifyBadge) {
      verifyBadge.textContent = "Verification: " + (user.Verification_Status || "Pending");
      verifyBadge.style.display = isVerified ? "none" : "inline-flex";
    }
    if (addBtn) addBtn.style.display = isVerified ? "inline-flex" : "none";
    if (verifyWarn) {
      verifyWarn.style.display = isVerified ? "none" : "block";
      verifyWarn.innerHTML = `Your provider account status is <strong>${esc(user.Verification_Status || "Pending")}</strong>. Once an administrator verifies your account, you can publish food listings.`;
    }

    if (hasChanged("provider_summary", [listings.length, listings.map((l) => l.Listing_Status)])) {
      const totalEl = document.getElementById("provTotalCount");
      const availEl = document.getElementById("provAvailCount");
      const colEl = document.getElementById("provCollectedCount");
      const countLabel = document.getElementById("provListingsCountLabel");
      if (totalEl) totalEl.textContent = listings.length;
      if (availEl) availEl.textContent = listings.filter((l) => l.Listing_Status === "Available").length;
      if (colEl) colEl.textContent = listings.filter((l) => l.Listing_Status === "Collected").length;
      if (countLabel) countLabel.textContent = `${listings.length} records`;

      const listingsWrap = document.getElementById("providerListingsWrap");
      if (listingsWrap) {
        listingsWrap.innerHTML = listings.length ? `
          <div class="table-scroll">
            <table>
              <thead><tr><th>Food</th><th>Category</th><th>Quantity</th><th>Pickup deadline</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${listings.map((item) => `
                  <tr>
                    <td><strong>${esc(item.Food_Name)}</strong><small>${esc((item.Food_Description || "").slice(0, 65))}</small></td>
                    <td>${esc(item.Food_Category || "—")}</td>
                    <td>${esc(item.Quantity_KG)} kg</td>
                    <td>${esc(item.Pickup_Deadline)}</td>
                    <td><span class="table-status ${statusClass(item.Listing_Status)}">${esc(item.Listing_Status)}</span></td>
                    <td><a class="text-link" href="/food/${encodeURIComponent(item.Food_ID)}">Open →</a></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state compact"><h3>Your first listing starts here</h3><p>Add surplus food so verified partners can request a pickup.</p></div>`;
      }
    }

    if (hasChanged("provider_requests", requests)) {
      const reqWrap = document.getElementById("providerRequestsWrap");
      if (reqWrap) {
        reqWrap.innerHTML = requests.length ? `
          <div class="table-scroll">
            <table>
              <thead><tr><th>Food</th><th>Requester</th><th>Requested Qty</th><th>Message</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${requests.map((r) => `
                  <tr>
                    <td><strong>${esc(r.Food_Name)}</strong><small>${esc(r.Request_ID)}</small></td>
                    <td>${esc(r.Requester_ID)}<small>${esc(r.Requester_Role)}</small></td>
                    <td>${esc(r.Requested_Quantity_KG)} kg</td>
                    <td>${esc(r.Request_Message || "—")}</td>
                    <td><span class="table-status ${statusClass(r.Request_Status)}">${esc(r.Request_Status)}</span></td>
                    <td>
                      ${r.Request_Status === "Pending" ? `
                        <div class="inline-actions">
                          <form method="post" action="/request/${encodeURIComponent(r.Request_ID)}/approve"><button type="submit" class="btn btn-primary btn-small">Approve</button></form>
                          <form method="post" action="/request/${encodeURIComponent(r.Request_ID)}/reject"><button type="submit" class="btn btn-outline btn-small">Reject</button></form>
                        </div>
                      ` : (r.Request_Status === "Approved" ? `
                        <form method="post" action="/request/${encodeURIComponent(r.Request_ID)}/collect"><button type="submit" class="btn btn-primary btn-small">Mark collected</button></form>
                      ` : "—")}
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state compact"><p>No pickup requests yet. They will appear here when an NGO or volunteer requests your food.</p></div>`;
      }
    }
  };

  // ---------- NGO / Volunteer DOM Updater ----------
  const updateReceiverDom = (data) => {
    const listings = data.listings || [];
    const requests = data.requests || [];
    const collections = data.collections || [];
    const user = data.user || {};
    const isVerified = user.Verification_Status === "Verified";

    const badge = document.getElementById("receiverVerifyBadge");
    const warn = document.getElementById("receiverVerifyWarning");
    if (badge) {
      badge.textContent = isVerified ? "✓ Verified account" : `Verification: ${user.Verification_Status || "Pending"}`;
    }
    if (warn) {
      warn.style.display = isVerified ? "none" : "block";
      warn.innerHTML = `Your account is currently <strong>${esc(user.Verification_Status || "Pending")}</strong>. You can browse listings, but cannot request pickups until verified by an administrator.`;
    }

    const foodGridWrap = document.getElementById("receiverFoodsWrap");
    const activeInputInsideGrid = foodGridWrap && foodGridWrap.contains(document.activeElement);
    if (foodGridWrap && !activeInputInsideGrid && hasChanged("receiver_foods", [listings, isVerified])) {
      // Preserve any typed form drafts keyed by Food_ID
      const drafts = {};
      foodGridWrap.querySelectorAll("form.request-form").forEach((f) => {
        const fid = f.getAttribute("data-food-id");
        if (!fid) return;
        drafts[fid] = {
          qty: f.querySelector("input[name='quantity_kg']")?.value,
          msg: f.querySelector("input[name='message']")?.value
        };
      });

      foodGridWrap.innerHTML = listings.length ? `
        <div class="food-grid">
          ${listings.map((item) => {
            const draft = drafts[item.Food_ID] || {};
            const qtyVal = draft.qty || item.Quantity_KG;
            const msgVal = draft.msg || "";
            return `
              <article class="food-card">
                ${item.Food_Image_URL
                  ? `<img class="food-image" src="${esc(item.Food_Image_URL)}" alt="${esc(item.Food_Name)}">`
                  : `<div class="food-placeholder"><span>🥘</span><small>${esc(item.Food_Category || "FOOD RESCUE LISTING")}</small></div>`}
                <div class="food-card-body">
                  <div class="card-topline">
                    <span class="status-pill">● ${esc(item.Listing_Status)}</span>
                    <span class="quantity">${esc(item.Quantity_KG)} kg</span>
                  </div>
                  <h3>${esc(item.Food_Name)}</h3>
                  <p>${esc(item.Food_Description || "Surplus food shared by a local provider.")}</p>
                  <div class="card-meta">
                    <span>${esc(item.Pickup_Address)}</span>
                    <span>By ${esc(item.Pickup_Deadline)}</span>
                  </div>
                  ${isVerified ? `
                    <form method="post" action="/food/${encodeURIComponent(item.Food_ID)}/request" class="request-form" data-food-id="${esc(item.Food_ID)}">
                      <input type="number" name="quantity_kg" min="0.1" max="${esc(item.Quantity_KG)}" step="0.1" value="${esc(qtyVal)}" required placeholder="Quantity (kg)">
                      <input name="message" value="${esc(msgVal)}" placeholder="Pickup note (optional)" maxlength="250">
                      <button type="submit" class="btn btn-primary full-btn">Request pickup</button>
                    </form>
                  ` : `<button type="button" class="btn btn-outline full-btn" disabled>Verification required</button>`}
                </div>
              </article>
            `;
          }).join("")}
        </div>
      ` : `<div class="empty-state"><h3>No food available right now</h3><p>Check again later for new surplus listings.</p></div>`;
    }

    if (hasChanged("receiver_requests", requests)) {
      const reqWrap = document.getElementById("receiverRequestsWrap");
      if (reqWrap) {
        reqWrap.innerHTML = requests.length ? `
          <div class="table-scroll">
            <table>
              <thead><tr><th>Food</th><th>Requested Qty</th><th>Request date</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${requests.map((r) => `
                  <tr>
                    <td><strong>${esc(r.Food_Name)}</strong><small>${esc(r.Request_ID)}</small></td>
                    <td>${esc(r.Requested_Quantity_KG)} kg</td>
                    <td>${esc(r.Created_At)}</td>
                    <td><span class="table-status ${statusClass(r.Request_Status)}">${esc(r.Request_Status)}</span></td>
                    <td>
                      ${r.Request_Status === "Approved"
                        ? `<form method="post" action="/request/${encodeURIComponent(r.Request_ID)}/collect"><button type="submit" class="btn btn-primary btn-small">Confirm collected</button></form>`
                        : "—"}
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state compact"><p>You haven't requested a pickup yet.</p></div>`;
      }
    }

    if (hasChanged("receiver_collections", collections)) {
      const colWrap = document.getElementById("receiverCollectionsWrap");
      if (colWrap) {
        colWrap.innerHTML = collections.length ? `
          <div class="table-scroll">
            <table>
              <thead><tr><th>Collection ID</th><th>Food ID</th><th>Collected Qty</th><th>Collected At</th><th>Status</th></tr></thead>
              <tbody>
                ${collections.map((c) => `
                  <tr>
                    <td><strong>${esc(c.Collection_ID)}</strong></td>
                    <td>${esc(c.Food_ID)}</td>
                    <td>${esc(c.Collected_Quantity_KG)} kg</td>
                    <td>${esc(c.Collection_DateTime)}</td>
                    <td><span class="table-status status-collected">${esc(c.Collection_Status)}</span></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state compact"><p>No completed collections recorded yet.</p></div>`;
      }
    }
  };

  // ---------- Admin DOM Updater ----------
  const updateAdminDom = (data) => {
    const stats = data.stats || {};
    const users = data.users || [];
    const admins = data.admins || [];
    const listings = data.listings || [];
    const requests = data.requests || [];
    const collections = data.collections || [];
    const logs = data.logs || [];

    if (hasChanged("admin_stats", stats)) {
      const sUsers = document.getElementById("admStatUsers");
      const sPending = document.getElementById("admStatPending");
      const sFoods = document.getElementById("admStatFoods");
      const sCol = document.getElementById("admStatCollected");
      if (sUsers) sUsers.textContent = stats.totalUsers ?? users.length;
      if (sPending) sPending.textContent = stats.pendingVerifications ?? 0;
      if (sFoods) sFoods.textContent = `${stats.availableFoodListings ?? 0} / ${stats.totalFoodListings ?? listings.length}`;
      if (sCol) sCol.textContent = `${Number(stats.totalFoodCollectedKg || 0).toFixed(1)} kg`;
      const sColSub = document.getElementById("admStatCollectedSub");
      if (sColSub) sColSub.textContent = `Total food collected (${stats.completedCollections ?? collections.length})`;
    }

    // Update tab counts cleanly
    const countMap = {
      users: `Users & Verification (${users.length})`,
      admins: `Admins Allowlist (${admins.length})`,
      foods: `Food Listings (${listings.length})`,
      requests: `Requests & Collections (${requests.length})`,
      logs: `Activity Logs (${logs.length})`
    };
    Object.keys(countMap).forEach((k) => {
      const btn = document.querySelector(`[data-admin-tab="${k}"]`);
      if (btn) btn.textContent = countMap[k];
    });

    if (hasChanged("admin_users", users)) {
      const body = document.getElementById("adminUsersTbody");
      if (body) {
        body.innerHTML = users.length ? users.map((u) => `
          <tr>
            <td><strong>${esc(u.Full_Name)}</strong><small>${esc(u.Email)}${u.Phone ? " · " + esc(u.Phone) : ""}</small></td>
            <td>${esc(u.Role)}</td>
            <td>${esc(u.Organization_Name || "—")}</td>
            <td><span class="table-status ${statusClass(u.Verification_Status)}">${esc(u.Verification_Status)}</span></td>
            <td><span class="table-status ${statusClass(u.Account_Status)}">${esc(u.Account_Status)}</span></td>
            <td>
              ${u.Role !== "Admin" ? `
                <div class="inline-actions">
                  ${u.Verification_Status !== "Verified" ? `<form method="post" action="/admin/user/${encodeURIComponent(u.User_ID)}/verify"><input type="hidden" name="status" value="Verified"><button type="submit" class="btn btn-primary btn-small">Verify</button></form>` : ""}
                  ${u.Verification_Status !== "Rejected" ? `<form method="post" action="/admin/user/${encodeURIComponent(u.User_ID)}/verify"><input type="hidden" name="status" value="Rejected"><button type="submit" class="btn btn-outline btn-small">Reject</button></form>` : ""}
                  ${u.Account_Status === "Active"
                    ? `<form method="post" action="/admin/user/${encodeURIComponent(u.User_ID)}/account-status"><input type="hidden" name="status" value="Blocked"><button type="submit" class="btn btn-outline btn-small">Block</button></form>`
                    : `<form method="post" action="/admin/user/${encodeURIComponent(u.User_ID)}/account-status"><input type="hidden" name="status" value="Active"><button type="submit" class="btn btn-primary btn-small">Activate</button></form>`}
                </div>
              ` : `<span class="muted">Protected Admin</span>`}
            </td>
          </tr>
        `).join("") : `<tr><td colspan="6">No user records found in Google Sheets.</td></tr>`;
      }
    }

    if (hasChanged("admin_admins", admins)) {
      const body = document.getElementById("adminAdminsTbody");
      if (body) {
        body.innerHTML = admins.length ? admins.map((a) => `
          <tr>
            <td><strong>${esc(a.Admin_ID)}</strong></td>
            <td>${esc(a.User_ID)}</td>
            <td>${esc(a.Admin_Name)}</td>
            <td>${esc(a.Email)}</td>
            <td><span class="table-status ${statusClass(a.Admin_Status)}">${esc(a.Admin_Status)}</span></td>
            <td>${esc(a.Created_At || "—")}</td>
            <td>${esc(a.Last_Login || "—")}</td>
          </tr>
        `).join("") : `<tr><td colspan="7">No records in Admins sheet.</td></tr>`;
      }
    }

    if (hasChanged("admin_foods", listings)) {
      const body = document.getElementById("adminFoodsTbody");
      if (body) {
        body.innerHTML = listings.length ? listings.map((f) => `
          <tr>
            <td><strong>${esc(f.Food_Name)}</strong><small>${esc(f.Pickup_Address)}</small></td>
            <td>${esc(f.Food_Category || "—")}</td>
            <td>${esc(f.Provider_ID)}</td>
            <td>${esc(f.Quantity_KG)} kg</td>
            <td>${esc(f.Pickup_Deadline)}</td>
            <td><span class="table-status ${statusClass(f.Listing_Status)}">${esc(f.Listing_Status)}</span></td>
            <td><a class="text-link" href="/food/${encodeURIComponent(f.Food_ID)}">Open →</a></td>
          </tr>
        `).join("") : `<tr><td colspan="7">No food listings yet.</td></tr>`;
      }
    }

    if (hasChanged("admin_requests", requests)) {
      const body = document.getElementById("adminRequestsTbody");
      if (body) {
        body.innerHTML = requests.length ? requests.map((r) => `
          <tr>
            <td><strong>${esc(r.Request_ID)}</strong></td>
            <td>${esc(r.Food_ID)}</td>
            <td>${esc(r.Requester_ID)}<small>${esc(r.Requester_Role)}</small></td>
            <td>${esc(r.Requested_Quantity_KG)} kg</td>
            <td><span class="table-status ${statusClass(r.Request_Status)}">${esc(r.Request_Status)}</span></td>
            <td>${esc(r.Created_At)}</td>
          </tr>
        `).join("") : `<tr><td colspan="6">No pickup requests yet.</td></tr>`;
      }
    }

    if (hasChanged("admin_collections", collections)) {
      const body = document.getElementById("adminCollectionsTbody");
      if (body) {
        body.innerHTML = collections.length ? collections.map((c) => `
          <tr>
            <td><strong>${esc(c.Collection_ID)}</strong></td>
            <td>${esc(c.Food_ID)}</td>
            <td>${esc(c.Collector_ID)}<small>${esc(c.Collector_Role)}</small></td>
            <td>${esc(c.Collected_Quantity_KG)} kg</td>
            <td>${esc(c.People_Benefited || "—")}</td>
            <td>${esc(c.Distribution_Location || "—")}</td>
            <td><span class="table-status status-collected">${esc(c.Collection_Status)}</span></td>
          </tr>
        `).join("") : `<tr><td colspan="7">No collections recorded yet.</td></tr>`;
      }
    }

    if (hasChanged("admin_logs", logs)) {
      const body = document.getElementById("adminLogsTbody");
      if (body) {
        body.innerHTML = logs.length ? logs.map((log) => `
          <tr>
            <td>${esc(log.Timestamp)}</td>
            <td>${esc(log.User_ID)}</td>
            <td><strong>${esc(log.Action)}</strong></td>
            <td>${esc(log.Description)}</td>
            <td>${esc(log.Related_Record_ID || "—")}</td>
          </tr>
        `).join("") : `<tr><td colspan="5">Activity logs appear here when available.</td></tr>`;
      }
    }
  };

  async function syncNow(isManual = false) {
    if (inFlight || (document.hidden && !isManual)) return;

    inFlight = true;
    if (activeController) activeController.abort();
    activeController = new AbortController();

    if (isManual) {
      if (manualRefreshBtn) manualRefreshBtn.disabled = true;
      renderSkeletonOverlay(true);
    }
    setSyncState("syncing", "Syncing...");

    try {
      const res = await fetch(syncUrl, {
        method: "GET",
        headers: { "Accept": "application/json" },
        signal: activeController.signal
      });

      const payload = await res.json();
      if (res.status === 401 || payload.auth_error) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok || !payload.ok) {
        throw new Error(payload.message || "Synchronization failed.");
      }

      if (payload.role === "Admin") {
        updateAdminDom(payload);
      } else if (payload.role === "Provider") {
        updateProviderDom(payload);
      } else {
        updateReceiverDom(payload);
      }

      showSyncError("");
      setSyncState("ok", "Live sync (15s)");
      if (syncLastUpdated) {
        syncLastUpdated.textContent = payload.synced_at || new Date().toLocaleTimeString([], { hour12: false });
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      setSyncState("error", "Sync retrying...");
      showSyncError(`Background sync issue: ${err.message}`);
    } finally {
      inFlight = false;
      if (isManual) {
        renderSkeletonOverlay(false);
        if (manualRefreshBtn) manualRefreshBtn.disabled = false;
      }
    }
  }

  function startPolling() {
    if (timerId) window.clearInterval(timerId);
    timerId = window.setInterval(() => {
      if (!document.hidden) syncNow(false);
    }, SYNC_INTERVAL_MS);
  }

  function stopPolling() {
    if (timerId) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopPolling();
      setSyncState("paused", "Paused (tab hidden)");
    } else {
      setSyncState("ok", "Resuming sync...");
      startPolling();
      syncNow(false);
    }
  });

  if (manualRefreshBtn) {
    manualRefreshBtn.addEventListener("click", () => syncNow(true));
  }

  if (syncLastUpdated) {
    syncLastUpdated.textContent = new Date().toLocaleTimeString([], { hour12: false });
  }
  if (!document.hidden) {
    startPolling();
  } else {
    setSyncState("paused", "Paused (tab hidden)");
  }
});
