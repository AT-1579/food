/**
 * FoodRescue Auth, Header Session State & API URL Modal
 */
document.addEventListener("DOMContentLoaded", () => {
  const API = window.FoodRescueAPI;
  const U = window.FRUtils;

  const updateConnectionUI = () => {
    const url = API.getBaseUrl();
    const dot = document.getElementById("apiStatusDot");
    const txt = document.getElementById("apiStatusText");
    const banner = document.getElementById("setupBanner");
    if (dot) dot.classList.toggle("connected", Boolean(url));
    if (txt) txt.textContent = url ? "Sheets API connected" : "API not connected";
    if (banner) banner.classList.toggle("hidden", Boolean(url));
  };

  const updateNavAuth = () => {
    const hasSession = Boolean(API.getToken() && API.getStoredUser());
    const loginLink = document.getElementById("navLoginLink");
    const regLink = document.getElementById("navRegisterLink");
    const dashLink = document.getElementById("navDashboardLink");
    if (loginLink) loginLink.classList.toggle("hidden", hasSession);
    if (regLink) regLink.classList.toggle("hidden", hasSession);
    if (dashLink) dashLink.classList.toggle("hidden", !hasSession);
  };

  updateConnectionUI();
  updateNavAuth();

  // API Modal wiring
  const apiModal = document.getElementById("apiModal");
  const openModalBtn = document.getElementById("openApiModalBtn");
  const bannerConfigBtn = document.getElementById("bannerConfigBtn");
  const closeModalBtn = document.getElementById("closeApiModalBtn");
  const apiUrlInput = document.getElementById("apiUrlInput");
  const apiConfigForm = document.getElementById("apiConfigForm");
  const clearApiBtn = document.getElementById("clearApiUrlBtn");

  const openApiModal = () => {
    if (!apiModal) return;
    if (apiUrlInput) apiUrlInput.value = API.getBaseUrl();
    U.showAlert("apiTestResult", "");
    apiModal.classList.add("open");
  };

  if (openModalBtn) openModalBtn.addEventListener("click", openApiModal);
  if (bannerConfigBtn) bannerConfigBtn.addEventListener("click", openApiModal);
  if (closeModalBtn) closeModalBtn.addEventListener("click", () => apiModal.classList.remove("open"));
  if (apiModal) {
    apiModal.addEventListener("click", (e) => {
      if (e.target === apiModal) apiModal.classList.remove("open");
    });
  }

  if (clearApiBtn) {
    clearApiBtn.addEventListener("click", () => {
      API.setBaseUrl("");
      if (apiUrlInput) apiUrlInput.value = "";
      updateConnectionUI();
      U.showAlert("apiTestResult", "Saved API URL cleared.", "info");
    });
  }

  if (apiConfigForm) {
    apiConfigForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = apiUrlInput.value.trim();
      API.setBaseUrl(val);
      U.showAlert("apiTestResult", "Testing connection...", "info");
      try {
        const res = await API.get("ping");
        if (res.ok) {
          updateConnectionUI();
          U.showAlert("apiTestResult", "Connected to FoodRescue Google Apps Script API!", "success");
          window.setTimeout(() => window.location.reload(), 700);
        } else {
          U.showAlert("apiTestResult", res.error || "Connection test failed.", "danger");
        }
      } catch (err) {
        U.showAlert("apiTestResult", err.message, "danger");
      }
    });
  }

  // Register role toggle
  const roleSelect = document.getElementById("roleSelect");
  const orgField = document.getElementById("orgField");
  if (roleSelect && orgField) {
    const syncOrg = () => {
      orgField.style.display = roleSelect.value === "volunteer" ? "none" : "grid";
    };
    roleSelect.addEventListener("change", syncOrg);
    syncOrg();
  }

  // Quick-fill demo credentials on login page
  document.querySelectorAll(".demo-fill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const emailEl = document.getElementById("loginEmail");
      const passEl = document.getElementById("loginPassword");
      if (emailEl) emailEl.value = btn.dataset.email || "";
      if (passEl) passEl.value = "FoodRescue123!";
    });
  });

  // Login form submission
  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("loginSubmitBtn");
      btn.disabled = true;
      U.showAlert("loginAlert", "");
      try {
        const res = await API.post("login", {
          email: document.getElementById("loginEmail").value.trim(),
          password: document.getElementById("loginPassword").value
        });
        if (!res.ok) {
          U.showAlert("loginAlert", res.error || "Sign in failed.", "danger");
        } else {
          API.setSession(res.token, res.user);
          window.location.href = "dashboard.html";
        }
      } catch (err) {
        U.showAlert("loginAlert", err.message, "danger");
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Registration form submission
  const registerForm = document.getElementById("registerForm");
  if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("registerSubmitBtn");
      btn.disabled = true;
      U.showAlert("registerAlert", "");
      const fd = new FormData(registerForm);
      try {
        const res = await API.post("register", {
          name: fd.get("name"),
          email: fd.get("email"),
          phone: fd.get("phone"),
          role: fd.get("role"),
          organization: fd.get("organization"),
          password: fd.get("password")
        });
        if (!res.ok) {
          U.showAlert("registerAlert", res.error || "Registration failed.", "danger");
        } else {
          U.showAlert("registerAlert", res.message, "success");
          registerForm.reset();
        }
      } catch (err) {
        U.showAlert("registerAlert", err.message, "danger");
      } finally {
        btn.disabled = false;
      }
    });
  }
});
