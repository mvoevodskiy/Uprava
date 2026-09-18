/**
 * Owner Bearer token helpers — sessionStorage only (UI-SPEC / D-10).
 */
(function (global) {
  "use strict";

  var TOKEN_KEY = "uprava_owner_token";

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setToken(token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  }

  function clearToken() {
    sessionStorage.removeItem(TOKEN_KEY);
  }

  /**
   * fetch with Authorization: Bearer <token>.
   * On 401: clear token and dispatch uprava:unauthorized.
   */
  async function apiFetch(path, options) {
    var opts = options || {};
    var headers = Object.assign({}, opts.headers || {});
    var token = getToken();
    if (token) {
      headers["Authorization"] = "Bearer " + token;
    }
    if (opts.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    var res = await fetch(path, Object.assign({}, opts, { headers: headers }));
    if (res.status === 401) {
      clearToken();
      global.dispatchEvent(new CustomEvent("uprava:unauthorized"));
    }
    return res;
  }

  global.UpravaAuth = {
    TOKEN_KEY: TOKEN_KEY,
    getToken: getToken,
    setToken: setToken,
    clearToken: clearToken,
    apiFetch: apiFetch,
  };
})(window);
