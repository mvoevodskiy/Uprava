/**
 * Owner Agents credentials UI — list + issue/revoke via Gateway (D-13…D-15).
 * One-time plaintext reveal; never persist token. Strings via UpravaI18n.t only.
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
    credentials: [],
    plaintextToken: null,
    inFlight: false,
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

  function setBanner(message, showRetry) {
    var el = $("error-banner");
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
        loadList();
      });
      el.appendChild(a);
    }
  }

  function setToast(message) {
    var el = $("status-toast");
    if (!el) return;
    el.textContent = message || "";
  }

  function clearReveal() {
    state.plaintextToken = null;
    var box = $("credential-reveal");
    var code = $("reveal-token");
    if (code) code.textContent = "";
    if (box) box.hidden = true;
  }

  function setMutating(disabled) {
    state.inFlight = disabled;
    var issue = $("btn-issue");
    var revoke = $("btn-revoke");
    if (issue) issue.disabled = disabled;
    if (revoke) revoke.disabled = disabled;
  }

  /** Domain ops via Gateway only (D-09); fresh UUID per call inside gatewayExecute. */
  async function callGw(toolKey, payload) {
    var map = UpravaToolMap;
    var toolId = map[toolKey] || toolKey;
    var res = await UpravaGateway.gatewayExecute(toolId, payload || {});
    var parsed = await UpravaGateway.parseGatewayResponse(res);
    if (parsed.status === "unauthorized") {
      showTokenGate(t("common.error401"));
      return { ok: false, unauthorized: true };
    }
    if (parsed.status === "ok") {
      setBanner(null);
      return { ok: true, result: parsed.result || {} };
    }
    UpravaGateway.showGatewayBanner($("error-banner"), parsed, {
      onReload: loadList,
      onChangeToken: function () {
        UpravaAuth.clearToken();
        showTokenGate(t("gateway.changeTokenHint"));
      },
      fallbackMessage: t("common.errorGeneric"),
    });
    return { ok: false, parsed: parsed };
  }

  function credentialStatusKey() {
    var creds = state.credentials || [];
    var active = creds.find(function (c) {
      return c.status === "active";
    });
    if (active) return "agents.credentials.statusActive";
    var revoked = creds.find(function (c) {
      return c.status === "revoked";
    });
    if (revoked && !active) return "agents.credentials.statusRevoked";
    return "agents.credentials.statusNone";
  }

  function activeCredential() {
    return (state.credentials || []).find(function (c) {
      return c.status === "active";
    });
  }

  function listBadgeKey(agentId) {
    /* Badge on list uses cached selection credentials only for selected row;
       for others show none until selected (status loaded on open). */
    if (state.selectedId && String(state.selectedId) === String(agentId)) {
      return credentialStatusKey();
    }
    return null;
  }

  function renderList() {
    var listEl = $("agent-list");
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
      var title = document.createElement("div");
      title.className = "row-title";
      title.textContent = item.name || t("common.emDash");
      var meta = document.createElement("div");
      meta.className = "row-meta";
      var idSpan = document.createElement("span");
      idSpan.className = "mono muted";
      idSpan.textContent = item.id || "";
      meta.appendChild(idSpan);
      var badgeKey = listBadgeKey(item.id);
      if (badgeKey) {
        var badge = document.createElement("span");
        badge.className = "badge";
        badge.textContent = t(badgeKey);
        meta.appendChild(badge);
      }
      btn.appendChild(title);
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
    $("field-id").textContent = d.id || "";
    $("field-name").textContent = d.name || t("common.emDash");

    var statusEl = $("cred-status");
    if (statusEl) statusEl.textContent = t(credentialStatusKey());

    var active = activeCredential();
    var revokeBtn = $("btn-revoke");
    if (revokeBtn) revokeBtn.hidden = !active;

    var reveal = $("credential-reveal");
    var code = $("reveal-token");
    if (state.plaintextToken) {
      if (code) code.textContent = state.plaintextToken;
      if (reveal) reveal.hidden = false;
    } else {
      if (code) code.textContent = "";
      if (reveal) reveal.hidden = true;
    }
  }

  async function loadList() {
    setBanner(null);
    try {
      var out = await callGw("AGENT_LIST", {});
      if (!out.ok) return;
      var items = (out.result && out.result.items) || [];
      state.list = Array.isArray(items) ? items : [];
      renderList();
    } catch (_) {
      setBanner(t("agents.errorLoad"), true);
    }
  }

  async function openDetail(id) {
    clearReveal();
    state.selectedId = id;
    setToast("");
    setBanner(null);
    renderList();
    var agent = state.list.find(function (a) {
      return String(a.id) === String(id);
    });
    state.detail = agent || { id: id, name: "" };
    state.credentials = [];
    renderDetail();
    try {
      var out = await callGw("AGENT_CREDENTIAL_LIST", { agent_id: id });
      if (!out.ok) return;
      var items = (out.result && out.result.items) || [];
      state.credentials = Array.isArray(items) ? items : [];
      renderList();
      renderDetail();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    }
  }

  async function doIssue() {
    if (!state.detail || state.inFlight) return;
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("AGENT_CREDENTIAL_ISSUE", {
        agent_id: state.detail.id,
      });
      if (!out.ok) return;
      var result = out.result || {};
      /* One-time plaintext — never sessionStorage/localStorage/URL (T-04-05). */
      state.plaintextToken = result.token ? String(result.token) : null;
      setToast(t("agents.toast.issued"));
      var listOut = await callGw("AGENT_CREDENTIAL_LIST", {
        agent_id: state.detail.id,
      });
      if (listOut.ok) {
        var items = (listOut.result && listOut.result.items) || [];
        state.credentials = Array.isArray(items) ? items : [];
      }
      renderList();
      renderDetail();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doRevoke() {
    if (!state.detail || state.inFlight) return;
    var active = activeCredential();
    if (!active) return;
    if (!window.confirm(t("agents.credentials.revokeConfirm"))) return;
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("AGENT_CREDENTIAL_REVOKE", {
        agent_id: state.detail.id,
        credential_id: active.credential_id,
      });
      if (!out.ok) return;
      clearReveal();
      setToast(t("agents.toast.revoked"));
      var listOut = await callGw("AGENT_CREDENTIAL_LIST", {
        agent_id: state.detail.id,
      });
      if (listOut.ok) {
        var items = (listOut.result && listOut.result.items) || [];
        state.credentials = Array.isArray(items) ? items : [];
      }
      renderList();
      renderDetail();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  function bootApp() {
    $("token-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("token-input");
      var val = (input && input.value) || "";
      if (!val.trim()) return;
      UpravaAuth.setToken(val.trim());
      input.value = "";
      showApp();
      loadList();
    });

    $("btn-issue").addEventListener("click", doIssue);
    $("btn-revoke").addEventListener("click", doRevoke);

    window.addEventListener("uprava:unauthorized", function () {
      clearReveal();
      showTokenGate(t("common.error401"));
    });

    window.addEventListener("pagehide", clearReveal);

    if (UpravaAuth.getToken()) {
      showApp();
      loadList();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(bootApp);
  });
})();
