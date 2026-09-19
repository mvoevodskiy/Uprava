/**
 * Owner UI i18n — load ru.json, apply data-i18n*, expose t(key).
 * D-19/D-20: all Owner-facing strings come from the dictionary.
 */
(function (global) {
  "use strict";

  var dict = null;
  var DEFAULT_URL = "i18n/ru.json";

  function t(key, vars) {
    if (!dict) return key;
    var parts = String(key).split(".");
    var cur = dict;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null || typeof cur !== "object") return key;
      cur = cur[parts[i]];
    }
    if (typeof cur !== "string") return key;
    if (!vars) return cur;
    return cur.replace(/\{(\w+)\}/g, function (_, name) {
      return vars[name] != null ? String(vars[name]) : "";
    });
  }

  function apply(root) {
    var scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (!key) return;
      var value = t(key);
      if (el.tagName === "TITLE") {
        document.title = value;
      } else {
        el.textContent = value;
      }
    });
    scope.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      if (!key) return;
      el.setAttribute("placeholder", t(key));
    });
    scope.querySelectorAll("[data-i18n-aria-label]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria-label");
      if (!key) return;
      el.setAttribute("aria-label", t(key));
    });
  }

  function boot(url) {
    return fetch(url || DEFAULT_URL)
      .then(function (res) {
        if (!res.ok) throw new Error("i18n load failed");
        return res.json();
      })
      .then(function (data) {
        dict = data;
        apply(document);
        return dict;
      });
  }

  global.UpravaI18n = {
    t: t,
    apply: apply,
    boot: boot,
  };
})(window);
