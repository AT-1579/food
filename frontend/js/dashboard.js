/**
 * FoodRescue Role-Based Dashboard Controller
 */
document.addEventListener("DOMContentLoaded", async () => {
  const API = window.FoodRescueAPI;
  const U = window.FRUtils;

  if (!API.getToken() || !API.getStoredUser()) {
    window.location.href = "login.html";
    return;
  }

  let state = {
    data: null,
    activeTab: "overview",
    searchQuery: "",
    statusFilter: ""
  };

  const sidebar = document.getElementById("sidebar");
  document.getElementById("mobileMenuBtn")?.addEventListener("click", () => {
    sidebar.classList.toggle("open");
  });

  document.getElementById("logoutBtn")?.addEventListener("click", () => {
    API.clearSession();
    window.location.href = "login.html";
  });

  document.getElementById("refreshDashboardBtn")?.addEventListener("click", loadDashboard);

  // Modals
  const listingModal = document.getElementById("listingModal");
  const collectionModal = document.getElementById("collectionModal");
  document.getElementById("closeListingModalBtn")?.addEventListener("click", () => listingModal.classList.remove("open"));
  document.getElementById("closeCollectionModalBtn")?.addEventListener("click", () => collectionModal.classList.remove("open"));

  document.getElementById("primaryActionBtn")?.addEventListener("click", () => openListingModal(null));

  function getMenuForRole(role) {
    if (role === "provider") {
      return [
        { id: "overview", label: "Overview & Analytics" },
        { id: "listings", label: "My Food Listings" },
        { id: "requests", label: "Pickup Requests" },
        { id: "collections", label: "Collections" }
      ];
    }
    if (role === "ngo" || role === "volunteer") {
      return [
        { id: "overview", label: "Overview & Analytics" },
        { id: "browse", label: "Available Food" },
        { id: "requests", label: "My Requests" },
        { id: "collections", label: "My Collections" }
      ];
    }
    return [
      { id: "overview", label: "System Analytics" },
      { id: "users", label: "Users & Verification" },
      { id: "listings", label: "All Food Listings" },
      { id: "requests", label: "All Pickup Requests" },
      { id: "collections", label: "Collections" },
      { id: "logs", label: "Activity Logs" }
    ];
  }

  function renderSidebar() {
    const user = state.data.user;
    document.getElementById("sidebarUserName").textContent = user.name;
    document.getElementById("sidebarUserRole").textContent = `${user.role.toUpperCase()}${user.organization ? " · " + user.organization : ""}`;
    const badge = document.getElementById("sidebarVerifyBadge");
    badge.textContent = user.verified ? "✓ Verified" : "Pending Verification";
    badge.className = `status-pill ${user.verified ? "status-verified" : "status-pending"}`;

    const primaryBtn = document.getElementById("primaryActionBtn");
    primaryBtn.classList.toggle("hidden", user.role !== "provider");

    const nav = document.getElementById("sidebarNav");
    const items = getMenuForRole(user.role);
    nav.innerHTML = items.map((item) => `
      <button type="button" class="nav-item ${state.activeTab === item.id ? "active" : ""}" data-tab="${item.id}">
        ${U.escapeHtml(item.label)}
      </button>
    `).join("");

    nav.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab;
        sidebar.classList.remove("open");
        renderSidebar();
        renderActiveView();
      });
    });
  }

  function renderOverview() {
    const { user, analytics } = state.data;
    document.getElementById("viewTitle").textContent = user.role === "admin" ? "System Analytics" : "Waste Reduction Overview";
    document.getElementById("viewSubtitle").textContent = "Live metrics synchronized from Google Sheets.";

    const unverifiedBanner = (!user.verified && (user.role === "ngo" || user.role === "volunteer"))
      ? `<div class="alert alert-warning">Your ${U.escapeHtml(user.role)} account is awaiting admin verification. You can browse listings, but pickup requests are disabled until verified.</div>`
      : "";

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      ${unverifiedBanner}
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Published</div>
          <div class="kpi-value">${analytics.total_published_kg.toFixed(1)} kg</div>
          <div class="kpi-sub">${analytics.total_listings} food listings</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Rescued Food</div>
          <div class="kpi-value">${analytics.rescued_kg.toFixed(1)} kg</div>
          <div class="kpi-sub">${analytics.distributed_kg.toFixed(1)} kg distributed</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Estimated Meals Saved</div>
          <div class="kpi-value">${analytics.estimated_meals}</div>
          <div class="kpi-sub">~${analytics.co2_avoided_kg.toFixed(1)} kg CO₂ avoided</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Verified Partners</div>
          <div class="kpi-value">${analytics.verified_partners}</div>
          <div class="kpi-sub">Active NGOs &amp; volunteers</div>
        </div>
      </div>

      <div class="charts-grid">
        <div class="chart-card">
          <h3>Daily Rescued Food Trend (kg)</h3>
          <div class="chart-wrap"><canvas id="rescueTrendChart"></canvas></div>
        </div>
        <div class="chart-card">
          <h3>Listing Lifecycle Breakdown</h3>
          <div class="chart-wrap"><canvas id="statusBreakdownChart"></canvas></div>
        </div>
      </div>
    `;

    window.FoodRescueCharts.render(analytics);
  }

  function renderListingsView() {
    const { user, listings } = state.data;
    const isAdmin = user.role === "admin";
    document.getElementById("viewTitle").textContent = isAdmin ? "All Food Listings" : "My Food Listings";
    document.getElementById("viewSubtitle").textContent = isAdmin ? "Monitor all surplus food listings across providers." : "Create, update, or cancel your surplus food listings.";

    const filtered = (listings || []).filter((l) => {
      const q = state.searchQuery.toLowerCase();
      const matchQ = !q || `${l.food_name} ${l.provider_name} ${l.pickup_address}`.toLowerCase().includes(q);
      const matchS = !state.statusFilter || l.status === state.statusFilter;
      return matchQ && matchS;
    });

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="filter-bar">
        <input type="search" id="dashSearchInput" placeholder="Search food or location..." value="${U.escapeHtml(state.searchQuery)}">
        <select id="dashStatusSelect">
          <option value="">All statuses</option>
          <option value="available" ${state.statusFilter === "available" ? "selected" : ""}>Available</option>
          <option value="requested" ${state.statusFilter === "requested" ? "selected" : ""}>Requested</option>
          <option value="approved" ${state.statusFilter === "approved" ? "selected" : ""}>Approved</option>
          <option value="collected" ${state.statusFilter === "collected" ? "selected" : ""}>Collected</option>
          <option value="expired" ${state.statusFilter === "expired" ? "selected" : ""}>Expired</option>
          <option value="cancelled" ${state.statusFilter === "cancelled" ? "selected" : ""}>Cancelled</option>
        </select>
      </div>
      <div class="table-card">
        <div class="table-header">
          <h3>Listings (${filtered.length})</h3>
          ${!isAdmin ? `<button type="button" class="btn btn-primary btn-sm" id="inlineAddListingBtn">+ Add food listing</button>` : ""}
        </div>
        ${filtered.length ? `
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Food Item</th><th>Provider</th><th>Quantity</th><th>Deadline</th><th>Source</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${filtered.map((l) => `
                  <tr>
                    <td><strong>${U.escapeHtml(l.food_name)}</strong><small>${U.escapeHtml(l.category || "")} · ${U.escapeHtml(l.pickup_address)}</small></td>
                    <td>${U.escapeHtml(l.provider_name)}</td>
                    <td>${Number(l.quantity_kg).toFixed(1)} kg</td>
                    <td>${U.escapeHtml(U.formatDate(l.pickup_deadline))}</td>
                    <td>${U.escapeHtml(l.source || "web")}</td>
                    <td><span class="status-pill status-${U.escapeHtml(l.status)}">${U.escapeHtml(l.status)}</span></td>
                    <td>
                      <div class="inline-actions">
                        <a class="btn btn-outline btn-sm" href="food-detail.html?id=${encodeURIComponent(l.id)}">View</a>
                        ${(l.status !== "collected" && l.status !== "cancelled") ? `
                          ${!isAdmin ? `<button type="button" class="btn btn-outline btn-sm edit-listing-btn" data-id="${U.escapeHtml(l.id)}">Edit</button>` : ""}
                          <button type="button" class="btn btn-danger-outline btn-sm cancel-listing-btn" data-id="${U.escapeHtml(l.id)}">Cancel</button>
                        ` : ""}
                      </div>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state"><h3>No matching listings</h3><p>Publish surplus food or adjust filters.</p></div>`}
      </div>
    `;

    bindFilterInputs();
    document.getElementById("inlineAddListingBtn")?.addEventListener("click", () => openListingModal(null));

    container.querySelectorAll(".edit-listing-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = listings.find((x) => x.id === btn.dataset.id);
        if (item) openListingModal(item);
      });
    });

    container.querySelectorAll(".cancel-listing-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Cancel this food listing? Any open requests will be rejected.")) return;
        await runMutation("cancelListing", { listing_id: btn.dataset.id });
      });
    });
  }

  function renderBrowseView() {
    const { user, listings } = state.data;
    document.getElementById("viewTitle").textContent = "Available Surplus Food";
    document.getElementById("viewSubtitle").textContent = "Browse active listings and submit pickup requests.";

    const filtered = (listings || []).filter((l) => {
      const q = state.searchQuery.toLowerCase();
      return !q || `${l.food_name} ${l.description} ${l.provider_name} ${l.pickup_address}`.toLowerCase().includes(q);
    });

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="filter-bar">
        <input type="search" id="dashSearchInput" placeholder="Search food, provider, or area..." value="${U.escapeHtml(state.searchQuery)}">
      </div>
      ${filtered.length ? `
        <div class="food-grid">
          ${filtered.map((item) => `
            <article class="food-card">
              ${item.image_url
                ? `<img class="food-media" src="${U.escapeHtml(item.image_url)}" alt="${U.escapeHtml(item.food_name)}">`
                : `<div class="food-placeholder"><span>🥘</span><small>${U.escapeHtml(item.category || "SURPLUS FOOD")}</small></div>`}
              <div class="food-body">
                <div class="food-topline">
                  <span class="status-pill status-${U.escapeHtml(item.status)}">${U.escapeHtml(item.status)}</span>
                  <span class="qty-badge">${Number(item.quantity_kg).toFixed(1)} kg</span>
                </div>
                <h3>${U.escapeHtml(item.food_name)}</h3>
                <p class="food-desc">${U.escapeHtml(item.description || "Fresh surplus food available for collection.")}</p>
                <div class="food-meta">
                  <span>Provider: ${U.escapeHtml(item.provider_name)}</span>
                  <span>By: ${U.escapeHtml(U.formatDate(item.pickup_deadline))}</span>
                  <span>Address: ${U.escapeHtml(user.verified ? item.pickup_address : "Verified accounts only")}</span>
                </div>
                ${user.verified ? `
                  <form class="form-stack browse-req-form" data-id="${U.escapeHtml(item.id)}">
                    <input name="message" maxlength="250" placeholder="Pickup note (optional)" style="padding:8px 10px; border:1px solid #d5dfd7; border-radius:8px; font-size:13px;">
                    <button type="submit" class="btn btn-primary btn-sm btn-block">Request pickup</button>
                  </form>
                ` : `<button type="button" class="btn btn-outline btn-sm btn-block" disabled>Verification required</button>`}
              </div>
            </article>
          `).join("")}
        </div>
      ` : `<div class="empty-state"><h3>No active listings available</h3><p>Check back later for newly posted surplus food.</p></div>`}
    `;

    bindFilterInputs();
    container.querySelectorAll(".browse-req-form").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msg = form.querySelector("input[name='message']").value.trim();
        await runMutation("requestPickup", { listing_id: form.dataset.id, message: msg });
      });
    });
  }

  function renderRequestsView() {
    const { user, requests } = state.data;
    const canManage = user.role === "provider" || user.role === "admin";
    document.getElementById("viewTitle").textContent = canManage ? "Pickup Requests" : "My Pickup Requests";
    document.getElementById("viewSubtitle").textContent = canManage ? "Approve, reject, or complete incoming pickup requests." : "Track the status of your submitted requests.";

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="table-card">
        <div class="table-header"><h3>Requests (${(requests || []).length})</h3></div>
        ${(requests && requests.length) ? `
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Food</th><th>Requester</th><th>Note</th><th>Created</th><th>Status</th>${canManage ? "<th>Actions</th>" : "<th>Location</th>"}</tr>
              </thead>
              <tbody>
                ${requests.map((r) => `
                  <tr>
                    <td><strong>${U.escapeHtml(r.food_name)}</strong><small>${Number(r.quantity_kg || 0).toFixed(1)} kg</small></td>
                    <td>${U.escapeHtml(r.requester_name)}<small>${U.escapeHtml(r.requester_role)}</small></td>
                    <td>${U.escapeHtml(r.message || "—")}</td>
                    <td>${U.escapeHtml(U.formatDate(r.created_at))}</td>
                    <td><span class="status-pill status-${U.escapeHtml(r.status)}">${U.escapeHtml(r.status)}</span></td>
                    ${canManage ? `
                      <td>
                        <div class="inline-actions">
                          ${r.status === "pending" ? `
                            <button type="button" class="btn btn-primary btn-sm req-action-btn" data-id="${U.escapeHtml(r.id)}" data-op="approve">Approve</button>
                            <button type="button" class="btn btn-danger-outline btn-sm req-action-btn" data-id="${U.escapeHtml(r.id)}" data-op="reject">Reject</button>
                          ` : r.status === "approved" ? `
                            <button type="button" class="btn btn-primary btn-sm req-complete-btn" data-id="${U.escapeHtml(r.id)}" data-kg="${Number(r.quantity_kg || 1)}">Mark collected</button>
                          ` : "—"}
                        </div>
                      </td>
                    ` : `<td>${U.escapeHtml(r.pickup_address || "—")}</td>`}
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state"><h3>No pickup requests yet</h3></div>`}
      </div>
    `;

    container.querySelectorAll(".req-action-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await runMutation("updateRequestStatus", { request_id: btn.dataset.id, operation: btn.dataset.op });
      });
    });

    container.querySelectorAll(".req-complete-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        openCollectionModal("complete_request", btn.dataset.id, "collected", btn.dataset.kg, "");
      });
    });
  }

  function renderCollectionsView() {
    const { user, collections } = state.data;
    document.getElementById("viewTitle").textContent = "Food Collection Tracking";
    document.getElementById("viewSubtitle").textContent = "Track assigned pickups through transit, collection, and final distribution.";

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="table-card">
        <div class="table-header"><h3>Collections (${(collections || []).length})</h3></div>
        ${(collections && collections.length) ? `
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Food Item</th><th>Collector</th><th>Expected / Collected</th><th>Status</th><th>Notes</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${collections.map((c) => `
                  <tr>
                    <td><strong>${U.escapeHtml(c.food_name)}</strong><small>${U.escapeHtml(c.pickup_address || c.id)}</small></td>
                    <td>${U.escapeHtml(c.collector_name)}<small>${U.escapeHtml(c.collector_role)}</small></td>
                    <td>${Number(c.expected_kg || 0).toFixed(1)} kg / <strong>${Number(c.collected_kg || 0).toFixed(1)} kg</strong></td>
                    <td><span class="status-pill status-${U.escapeHtml(c.status)}">${U.escapeHtml(String(c.status).replace("_", " "))}</span></td>
                    <td>${U.escapeHtml(c.notes || "—")}</td>
                    <td>
                      ${c.status !== "distributed" ? `
                        <button type="button" class="btn btn-outline btn-sm col-update-btn"
                          data-id="${U.escapeHtml(c.id)}"
                          data-status="${U.escapeHtml(c.status)}"
                          data-kg="${Number(c.collected_kg || c.expected_kg || 1)}"
                          data-notes="${U.escapeHtml(c.notes || "")}">Update</button>
                      ` : "Completed"}
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state"><h3>No collections assigned yet</h3></div>`}
      </div>
    `;

    container.querySelectorAll(".col-update-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextDefault = btn.dataset.status === "assigned" ? "in_transit" : (btn.dataset.status === "in_transit" ? "collected" : "distributed");
        openCollectionModal("update_collection", btn.dataset.id, nextDefault, btn.dataset.kg, btn.dataset.notes);
      });
    });
  }

  function renderUsersView() {
    const { user, users } = state.data;
    document.getElementById("viewTitle").textContent = "Users & Verification";
    document.getElementById("viewSubtitle").textContent = "Verify NGOs and volunteers, and manage account access.";

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="table-card">
        <div class="table-header"><h3>Registered Users (${(users || []).length})</h3></div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr><th>Name &amp; Email</th><th>Role</th><th>Organisation</th><th>Verification</th><th>Account Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${(users || []).map((u) => `
                <tr>
                  <td><strong>${U.escapeHtml(u.name)}</strong><small>${U.escapeHtml(u.email)}</small></td>
                  <td>${U.escapeHtml(u.role)}</td>
                  <td>${U.escapeHtml(u.organization || "—")}</td>
                  <td><span class="status-pill ${u.verified ? "status-verified" : "status-pending"}">${u.verified ? "Verified" : "Pending"}</span></td>
                  <td><span class="status-pill status-${U.escapeHtml(u.status)}">${U.escapeHtml(u.status)}</span></td>
                  <td>
                    ${u.id !== user.id ? `
                      <div class="inline-actions">
                        ${!u.verified
                          ? `<button type="button" class="btn btn-primary btn-sm user-op-btn" data-id="${U.escapeHtml(u.id)}" data-op="verify">Verify</button>`
                          : `<button type="button" class="btn btn-outline btn-sm user-op-btn" data-id="${U.escapeHtml(u.id)}" data-op="revoke">Revoke</button>`}
                        ${u.status === "active"
                          ? `<button type="button" class="btn btn-danger-outline btn-sm user-op-btn" data-id="${U.escapeHtml(u.id)}" data-op="suspend">Suspend</button>`
                          : `<button type="button" class="btn btn-outline btn-sm user-op-btn" data-id="${U.escapeHtml(u.id)}" data-op="activate">Activate</button>`}
                      </div>
                    ` : "Current Admin"}
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    container.querySelectorAll(".user-op-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await runMutation("adminUpdateUser", { user_id: btn.dataset.id, operation: btn.dataset.op });
      });
    });
  }

  function renderLogsView() {
    const { logs } = state.data;
    document.getElementById("viewTitle").textContent = "Activity Logs";
    document.getElementById("viewSubtitle").textContent = "Recent system actions recorded in Google Sheets.";

    const container = document.getElementById("workspaceContent");
    container.innerHTML = `
      <div class="table-card">
        <div class="table-header"><h3>Recent Audit Trail (${(logs || []).length})</h3></div>
        ${(logs && logs.length) ? `
          <div class="table-scroll">
            <table>
              <thead>
                <tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr>
              </thead>
              <tbody>
                ${logs.map((log) => `
                  <tr>
                    <td>${U.escapeHtml(U.formatDate(log.created_at))}</td>
                    <td><strong>${U.escapeHtml(log.user_name)}</strong><small>${U.escapeHtml(log.user_role)}</small></td>
                    <td>${U.escapeHtml(log.action)}</td>
                    <td>${U.escapeHtml(log.entity_type)} <small>${U.escapeHtml(log.entity_id)}</small></td>
                    <td>${U.escapeHtml(log.details || "—")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state"><h3>No activity logs recorded yet</h3></div>`}
      </div>
    `;
  }

  function bindFilterInputs() {
    document.getElementById("dashSearchInput")?.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderActiveView();
    });
    document.getElementById("dashStatusSelect")?.addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      renderActiveView();
    });
  }

  function renderActiveView() {
    switch (state.activeTab) {
      case "overview": return renderOverview();
      case "listings": return renderListingsView();
      case "browse": return renderBrowseView();
      case "requests": return renderRequestsView();
      case "collections": return renderCollectionsView();
      case "users": return renderUsersView();
      case "logs": return renderLogsView();
      default: return renderOverview();
    }
  }

  function openListingModal(item) {
    const form = document.getElementById("listingForm");
    form.reset();
    U.showAlert("listingFormAlert", "");

    document.getElementById("listingModalTitle").textContent = item ? "Edit Food Listing" : "Publish Surplus Food";
    document.getElementById("saveListingBtn").textContent = item ? "Save changes" : "Publish listing";
    document.getElementById("listingIdField").value = item ? item.id : "";
    if (item) {
      document.getElementById("foodNameField").value = item.food_name || "";
      document.getElementById("categoryField").value = item.category || "Cooked Meals";
      document.getElementById("quantityField").value = item.quantity_kg || "";
      document.getElementById("servingsField").value = item.servings || "";
      document.getElementById("preparedAtField").value = item.prepared_at || "";
      document.getElementById("deadlineField").value = item.pickup_deadline || "";
      document.getElementById("addressField").value = item.pickup_address || "";
      document.getElementById("descriptionField").value = item.description || "";
    }
    listingModal.classList.add("open");
  }

  document.getElementById("listingForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("saveListingBtn");
    btn.disabled = true;
    U.showAlert("listingFormAlert", "");

    try {
      const listingId = document.getElementById("listingIdField").value.trim();
      const fileInput = document.getElementById("foodImageInput");
      let imgPayload = {};
      if (fileInput.files && fileInput.files[0]) {
        imgPayload = await API.compressImageFile(fileInput.files[0]);
      }

      const payload = Object.assign({
        listing_id: listingId,
        food_name: document.getElementById("foodNameField").value.trim(),
        category: document.getElementById("categoryField").value,
        quantity_kg: document.getElementById("quantityField").value,
        servings: document.getElementById("servingsField").value,
        prepared_at: document.getElementById("preparedAtField").value,
        pickup_deadline: document.getElementById("deadlineField").value,
        pickup_address: document.getElementById("addressField").value.trim(),
        description: document.getElementById("descriptionField").value.trim()
      }, imgPayload);

      const res = await API.post(listingId ? "updateListing" : "createListing", payload);
      if (!res.ok) {
        U.showAlert("listingFormAlert", res.error || "Unable to save listing.", "danger");
      } else {
        listingModal.classList.remove("open");
        U.showAlert("dashboardAlert", res.message, "success");
        await loadDashboard();
      }
    } catch (err) {
      U.showAlert("listingFormAlert", err.message, "danger");
    } finally {
      btn.disabled = false;
    }
  });

  function openCollectionModal(mode, targetId, defaultStatus, weightKg, notes) {
    U.showAlert("collectionFormAlert", "");
    document.getElementById("colModeField").value = mode;
    document.getElementById("colTargetIdField").value = targetId;
    document.getElementById("colStatusField").value = defaultStatus;
    document.getElementById("colWeightField").value = weightKg || 1;
    document.getElementById("colNotesField").value = notes || "";
    document.getElementById("colStatusWrapper").style.display = mode === "complete_request" ? "none" : "grid";
    document.getElementById("collectionModalTitle").textContent = mode === "complete_request" ? "Confirm Food Collection" : "Update Collection Progress";
    collectionModal.classList.add("open");
  }

  document.getElementById("collectionForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = document.getElementById("colModeField").value;
    const targetId = document.getElementById("colTargetIdField").value;
    const weight = document.getElementById("colWeightField").value;
    const notes = document.getElementById("colNotesField").value.trim();
    const status = document.getElementById("colStatusField").value;

    const btn = document.getElementById("saveCollectionBtn");
    btn.disabled = true;
    try {
      const res = mode === "complete_request"
        ? await API.post("updateRequestStatus", { request_id: targetId, operation: "complete", collected_kg: weight, notes })
        : await API.post("updateCollectionStatus", { collection_id: targetId, status, collected_kg: weight, notes });

      if (!res.ok) {
        U.showAlert("collectionFormAlert", res.error, "danger");
      } else {
        collectionModal.classList.remove("open");
        U.showAlert("dashboardAlert", res.message, "success");
        await loadDashboard();
      }
    } catch (err) {
      U.showAlert("collectionFormAlert", err.message, "danger");
    } finally {
      btn.disabled = false;
    }
  });

  async function runMutation(action, payload) {
    try {
      const res = await API.post(action, payload);
      if (!res.ok) {
        U.showAlert("dashboardAlert", res.error || "Operation failed.", "danger");
      } else {
        U.showAlert("dashboardAlert", res.message || "Updated successfully.", "success");
        await loadDashboard();
      }
    } catch (err) {
      U.showAlert("dashboardAlert", err.message, "danger");
    }
  }

  async function loadDashboard() {
    try {
      const res = await API.post("getDashboardData", {});
      if (!res.ok) {
        if (res.code === "UNAUTHORIZED") {
          window.location.href = "login.html";
          return;
        }
        U.showAlert("dashboardAlert", res.error || "Failed to load dashboard.", "danger");
        return;
      }
      state.data = res;
      API.setSession(API.getToken(), res.user);
      renderSidebar();
      renderActiveView();
    } catch (err) {
      U.showAlert("dashboardAlert", err.message, "danger");
    }
  }

  await loadDashboard();
});
