/* API client. BLUF: JSON wrapper with friendly errors and offline events. */
(function () {
  "use strict";

  let offline = false;

  function setOffline(state) {
    if (offline === state) return;
    offline = state;
    const badge = document.getElementById("net-badge");
    if (badge) badge.hidden = !state;
    window.dispatchEvent(new CustomEvent("vcl:offline", { detail: { offline: state } }));
  }

  async function request(path, options) {
    const opts = options || {};
    let res;
    try {
      res = await fetch(path, opts);
      setOffline(false);
    } catch (e) {
      setOffline(true);
      throw new ApiError("network", t("error.network"));
    }
    if (res.status === 204) return null;
    let body = null;
    const text = await res.text();
    if (text) {
      try { body = JSON.parse(text); } catch (e) { body = null; }
    }
    if (!res.ok) {
      const msg = body && body.error ? body.error : t("error.server") + " (" + res.status + ")";
      throw new ApiError("http", msg, res.status);
    }
    return body;
  }

  function ApiError(kind, message, status) {
    this.kind = kind;
    this.message = message;
    this.status = status || 0;
  }
  ApiError.prototype = Object.create(Error.prototype);

  const api = {
    get: function (path) { return request(path); },
    post: function (path, payload) {
      return request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload === undefined ? "{}" : JSON.stringify(payload),
      });
    },
    patch: function (path, payload) {
      return request(path, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    del: function (path) { return request(path, { method: "DELETE" }); },
    upload: function (path, formData) {
      return request(path, { method: "POST", body: formData });
    },
  };

  window.api = api;
  window.ApiError = ApiError;
})();
