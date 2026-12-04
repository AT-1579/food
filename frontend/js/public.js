/**
 * FoodRescue Public Feed & Food Detail Controller
 */
document.addEventListener("DOMContentLoaded", async () => {
  const API = window.FoodRescueAPI;
  const U = window.FRUtils;

  const publicGrid = document.getElementById("publicFoodGrid");
  const detailContainer = document.getElementById("detailContainer");

  let allListings = [];

  function renderPublicListings() {
    if (!publicGrid) return;
    const query = (document.getElementById("publicSearch")?.value || "").toLowerCase().trim();
    const cat = document.getElementById("publicCategory")?.value || "";

    const filtered = allListings.filter((item) => {
      const matchCat = !cat || item.category === cat;
      const text = `${item.food_name} ${item.description} ${item.provider_name} ${item.pickup_address_preview || ""}`.toLowerCase();
      const matchSearch = !query || text.includes(query);
      return matchCat && matchSearch;
    });

    if (!filtered.length) {
      publicGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>No active food listings found</h3>
          <p>${API.getBaseUrl() ? "Check back soon or adjust your search filter." : "Connect your Google Apps Script Web App URL above to load live listings."}</p>
        </div>`;
      return;
    }

    publicGrid.innerHTML = filtered.map((item) => `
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
          <p class="food-desc">${U.escapeHtml(item.description || "Fresh surplus food shared by a local provider.")}</p>
          <div class="food-meta">
            <span>Provider: ${U.escapeHtml(item.provider_name || "Registered Provider")}</span>
            <span>Pickup by: ${U.escapeHtml(U.formatDate(item.pickup_deadline))}</span>
            <span>Area: ${U.escapeHtml(item.pickup_address_preview || "Verified partners only")}</span>
          </div>
          <a class="btn btn-outline btn-block" href="food-detail.html?id=${encodeURIComponent(item.id)}">View details →</a>
        </div>
      </article>
    `).join("");
  }

  if (publicGrid) {
    document.getElementById("publicSearch")?.addEventListener("input", renderPublicListings);
    document.getElementById("publicCategory")?.addEventListener("change", renderPublicListings);

    if (!API.getBaseUrl()) {
      renderPublicListings();
    } else {
      try {
        const res = await API.get("getPublicOverview", { limit: 18 });
        if (res.ok) {
          document.getElementById("statActive").textContent = res.stats.active_listings;
          document.getElementById("statKg").textContent = `${Number(res.stats.collected_kg).toFixed(1)} kg`;
          document.getElementById("statMeals").textContent = res.stats.estimated_meals;
          document.getElementById("statPartners").textContent = res.stats.verified_partners;
          allListings = res.listings || [];
          renderPublicListings();
        } else {
          U.showAlert("publicAlert", res.error || "Unable to load listings.", "danger");
          renderPublicListings();
        }
      } catch (err) {
        U.showAlert("publicAlert", err.message, "danger");
        renderPublicListings();
      }
    }
  }

  // Food Detail Page
  if (detailContainer) {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    if (!id) {
      detailContainer.innerHTML = `<div class="empty-state"><h3>Listing ID missing</h3><a class="btn btn-primary" href="index.html">Back to home</a></div>`;
      return;
    }

    try {
      const res = await API.get("getListingDetail", { listing_id: id, token: API.getToken() });
      if (!res.ok) {
        detailContainer.innerHTML = `<div class="empty-state"><h3>Not found</h3><p>${U.escapeHtml(res.error)}</p><a class="btn btn-primary" href="index.html">Back to home</a></div>`;
        return;
      }

      const item = res.listing;
      const user = API.getStoredUser();
      const canRequest = user && (user.role === "ngo" || user.role === "volunteer") && user.verified && (item.status === "available" || item.status === "requested");

      detailContainer.innerHTML = `
        <div class="detail-layout">
          <div>
            ${item.image_url
              ? `<img class="detail-media" src="${U.escapeHtml(item.image_url)}" alt="${U.escapeHtml(item.food_name)}">`
              : `<div class="food-placeholder" style="height: 360px; border-radius: 20px;"><span>🥘</span><small>${U.escapeHtml(item.category || "SURPLUS FOOD")}</small></div>`}
          </div>
          <div class="card">
            <span class="status-pill status-${U.escapeHtml(item.status)}">${U.escapeHtml(item.status)}</span>
            <h1 style="margin: 12px 0 8px; font-size: 30px;">${U.escapeHtml(item.food_name)}</h1>
            <p style="color: var(--muted); margin: 0;">${U.escapeHtml(item.description || "Surplus food shared by a registered provider.")}</p>

            <div class="detail-facts">
              <div class="detail-fact"><small>Quantity</small><strong>${Number(item.quantity_kg).toFixed(1)} kg</strong></div>
              <div class="detail-fact"><small>Estimated servings</small><strong>${item.servings || "Not specified"}</strong></div>
              <div class="detail-fact"><small>Prepared at</small><strong>${U.escapeHtml(U.formatDate(item.prepared_at))}</strong></div>
              <div class="detail-fact"><small>Pickup deadline</small><strong>${U.escapeHtml(U.formatDate(item.pickup_deadline))}</strong></div>
              <div class="detail-fact"><small>Provider</small><strong>${U.escapeHtml(item.provider_name)}</strong></div>
              <div class="detail-fact"><small>Pickup location</small><strong>${U.escapeHtml(item.pickup_address)}</strong></div>
            </div>

            ${canRequest ? `
              <form id="detailRequestForm" class="form-stack">
                <label class="field">
                  Pickup note for provider
                  <input id="detailReqMsg" maxlength="250" placeholder="Estimated arrival time, transport details...">
                </label>
                <button type="submit" class="btn btn-primary">Request pickup →</button>
              </form>
            ` : (!user ? `<a class="btn btn-primary" href="login.html">Sign in to request pickup</a>` : `<p style="font-size:13px; color: var(--muted); margin: 0;">${!user.verified ? "Your NGO/volunteer account requires admin verification before requesting food." : "Open pickup requests are available only to verified NGOs and volunteers while active."}</p>`)}
          </div>
        </div>
      `;

      const reqForm = document.getElementById("detailRequestForm");
      if (reqForm) {
        reqForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const rq = await API.post("requestPickup", {
              listing_id: item.id,
              message: document.getElementById("detailReqMsg").value.trim()
            });
            if (!rq.ok) {
              U.showAlert("detailAlert", rq.error, "danger");
            } else {
              U.showAlert("detailAlert", rq.message, "success");
              reqForm.remove();
            }
          } catch (err) {
            U.showAlert("detailAlert", err.message, "danger");
          }
        });
      }
    } catch (err) {
      U.showAlert("detailAlert", err.message, "danger");
    }
  }
});
