/**
 * FoodRescue HTTP Client for Google Apps Script Web App API
 */
window.FoodRescueAPI = (function () {
  const cfg = window.FOODRESCUE_CONFIG;

  function getBaseUrl() {
    const override = localStorage.getItem(cfg.STORAGE_API_KEY);
    return (override || cfg.APPS_SCRIPT_URL || "").trim();
  }

  function setBaseUrl(url) {
    const clean = String(url || "").trim();
    if (clean) {
      localStorage.setItem(cfg.STORAGE_API_KEY, clean);
    } else {
      localStorage.removeItem(cfg.STORAGE_API_KEY);
    }
  }

  function getToken() {
    return localStorage.getItem(cfg.STORAGE_TOKEN_KEY) || "";
  }

  function setSession(token, user) {
    if (token) localStorage.setItem(cfg.STORAGE_TOKEN_KEY, token);
    if (user) localStorage.setItem(cfg.STORAGE_USER_KEY, JSON.stringify(user));
  }

  function clearSession() {
    localStorage.removeItem(cfg.STORAGE_TOKEN_KEY);
    localStorage.removeItem(cfg.STORAGE_USER_KEY);
  }

  function getStoredUser() {
    try {
      const raw = localStorage.getItem(cfg.STORAGE_USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  async function requestGet(action, params = {}) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      return { ok: false, code: "NO_API_URL", error: "Google Apps Script Web App URL is not configured." };
    }
    const url = new URL(baseUrl);
    url.searchParams.set("action", action);
    Object.keys(params).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== "") {
        url.searchParams.set(k, params[k]);
      }
    });

    const res = await fetch(url.toString(), { method: "GET" });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error("Unexpected response from Apps Script API. Ensure deployment access is set to Anyone.");
    }
  }

  async function requestPost(action, payload = {}) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      return { ok: false, code: "NO_API_URL", error: "Google Apps Script Web App URL is not configured." };
    }

    const body = Object.assign({}, payload, {
      action,
      token: payload.token || getToken()
    });

    // Using text/plain avoids CORS OPTIONS preflight which Apps Script does not answer
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body)
    });

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error("Unexpected response from Apps Script API.");
    }

    if (data && data.code === "UNAUTHORIZED") {
      clearSession();
    }
    return data;
  }

  function compressImageFile(file, maxDim = 1024, quality = 0.78) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      const allowed = ["image/png", "image/jpeg", "image/webp"];
      if (!allowed.includes(file.type)) {
        return reject(new Error("Unsupported image type. Use PNG, JPG, or WEBP."));
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Failed to read image file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image data."));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          resolve({
            image_base64: dataUrl,
            image_mime: "image/jpeg",
            image_name: file.name.replace(/\.[^.]+$/, "") + ".jpg"
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  return {
    getBaseUrl,
    setBaseUrl,
    getToken,
    setSession,
    clearSession,
    getStoredUser,
    get: requestGet,
    post: requestPost,
    compressImageFile
  };
})();
