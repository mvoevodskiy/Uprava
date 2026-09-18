/**
 * Owner Approvals UI — interaction contract from 02-UI-SPEC.md
 */
(function () {
  "use strict";

  var COPY = {
    errorLoad:
      "Could not load approvals. Check your token and network, then reload.",
    error401: "Token rejected. Enter a valid Owner API token.",
    error409: "This approval was already decided. Reload the list.",
    errorGeneric: "Action failed. Try again or check audit logs.",
    rejectConfirm:
      "Reject request: Confirm rejection? The linked task will fail.",
    revokeConfirm:
      "Revoke permanent rule: This disables the scoped always-allow. Continue?",
    alwaysHelper:
      "Applies only to this action type within the stated scope. Global allow is not available.",
    approved: "Approved",
    rejected: "Rejected",
    ruleRevoked: "Rule revoked",
    promoted: "Always-allow rule saved",
  };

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
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    el.textContent = "";
    el.appendChild(document.createTextNode(message));
    if (showRetry) {
      el.appendChild(document.createTextNode(" "));
      var a = document.createElement("a");
      a.href = "#";
      a.textContent = "Reload list";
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
      return new Date(iso).toLocaleString();
    } catch (_) {
      return String(iso);
    }
  }

  function formatRelative(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return "";
    var diffMs = t - Date.now();
    var abs = Math.abs(diffMs);
    var mins = Math.round(abs / 60000);
    var hours = Math.round(abs / 3600000);
    var days = Math.round(abs / 86400000);
    var unit;
    var n;
    if (mins < 60) {
      n = mins;
      unit = n === 1 ? "minute" : "minutes";
    } else if (hours < 48) {
      n = hours;
      unit = n === 1 ? "hour" : "hours";
    } else {
      n = days;
      unit = n === 1 ? "day" : "days";
    }
    if (diffMs >= 0) return "in " + n + " " + unit;
    return n + " " + unit + " ago";
  }

  function isExpired(item) {
    if (!item) return false;
    if (item.status === "EXPIRED") return true;
    var t = new Date(item.expires_at).getTime();
    return !isNaN(t) && t < Date.now() && item.status === "PENDING";
  }

  function expiresSoon(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return false;
    var rem = t - Date.now();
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
    if (!resource || typeof resource !== "object") return "—";
    var keys = Object.keys(resource);
    if (keys.length === 0) return "{}";
    var parts = keys.slice(0, 3).map(function (k) {
      return k + "=" + String(resource[k]);
    });
    return parts.join(", ") + (keys.length > 3 ? "…" : "");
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

  async function parseError(res) {
    if (res.status === 409) return COPY.error409;
    if (res.status === 401) return COPY.error401;
    try {
      var body = await res.json();
      if (body && body.detail) {
        if (typeof body.detail === "string") return body.detail;
      }
    } catch (_) {
      /* ignore */
    }
    return COPY.errorGeneric;
  }

  function renderList() {
    var listEl = $("pending-list");
    var emptyEl = $("empty-state");
    if (!listEl || !emptyEl) return;

    listEl.innerHTML = "";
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
      title.textContent = item.action_type || "(unknown)";
      if (isExpired(item)) {
        var badge = document.createElement("span");
        badge.className = "badge badge-expired";
        badge.textContent = "Expired";
        title.appendChild(badge);
      } else {
        var st = document.createElement("span");
        st.className = "badge";
        st.textContent = item.status || "PENDING";
        title.appendChild(st);
      }
      btn.appendChild(title);

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var expClass = expiresSoon(item.expires_at) ? " warning-text" : "";
      meta.innerHTML =
        '<span>' +
        escapeHtml(resourceOneLiner(item.resource)) +
        '</span> · <span class="' +
        expClass.trim() +
        '">Expires ' +
        escapeHtml(formatRelative(item.expires_at)) +
        " (" +
        escapeHtml(formatAbsolute(item.expires_at)) +
        ")</span>";
      btn.appendChild(meta);

      btn.addEventListener("click", function () {
        openDetail(item.id);
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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
    statusEl.textContent = isExpired(d) ? "EXPIRED" : d.status || "";

    var expEl = $("field-expires");
    expEl.textContent =
      "Expires " +
      formatRelative(d.expires_at) +
      " (" +
      formatAbsolute(d.expires_at) +
      ")";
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
      $("always-helper").textContent = COPY.alwaysHelper;
      $("promote-action-type").value = d.action_type || "";
    } else {
      var t = $("btn-always-allow");
      if (t) t.checked = false;
      var pf = $("promote-fields");
      if (pf) pf.hidden = true;
    }
  }

  async function loadPending() {
    setBanner($("error-banner"), null);
    setToast("");
    try {
      var res = await UpravaAuth.apiFetch("/approvals?status=PENDING");
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (!res.ok) {
        setBanner($("error-banner"), COPY.errorLoad, true);
        return;
      }
      state.list = await res.json();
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
      setBanner($("error-banner"), COPY.errorLoad, true);
    }
  }

  async function openDetail(id) {
    state.selectedId = id;
    state.showRejectPanel = false;
    state.showAlwaysAllow = false;
    setToast("");
    setBanner($("error-banner"), null);
    renderList();
    try {
      var res = await UpravaAuth.apiFetch("/approvals/" + encodeURIComponent(id));
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (!res.ok) {
        setBanner($("error-banner"), COPY.errorGeneric, false);
        return;
      }
      state.detail = await res.json();
      renderDetail();
    } catch (_) {
      setBanner($("error-banner"), COPY.errorGeneric, false);
    }
  }

  async function doApprove() {
    if (!state.detail || state.inFlight) return;
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/approvals/" + encodeURIComponent(state.detail.id) + "/approve",
        {
          method: "POST",
          body: JSON.stringify({ version: state.detail.version }),
        }
      );
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (res.status === 409) {
        setBanner($("error-banner"), COPY.error409, true);
        return;
      }
      if (!res.ok) {
        setBanner($("error-banner"), await parseError(res), false);
        return;
      }
      state.detail = await res.json();
      state.showAlwaysAllow = true;
      state.showRejectPanel = false;
      var toggle = $("btn-always-allow");
      if (toggle) toggle.checked = false;
      var pf = $("promote-fields");
      if (pf) pf.hidden = true;
      setToast(COPY.approved);
      renderDetail();
      await loadPending();
    } catch (_) {
      setBanner($("error-banner"), COPY.errorGeneric, false);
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
      setBanner($("error-banner"), "Rejection reason is required.", false);
      return;
    }
    if (!window.confirm(COPY.rejectConfirm)) return;

    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/approvals/" + encodeURIComponent(state.detail.id) + "/reject",
        {
          method: "POST",
          body: JSON.stringify({
            version: state.detail.version,
            reason: reason.trim(),
          }),
        }
      );
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (res.status === 409) {
        setBanner($("error-banner"), COPY.error409, true);
        return;
      }
      if (!res.ok) {
        setBanner($("error-banner"), await parseError(res), false);
        return;
      }
      state.detail = await res.json();
      state.showRejectPanel = false;
      state.showAlwaysAllow = false;
      setToast(COPY.rejected);
      renderDetail();
      await loadPending();
    } catch (_) {
      setBanner($("error-banner"), COPY.errorGeneric, false);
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
      setBanner($("error-banner"), "Scope must be valid JSON.", false);
      return;
    }
    if (isWildcardOrEmptyScope(scope)) {
      setBanner(
        $("error-banner"),
        "Scope cannot be empty or contain wildcards. Global allow is not available.",
        false
      );
      return;
    }
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("error-banner"), null);
    try {
      var res = await UpravaAuth.apiFetch("/policies/matrix/promote", {
        method: "POST",
        body: JSON.stringify({
          action_type: state.detail.action_type,
          scope: scope,
        }),
      });
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (!res.ok) {
        setBanner($("error-banner"), await parseError(res), false);
        return;
      }
      setToast(COPY.promoted);
      state.showAlwaysAllow = false;
      renderDetail();
    } catch (_) {
      setBanner($("error-banner"), COPY.errorGeneric, false);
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
      var res = await UpravaAuth.apiFetch("/policies/matrix");
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (!res.ok) {
        setBanner(banner, COPY.errorGeneric, false);
        return;
      }
      var rows = await res.json();
      var scoped = rows.filter(function (r) {
        return r.enabled && r.autonomous === true;
      });
      listEl.innerHTML = "";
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
        btn.textContent = "Revoke permanent rule";
        btn.setAttribute("data-revoke", row.action_type);
        btn.addEventListener("click", function () {
          doRevoke(row.action_type);
        });
        li.appendChild(btn);
        listEl.appendChild(li);
      });
    } catch (_) {
      setBanner(banner, COPY.errorGeneric, false);
    }
  }

  async function doRevoke(actionType) {
    if (state.inFlight) return;
    if (!window.confirm(COPY.revokeConfirm)) return;
    state.inFlight = true;
    setControlsDisabled(true);
    setBanner($("matrix-error"), null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/policies/matrix/" + encodeURIComponent(actionType) + "/revoke",
        { method: "POST" }
      );
      if (res.status === 401) {
        showTokenGate(COPY.error401);
        return;
      }
      if (!res.ok) {
        setBanner($("matrix-error"), await parseError(res), false);
        return;
      }
      setToast(COPY.ruleRevoked);
      var toast = $("status-toast");
      if (toast) toast.textContent = COPY.ruleRevoked;
      await loadMatrix();
    } catch (_) {
      setBanner($("matrix-error"), COPY.errorGeneric, false);
    } finally {
      state.inFlight = false;
      setControlsDisabled(false);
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
      loadPending();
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
      showTokenGate(COPY.error401);
    });

    if (UpravaAuth.getToken()) {
      showApp();
      loadPending();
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
      showTokenGate(COPY.error401);
    });

    if (UpravaAuth.getToken()) {
      showApp();
      loadMatrix();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    var page = document.body.getAttribute("data-page");
    if (page === "approvals") wireApprovalsPage();
    if (page === "policies") wirePoliciesPage();
  });
})();
