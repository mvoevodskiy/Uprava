/**
 * Owner CEO Chat UI — history + composer via Gateway Runtime only (D-14/D-15).
 * Never call LiteLLM / model HTTP from the browser. Messages via textContent.
 */
(function () {
  "use strict";

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    messages: [],
    taskId: null,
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
      a.textContent = t("ceoChat.reload");
      a.addEventListener("click", function (e) {
        e.preventDefault();
        loadHistory();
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
    var send = $("btn-send");
    var input = $("composer-input");
    if (reload) reload.disabled = disabled;
    if (send) {
      send.disabled = disabled;
      send.textContent = disabled ? t("ceoChat.sending") : t("ceoChat.send");
    }
    if (input) input.disabled = disabled;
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
      onReload: loadHistory,
      onChangeToken: function () {
        UpravaAuth.clearToken();
        showTokenGate(t("gateway.changeTokenHint"));
      },
      fallbackMessage: t("common.errorGeneric"),
    });
    return { ok: false, parsed: parsed };
  }

  function roleLabel(role) {
    if (role === "owner") return t("ceoChat.role.owner");
    if (role === "agent") return t("ceoChat.role.agent");
    return String(role || "");
  }

  function formatWhen(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString("ru-RU");
    } catch (_) {
      return String(iso);
    }
  }

  function renderHistory() {
    var listEl = $("message-list");
    var emptyEl = $("empty-state");
    if (!listEl || !emptyEl) return;
    listEl.textContent = "";
    if (!state.messages.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    listEl.hidden = false;
    state.messages.forEach(function (msg) {
      var li = document.createElement("li");
      li.className = "ceo-chat-message";

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var role = document.createElement("span");
      role.textContent = roleLabel(msg.role);
      meta.appendChild(role);
      if (msg.created_at) {
        meta.appendChild(document.createTextNode(" · "));
        var when = document.createElement("span");
        when.className = "muted";
        when.textContent = formatWhen(msg.created_at);
        meta.appendChild(when);
      }
      if (msg.task_run_id) {
        meta.appendChild(document.createTextNode(" · "));
        var run = document.createElement("span");
        run.className = "mono muted";
        run.textContent = String(msg.task_run_id);
        meta.appendChild(run);
      }
      li.appendChild(meta);

      var body = document.createElement("div");
      body.className = "msg-body";
      body.textContent = String(msg.body || "");
      li.appendChild(body);
      listEl.appendChild(li);
    });
  }

  async function ensureSession() {
    var out = await callGw("CEO_CHAT_ENSURE_SESSION", {});
    if (!out.ok) return null;
    state.taskId = out.result.task_id || null;
    return state.taskId;
  }

  async function loadHistory() {
    setBanner(null);
    setMutating(true);
    try {
      var out = await callGw("CEO_CHAT_MESSAGE_LIST", {});
      if (!out.ok) {
        if (!out.unauthorized) {
          setBanner(t("ceoChat.errorLoad"), true);
        }
        return;
      }
      var messages = (out.result && out.result.messages) || [];
      state.messages = Array.isArray(messages) ? messages : [];
      if (out.result && out.result.task_id) {
        state.taskId = out.result.task_id;
      }
      renderHistory();
    } catch (_) {
      setBanner(t("ceoChat.errorLoad"), true);
    } finally {
      setMutating(false);
    }
  }

  async function gatewayQuiet(toolKey, payload) {
    var map = UpravaToolMap;
    var toolId = map[toolKey] || toolKey;
    var res = await UpravaGateway.gatewayExecute(toolId, payload || {});
    var parsed = await UpravaGateway.parseGatewayResponse(res);
    if (parsed.status === "unauthorized") {
      showTokenGate(t("common.error401"));
      return { ok: false, unauthorized: true, parsed: parsed };
    }
    if (parsed.status === "ok") {
      return { ok: true, result: parsed.result || {}, parsed: parsed };
    }
    return { ok: false, parsed: parsed };
  }

  async function sendMessage(e) {
    if (e) e.preventDefault();
    if (state.inFlight) return;
    var input = $("composer-input");
    var text = input ? String(input.value || "").trim() : "";
    if (!text) return;

    setMutating(true);
    setBanner(null);
    setToast("");
    try {
      var taskId = state.taskId;
      if (!taskId) {
        taskId = await ensureSession();
        if (!taskId) {
          setBanner(t("ceoChat.errorSend"), false);
          return;
        }
      }

      var out = await gatewayQuiet("RUNTIME_START", {
        task_id: taskId,
        ceo_chat: true,
        message: text,
        enable_coding: false,
      });

      /* If start conflicts (already running), try resume with latest task_run */
      if (
        !out.ok &&
        out.parsed &&
        (out.parsed.status === "conflict" || out.parsed.code === "conflict")
      ) {
        var lastRun = null;
        for (var i = state.messages.length - 1; i >= 0; i--) {
          if (state.messages[i].task_run_id) {
            lastRun = state.messages[i].task_run_id;
            break;
          }
        }
        if (lastRun) {
          out = await gatewayQuiet("RUNTIME_RESUME", {
            task_run_id: lastRun,
            ceo_chat: true,
            message: text,
            enable_coding: false,
          });
        }
      }

      if (!out.ok) {
        if (out.unauthorized) return;
        var shown = UpravaGateway.showGatewayBanner($("error-banner"), out.parsed, {
          onReload: loadHistory,
          onChangeToken: function () {
            UpravaAuth.clearToken();
            showTokenGate(t("gateway.changeTokenHint"));
          },
          fallbackMessage: t("ceoChat.errorSend"),
        });
        if (!shown) {
          setBanner(
            (out.parsed && out.parsed.message) || t("ceoChat.errorSend"),
            false
          );
        }
        return;
      }

      if (input) input.value = "";
      /* Refresh without nesting setMutating */
      var listed = await gatewayQuiet("CEO_CHAT_MESSAGE_LIST", {});
      if (listed.ok) {
        var messages = (listed.result && listed.result.messages) || [];
        state.messages = Array.isArray(messages) ? messages : [];
        if (listed.result && listed.result.task_id) {
          state.taskId = listed.result.task_id;
        }
        renderHistory();
      } else if (!listed.unauthorized) {
        setBanner(t("ceoChat.errorLoad"), true);
      }
    } catch (_) {
      setBanner(t("ceoChat.errorSend"), false);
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
      loadHistory();
    });

    $("btn-reload").addEventListener("click", function () {
      if (state.inFlight) return;
      loadHistory();
    });

    $("composer-form").addEventListener("submit", sendMessage);

    /* Prefer explicit Send click; Shift+Enter keeps newline (default textarea). */
    $("composer-input").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendMessage();
      }
    });

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      loadHistory();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(bootApp);
  });
})();
