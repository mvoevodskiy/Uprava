/**
 * Owner Channels UI — status, allowlist bind/revoke, brief schedule (D-16/D-17/D-11).
 * Domain ops via gatewayExecute only; never render bot tokens. textContent / DOM APIs only.
 */
(function () {
  "use strict";

  var MAX_SLOTS = 4;

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    status: null,
    peers: [],
    brief: { timezone: "Europe/Moscow", slots: ["09:00", "18:00"] },
    bindUrls: {},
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
        loadAll();
      });
      el.appendChild(a);
    }
  }

  function setToast(message) {
    var el = $("status-toast");
    if (!el) return;
    el.textContent = message || "";
  }

  function setMutating(disabled) {
    state.inFlight = disabled;
    var reload = $("btn-reload");
    var save = $("btn-save-brief");
    var add = $("btn-add-slot");
    if (reload) reload.disabled = disabled;
    if (save) save.disabled = disabled;
    if (add) add.disabled = disabled;
    var revokes = document.querySelectorAll("[data-revoke-id]");
    for (var i = 0; i < revokes.length; i++) {
      revokes[i].disabled = disabled;
    }
    var binds = document.querySelectorAll("[data-bind-channel]");
    for (var j = 0; j < binds.length; j++) {
      binds[j].disabled = disabled;
    }
  }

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
      onReload: loadAll,
      onChangeToken: function () {
        UpravaAuth.clearToken();
        showTokenGate(t("gateway.changeTokenHint"));
      },
      fallbackMessage: t("common.errorGeneric"),
    });
    return { ok: false, parsed: parsed };
  }

  function peersForChannel(channel) {
    return (state.peers || []).filter(function (p) {
      return p.channel === channel && !p.revoked_at;
    });
  }

  function channelStatusKey(channel) {
    var st = state.status || {};
    var ch = st[channel] || {};
    var globalKill = !!st.disable_all_external_writes;
    if (ch.disabled || globalKill) {
      return "channels.status.disabled";
    }
    if (peersForChannel(channel).length > 0) {
      return "channels.status.bound";
    }
    return "channels.status.unbound";
  }

  function peerSummary(channel) {
    var peers = peersForChannel(channel);
    if (!peers.length) return t("common.emDash");
    return peers
      .map(function (p) {
        return String(p.peer_id || "");
      })
      .filter(Boolean)
      .join(", ");
  }

  function renderStatusCards() {
    var root = $("channel-status-cards");
    if (!root) return;
    root.textContent = "";
    ["telegram", "vk"].forEach(function (channel) {
      var card = document.createElement("article");
      card.className = "surface channel-status-card";

      var title = document.createElement("h3");
      title.className = "section-title";
      title.textContent = t("channels." + channel);
      card.appendChild(title);

      var badge = document.createElement("div");
      badge.className = "badge";
      var statusKey = channelStatusKey(channel);
      badge.textContent = t(statusKey);
      if (statusKey === "channels.status.disabled") {
        badge.className = "badge warning-text";
      }
      card.appendChild(badge);

      var peersField = document.createElement("div");
      peersField.className = "field";
      var peersLabel = document.createElement("span");
      peersLabel.className = "label";
      peersLabel.textContent = t("channels.allowlist.peerId");
      peersField.appendChild(peersLabel);
      var peersVal = document.createElement("div");
      peersVal.className = "mono muted";
      peersVal.textContent = peerSummary(channel);
      peersField.appendChild(peersVal);
      card.appendChild(peersField);

      var bindUrl = state.bindUrls[channel];
      if (bindUrl) {
        var linkWrap = document.createElement("p");
        linkWrap.className = "helper";
        var a = document.createElement("a");
        a.href = bindUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = bindUrl;
        linkWrap.appendChild(a);
        card.appendChild(linkWrap);
        var hint = document.createElement("p");
        hint.className = "helper muted";
        hint.textContent = t("channels.bindHint");
        card.appendChild(hint);
      }

      var btnRow = document.createElement("div");
      btnRow.className = "btn-row";
      var bindBtn = document.createElement("button");
      bindBtn.type = "button";
      bindBtn.className = "btn btn-primary";
      bindBtn.setAttribute("data-bind-channel", channel);
      bindBtn.textContent = t("channels.bind");
      bindBtn.disabled = state.inFlight;
      bindBtn.addEventListener("click", function () {
        doBind(channel);
      });
      btnRow.appendChild(bindBtn);
      card.appendChild(btnRow);

      root.appendChild(card);
    });
  }

  function renderAllowlist() {
    var listEl = $("allowlist");
    var emptyEl = $("allowlist-empty");
    if (!listEl || !emptyEl) return;
    listEl.textContent = "";
    var active = (state.peers || []).filter(function (p) {
      return !p.revoked_at;
    });
    if (!active.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    listEl.hidden = false;
    active.forEach(function (peer) {
      var li = document.createElement("li");
      li.className = "allowlist-row surface";

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var chLabel = document.createElement("span");
      chLabel.className = "muted";
      chLabel.textContent =
        peer.channel === "vk" ? t("channels.vk") : t("channels.telegram");
      meta.appendChild(chLabel);
      meta.appendChild(document.createTextNode(" · "));
      var idSpan = document.createElement("span");
      idSpan.className = "mono";
      idSpan.textContent = String(peer.peer_id || "");
      meta.appendChild(idSpan);
      li.appendChild(meta);

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-destructive";
      btn.setAttribute("data-revoke-id", String(peer.id));
      btn.textContent = t("channels.allowlist.revoke");
      btn.disabled = state.inFlight;
      btn.addEventListener("click", function () {
        doRevoke(peer);
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    });
  }

  function renderBriefSlots() {
    var root = $("brief-slots");
    var tz = $("brief-timezone");
    if (!root) return;
    if (tz) tz.value = state.brief.timezone || "Europe/Moscow";
    root.textContent = "";
    var slots = state.brief.slots || [];
    slots.forEach(function (slot, idx) {
      var row = document.createElement("div");
      row.className = "field brief-slot-row";
      var label = document.createElement("label");
      label.className = "label";
      label.setAttribute("for", "brief-slot-" + idx);
      label.textContent = t("channels.brief.slot");
      row.appendChild(label);
      var input = document.createElement("input");
      input.type = "time";
      input.id = "brief-slot-" + idx;
      input.value = String(slot || "09:00");
      input.required = true;
      row.appendChild(input);
      if (slots.length > 1) {
        var remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-secondary";
        remove.textContent = t("channels.brief.removeSlot");
        remove.addEventListener("click", function () {
          if (state.brief.slots.length <= 1) return;
          state.brief.slots.splice(idx, 1);
          renderBriefSlots();
        });
        row.appendChild(remove);
      }
      root.appendChild(row);
    });
    var add = $("btn-add-slot");
    if (add) add.disabled = state.inFlight || slots.length >= MAX_SLOTS;
  }

  function readBriefForm() {
    var tz = $("brief-timezone");
    var root = $("brief-slots");
    var slots = [];
    if (root) {
      var inputs = root.querySelectorAll('input[type="time"]');
      for (var i = 0; i < inputs.length; i++) {
        slots.push(inputs[i].value);
      }
    }
    return {
      timezone: tz ? tz.value.trim() : "",
      slots: slots,
    };
  }

  async function doBind(channel) {
    if (state.inFlight) return;
    setMutating(true);
    setBanner(null);
    setToast("");
    try {
      var out = await callGw("CHANNEL_ALLOWLIST_BIND_LINK", { channel: channel });
      if (!out.ok) return;
      var url = out.result && out.result.url;
      if (url) {
        state.bindUrls[channel] = String(url);
        renderStatusCards();
        window.open(String(url), "_blank", "noopener,noreferrer");
      }
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doRevoke(peer) {
    if (state.inFlight || !peer) return;
    if (!window.confirm(t("channels.allowlist.revokeConfirm"))) return;
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("CHANNEL_ALLOWLIST_REVOKE", { id: peer.id });
      if (!out.ok) return;
      setToast(t("channels.toast.revoked"));
      state.peers = (state.peers || []).filter(function (p) {
        return String(p.id) !== String(peer.id);
      });
      renderAllowlist();
      renderStatusCards();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function saveBrief(e) {
    if (e) e.preventDefault();
    if (state.inFlight) return;
    var payload = readBriefForm();
    if (!payload.timezone || !payload.slots.length) {
      setBanner(t("common.errorGeneric"), false);
      return;
    }
    if (payload.slots.length > MAX_SLOTS) {
      setBanner(t("common.errorGeneric"), false);
      return;
    }
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("SETTINGS_BRIEF_UPDATE", payload);
      if (!out.ok) return;
      state.brief = {
        timezone: out.result.timezone || payload.timezone,
        slots: Array.isArray(out.result.slots)
          ? out.result.slots.slice()
          : payload.slots.slice(),
      };
      renderBriefSlots();
      setToast(t("channels.toast.briefSaved"));
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function loadAll() {
    setBanner(null);
    setMutating(true);
    try {
      var statusOut = await callGw("CHANNEL_STATUS_GET", {});
      if (!statusOut.ok) {
        if (!statusOut.unauthorized) {
          setBanner(t("channels.errorLoad"), true);
        }
        return;
      }
      state.status = statusOut.result || {};

      var listOut = await callGw("CHANNEL_ALLOWLIST_LIST", {});
      if (!listOut.ok) {
        if (!listOut.unauthorized) {
          setBanner(t("channels.errorLoad"), true);
        }
        return;
      }
      var items = (listOut.result && listOut.result.items) || [];
      state.peers = Array.isArray(items) ? items : [];

      var briefOut = await callGw("SETTINGS_BRIEF_GET", {});
      if (!briefOut.ok) {
        if (!briefOut.unauthorized) {
          setBanner(t("channels.errorLoad"), true);
        }
        return;
      }
      state.brief = {
        timezone: briefOut.result.timezone || "Europe/Moscow",
        slots: Array.isArray(briefOut.result.slots)
          ? briefOut.result.slots.slice()
          : ["09:00", "18:00"],
      };

      renderStatusCards();
      renderAllowlist();
      renderBriefSlots();
    } catch (_) {
      setBanner(t("channels.errorLoad"), true);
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
      loadAll();
    });

    $("btn-reload").addEventListener("click", function () {
      if (state.inFlight) return;
      loadAll();
    });

    $("btn-add-slot").addEventListener("click", function () {
      if (state.inFlight) return;
      if ((state.brief.slots || []).length >= MAX_SLOTS) return;
      state.brief.slots.push("12:00");
      renderBriefSlots();
    });

    $("brief-form").addEventListener("submit", saveBrief);

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      loadAll();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(bootApp);
  });
})();
