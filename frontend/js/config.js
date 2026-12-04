/**
 * FoodRescue Frontend Configuration
 *
 * Replace APPS_SCRIPT_URL with your deployed Google Apps Script Web App URL
 * (ending in /exec), or configure it from the UI "API" modal.
 */
window.FOODRESCUE_CONFIG = {
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbwo_ZSgQ8kvEdgGu3WtFZ-P8mA_tLeec0DqonlRmWHeEGZiDe9JCyCUSGvQwL-yJYWd/exec",
  STORAGE_API_KEY: "foodrescue_apps_script_url",
  STORAGE_TOKEN_KEY: "foodrescue_session_token",
  STORAGE_USER_KEY: "foodrescue_user"
};

window.FRUtils = {
  escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  formatDate(isoStr) {
    if (!isoStr) return "—";
    return String(isoStr).replace("T", " ");
  },

  showAlert(containerId, message, type = "info") {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!message) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML = `<div class="alert alert-${type}">${this.escapeHtml(message)}</div>`;
  }
};
