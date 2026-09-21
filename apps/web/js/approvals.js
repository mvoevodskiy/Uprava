/**
 * Owner Approvals / Policies UI via Tool Gateway (D-09…D-12, D-35/D-36).
 * Strings via UpravaI18n.t only.
 */
(function () {
  "use strict";

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    list: [],
    selectedId: null,
    detail: null,
    inFlight: false,
    showAlwaysAllow: false,
    showRejectPanel: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function showTokenGate(message) {
    var gate = $("token-gate");
    var main = $("app-main");
    if (gate) gate.hidden = false;
    if (main) main.hidden = true;
    if (message) {
      var err = $("token-error");
      if (err) {
        err.textContent = message;
        err.hidden = false;
      }
    }
  }

  function showApp() {
    var gate = $("token-gate");
    var main = $("app-main");
    if (gate) gate.hidden = true;
    if (main) main.hidden = false;
    var err = $("token-error");
    if (err) {
      err.hidden = true;
      err.textContent = "";
    }
  }

  function setBanner(el, message, showRetry) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      el.className = "error-banner";
      return;
    }
    el.hidden = false;
    el.className = "error-banner";
    el.textContent = "";
    el.appendChild(document.createTextNode(message));
    if (showRetry) {
      el.appendChild(document.createTextNode(" "));
      var a = document.createElement("a");
      a.href = "#";
      a.textContent = t("common.reload");
      a.addEventListener("click", function (e) {
        e.preventDefault();
        loadPending();
      });
      el.appendChild(a);
    }
  }

  function setToast(message) {
    var el = $("status-toast");
    if (!el) return;
    el.textContent = message || "";
  }

  function formatAbsolute(iso) {
    try {
      return new Date(iso).toLocaleString("ru-RU");
    } catch (_) {
      return String(iso);
    }
  }

  function formatRelative(iso) {
    var ts = new Date(iso).getTime();
    if (isNaN(ts)) return "";
    var diffMs = ts - Date.now();
    var abs = Math.abs(diffMs);
    var mins = Math.round(abs / 60000);
    var hours = Math.round(abs / 3600000);
    var days = Math.round(abs / 86400000);
    var key;
    var n;
    if (mins < 60) {
      n = mins;
      key = diffMs >= 0 ? "approvals.time.inMinutes" : "approvals.time.minutesAgo";
    } else if (hours < 48) {
      n = hours;
      key = diffMs >= 0 ? "approvals.time.inHours" : "approvals.time.hoursAgo";
    } else {
      n = days;
      key = diffMs >= 0 ? "approvals.time.inDays" : "approvals.time.daysAgo";
    }
    return t(key, { n: n });
  }

  function isExpired(item) {
    if (!item) return false;
    if (item.status === "EXPIRED") return true;
    var ts = new Date(item.expires_at).getTime();
    return !isNaN(ts) && ts < Date.now() && item.status === "PENDING";
  }

  function expiresSoon(iso) {
    var ts = new Date(iso).getTime();
    if (isNaN(ts)) return false;
    var rem = ts - Date.now();
    return rem > 0 && rem < 3600000;
  }

  function prettyJson(obj) {
    try {
      return JSON.stringify(obj == null ? {} : obj, null, 2);
    } catch (_) {
      return String(obj);
    }
  }

  function resourceOneLiner(resource) {
    if (!resource || typeof resource !== "object") return t("common.emDash");
    var keys = Object.keys(resource);
    if (keys.length === 0) return "{}";
    var parts = keys.slice(0, 3).map(function (k) {
      return k + "=" + String(resource[k]);
    });
    return parts.join(", ") + (keys.length > 3 ? "…" : "");
  }

  function statusLabel(code) {
    var key = "enums.approval_status." + code;
    var label = t(key);
    return label === key ? code : label;
  }

  function setControlsDisabled(disabled) {
    [
      "btn-approve",
      "btn-reject",
      "btn-reject-confirm",
      "btn-always-allow",
      "btn-promote",
    ].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = disabled;
    });
    document.querySelectorAll("[data-revoke]").forEach(function (btn) {
      btn.disabled = disabled;
    });
  }

  /** Domain ops via Gateway only (D-09); fresh UUID per call inside gatewayExecute. */
  async function callGw(toolKey, payload, bannerEl, onReload) {
    var map = UpravaToolMap;
    var toolId = map[toolKey] || toolKey;
    var res = await UpravaGateway.gatewayExecute(toolId, payload || {});
    var parsed = await UpravaGateway.parseGatewayResponse(res);
    if (parsed.status === "unauthorized") {
      showTokenGate(t("common.error401"));
      return { ok: false, unauthorized: true };
    }
    if (parsed.status === "ok") {
      if (bannerEl) setBanner(bannerEl, null);
      return { ok: true, result: parsed.result || {}, parsed: parsed };
    }
    if (parsed.status === "conflict") {
      if (bannerEl) {
        setBanner(bannerEl, t("approvals.error409"), true);
      }
      return { ok: false, parsed: parsed };
    }
    if (bannerEl) {
      UpravaGateway.showGatewayBanner(bannerEl, parsed, {
        onReload: onReload,
        onChangeToken: function () {
          UpravaAuth.clearToken();
          showTokenGate(t("gateway.changeTokenHint"));
        },
        fallbackMessage: t("common.errorGeneric"),
      });
    }
    return { ok: false, parsed: parsed };
  }

  function renderList() {
    var listEl = $("pending-list");
    var emptyEl = $("empty-state");
    if (!listEl || !emptyEl) return;

    listEl.textContent = "";
    if (!state.list.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    listEl.hidden = false;

    state.list.forEach(function (item) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "pending-row" + (state.selectedId === item.id ? " is-selected" : "");
      btn.setAttribute("data-id", item.id);

      var title = document.createElement("div");
      title.textContent = item.action_type || t("approvals.unknownAction");
      if (isExpired(item)) {
        var badge = document.createElement("span");
        badge.className = "badge badge-expired";
        badge.textContent = t("approvals.expired");
        title.appendChild(badge);
      } else {
        var st = document.createElement("span");
        st.className = "badge";
        st.textContent = statusLabel(item.status || "PENDING");
        title.appendChild(st);
      }
      btn.appendChild(title);

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var resSpan = document.createElement("span");
      resSpan.textContent = resourceOneLiner(item.resource);
      meta.appendChild(resSpan);
      meta.appendChild(document.createTextNode(" · "));
      var expSpan = document.createElement("span");
      if (expiresSoon(item.expires_at)) {
        expSpan.className = "warning-text";
      }
      expSpan.textContent = t("approvals.expires", {
        relative: formatRelative(item.expires_at),
        absolute: formatAbsolute(item.expires_at),
      });
      meta.appendChild(expSpan);
      btn.appendChild(meta);

      btn.addEventListener("click", function () {
        openDetail(item.id);
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    });
  }

  function renderDetail() {
    var card = $("detail-card");
    if (!card) return;
    var d = state.detail;
    if (!d) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    $("field-action").textContent = d.action_type || "";
    $("field-resource").textContent = prettyJson(d.resource);
    $("field-constraints").textContent = prettyJson(d.constraints);

    var statusEl = $("field-status");
    statusEl.textContent = statusLabel(isExpired(d) ? "EXPIRED" : d.status || "");

    var expEl = $("field-expires");
    expEl.textContent = t("approvals.expires", {
      relative: formatRelative(d.expires_at),
      absolute: formatAbsolute(d.expires_at),
    });
    expEl.className =
      "muted" + (expiresSoon(d.expires_at) && !isExpired(d) ? " warning-text" : "");

    $("field-id").textContent = d.id || "";

    var expired = isExpired(d);
    var done =
      d.status === "APPROVED" ||
      d.status === "REJECTED" ||
      d.status === "EXPIRED" ||
      expired;

    $("btn-approve").disabled = state.inFlight || done;
    $("btn-reject").disabled = state.inFlight || done;

    var rejectPanel = $("reject-panel");
    rejectPanel.hidden = !state.showRejectPanel;

    var always = $("always-allow");
    always.hidden = !state.showAlwaysAllow;
    if (state.showAlwaysAllow) {
      $("always-helper").textContent = t("approvals.alwaysHelper");
      $("promote-action-type").value = d.action_type || "";
    } else {
      var toggle = $("btn-always-allow");
      if (toggle) toggle.checked = false;
      var pf = $("promote-fields");
      if (pf) pf.hidden = true;
    }
  }

  async function loadPending() {
    setBanner($("error-banner"), null);
    setToast("");
    try {
      var out = await callGw(
        "APPROVAL_LIST",
        { status: "PENDING" },
        $("error-banner"),
        loadPending
      );
      if (!out.ok) {
        if (!out.unauthorized) {
          /* Gateway banner already shown; keep page-specific load hint if generic */
          if (!out.parsed || out.parsed.status === "error") {
            setBanner($("error-banner"), t("approvals.errorLoad"), true);
          }
        }
        return;
      }
      var items = (out.result && out.result.items) || [];
      state.list = Array.isArray(items) ? items : [];
      renderList();
      if (state.selectedId) {
        var still = state.list.some(function (x) {
          return x.id === state.selectedId;
        });
        if (!still && !state.showAlwaysAllow) {
          state.selectedId = null;
          state.detail = null;
          renderDetail();
        }
      }
    } catch (_) {
      setBanner($("error-banner"), t("approvals.errorLoad"), true);
    }
  }

  async function openDetail(id, opts) {
    var options = opts || {};
    state.selectedId = id;
    state.showRejectPanel = false;
    if (!options.keepAlwaysAllow) state.showAlwaysAllow = false;
    setToast("");
    setBanner($("error-banner"), null);
    renderList();
    try {
      var out = await callGw(
        "APPROVAL_GET",
        { approval_id: id },
        $("error-banner"),
        loadPending
      );
      if (!out.ok) {
        if (
          out.parsed &&
          out.parsed.code === "not_found"
        ) {
          setBanner($("error-banner"), t("approvals.errorNotFound"), true);
        }
        return;
      }
      state.detail = out.result;
      renderDetail();
    } catch (_) {
      setBanner($("error-banner"), t("common.errorGeneric"), false);
    }
  }

  async function doApprove() {
    if (!state.detail || state.inFlight) return;
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var out = await callGw(
        "APPROVAL_APPROVE",
        {
          approval_id: state.detail.id,
          version: state.detail.version,
        },
        $("error-banner"),
        loadPending
      );
      if (!out.ok) return;
      state.detail = out.result;
      state.showAlwaysAllow = true;
      state.showRejectPanel = false;
      var toggleEl = $("btn-always-allow");
      if (toggleEl) toggleEl.checked = false;
      var pf = $("promote-fields");
      if (pf) pf.hidden = true;
      setToast(t("approvals.approved"));
      renderDetail();
      await loadPending();
    } catch (_) {
      setBanner($("error-banner"), t("common.errorGeneric"), false);
    } finally {
      state.inFlight = false;
      setControlsDisabled(false);
      renderDetail();
    }
  }

  async function doReject() {
    if (!state.detail || state.inFlight) return;
    var reasonEl = $("reject-reason");
    var reason = (reasonEl && reasonEl.value) || "";
    if (!reason.trim()) {
      setBanner($("error-banner"), t("approvals.rejectReasonRequired"), false);
      return;
    }
    if (!window.confirm(t("approvals.rejectConfirm"))) return;

    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var out = await callGw(
        "APPROVAL_REJECT",
        {
          approval_id: state.detail.id,
          version: state.detail.version,
          reason: reason.trim(),
        },
        $("error-banner"),
        loadPending
      );
      if (!out.ok) return;
      state.detail = out.result;
      state.showRejectPanel = false;
      state.showAlwaysAllow = false;
      setToast(t("approvals.rejected"));
      renderDetail();
      await loadPending();
    } catch (_) {
      setBanner($("error-banner"), t("common.errorGeneric"), false);
    } finally {
      state.inFlight = false;
      setControlsDisabled(false);
      renderDetail();
    }
  }

  function isWildcardOrEmptyScope(scope) {
    if (!scope || typeof scope !== "object") return true;
    var keys = Object.keys(scope);
    if (keys.length === 0) return true;
    for (var i = 0; i < keys.length; i++) {
      var v = scope[keys[i]];
      if (v === "*" || v === "" || v == null) return true;
      if (typeof v === "string" && v.trim() === "*") return true;
    }
    return false;
  }

  async function doPromote() {
    if (!state.detail || state.inFlight) return;
    var scopeRaw = ($("promote-scope") && $("promote-scope").value) || "";
    var scope;
    try {
      scope = JSON.parse(scopeRaw || "{}");
    } catch (_) {
      setBanner($("error-banner"), t("approvals.scopeInvalidJson"), false);
      return;
    }
    if (isWildcardOrEmptyScope(scope)) {
      setBanner($("error-banner"), t("approvals.scopeWildcard"), false);
      return;
    }
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var out = await callGw(
        "POLICY_ALWAYS_ALLOW",
        {
          action_type: state.detail.action_type,
          scope: scope,
        },
        $("error-banner"),
        loadPending
      );
      if (!out.ok) return;
      setToast(t("approvals.promoted"));
      state.showAlwaysAllow = false;
      renderDetail();
    } catch (_) {
      setBanner($("error-banner"), t("common.errorGeneric"), false);
    } finally {
      state.inFlight = false;
      setControlsDisabled(false);
    }
  }

  async function loadMatrix() {
    var listEl = $("matrix-list");
    var emptyEl = $("matrix-empty");
    var banner = $("matrix-error");
    if (!listEl) return;
    setBanner(banner, null);
    try {
      var out = await callGw("POLICY_LIST", {}, banner, loadMatrix);
      if (!out.ok) return;
      var rows = (out.result && out.result.items) || [];
      var scoped = rows.filter(function (r) {
        return r.enabled && r.autonomous === true;
      });
      listEl.textContent = "";
      if (!scoped.length) {
        if (emptyEl) emptyEl.hidden = false;
        return;
      }
      if (emptyEl) emptyEl.hidden = true;
      scoped.forEach(function (row) {
        var li = document.createElement("li");
        li.className = "matrix-row";
        var title = document.createElement("div");
        title.textContent = row.action_type;
        li.appendChild(title);
        var scope = document.createElement("pre");
        scope.className = "mono";
        scope.textContent = prettyJson(row.scope);
        li.appendChild(scope);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-destructive";
        btn.textContent = t("policies.revokeCta");
        btn.setAttribute("data-revoke", row.action_type);
        btn.addEventListener("click", function () {
          doRevoke(row.action_type);
        });
        li.appendChild(btn);
        listEl.appendChild(li);
      });
    } catch (_) {
      setBanner(banner, t("common.errorGeneric"), false);
    }
  }

  async function doRevoke(actionType) {
    if (state.inFlight) return;
    if (!window.confirm(t("policies.revokeConfirm"))) return;
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("matrix-error"), null);
    try {
      var out = await callGw(
        "POLICY_REVOKE",
        { action_type: actionType },
        $("matrix-error"),
        loadMatrix
      );
      if (!out.ok) return;
      setToast(t("policies.ruleRevoked"));
      var toast = $("status-toast");
      if (toast) toast.textContent = t("policies.ruleRevoked");
      await loadMatrix();
    } catch (_) {
      setBanner($("matrix-error"), t("common.errorGeneric"), false);
    } finally {
      state.inFlight = false;
      setControlsDisabled(false);
    }
  }

  function deepLinkId() {
    try {
      var params = new URLSearchParams(window.location.search);
      return params.get("id");
    } catch (_) {
      return null;
    }
  }

  async function startApprovals() {
    await loadPending();
    var id = deepLinkId();
    if (id) {
      await openDetail(id);
      if (!state.detail) {
        setBanner($("error-banner"), t("approvals.errorNotFound"), true);
      }
    }
  }

  function wireApprovalsPage() {
    $("token-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("token-input");
      var val = (input && input.value) || "";
      if (!val.trim()) return;
      UpravaAuth.setToken(val.trim());
      input.value = "";
      showApp();
      startApprovals();
    });

    $("btn-approve").addEventListener("click", doApprove);
    $("btn-reject").addEventListener("click", function () {
      state.showRejectPanel = true;
      renderDetail();
      $("reject-reason").focus();
    });
    $("btn-reject-confirm").addEventListener("click", doReject);
    $("btn-always-allow").checked = false;
    $("btn-always-allow").addEventListener("change", function () {
      var panel = $("promote-fields");
      if (panel) panel.hidden = !$("btn-always-allow").checked;
    });
    $("btn-promote").addEventListener("click", doPromote);

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      startApprovals();
    } else {
      showTokenGate(null);
    }
  }

  function wirePoliciesPage() {
    $("token-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("token-input");
      var val = (input && input.value) || "";
      if (!val.trim()) return;
      UpravaAuth.setToken(val.trim());
      input.value = "";
      showApp();
      loadMatrix();
    });

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      loadMatrix();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(function () {
      var page = document.body.getAttribute("data-page");
      if (page === "approvals") wireApprovalsPage();
      if (page === "policies") wirePoliciesPage();
    });
  });
})();
