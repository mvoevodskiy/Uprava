/**
 * Owner Coding / Jobs UI — list, preview LAN+TTL+Destroy, Approvals deep-link (D-33..D-35).
 * Domain ops via gatewayExecute only; never approval.approve / coding.merge.execute.
 * Strings via UpravaI18n.t only; job fields via textContent (T-05-14-01).
 */
(function () {
  "use strict";

  var TTL_TICK_MS = 30000;
  var TTL_FAST_MS = 1000;
  var TTL_WARN_MS = 15 * 60 * 1000;

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    list: [],
    selectedId: null,
    detail: null,
    preview: null,
    approval: null,
    inFlight: false,
    ttlTimer: null,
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

  function setMutating(disabled) {
    state.inFlight = disabled;
    var destroy = $("btn-destroy-preview");
    var reload = $("btn-reload");
    if (destroy) {
      var canDestroy = previewPhase(state.preview) === "live";
      destroy.disabled = disabled || !canDestroy;
      if (!canDestroy) destroy.hidden = true;
    }
    if (reload) reload.disabled = disabled;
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
      onReload: loadList,
      onChangeToken: function () {
        UpravaAuth.clearToken();
        showTokenGate(t("gateway.changeTokenHint"));
      },
      fallbackMessage: t("common.errorGeneric"),
    });
    return { ok: false, parsed: parsed };
  }

  function shortId(id) {
    var s = String(id || "");
    if (s.length <= 12) return s;
    return s.slice(0, 8);
  }

  function statusLabel(code) {
    if (!code) return t("common.emDash");
    var key = "enums.job_status." + code;
    var label = t(key);
    return label === key ? String(code) : label;
  }

  function approvalIdFromJob(job) {
    if (!job) return null;
    if (job.approval_id) return String(job.approval_id);
    var meta = job.meta || {};
    var raw =
      meta.approval_id || meta.merge_approval_id || meta.pending_approval_id;
    return raw ? String(raw) : null;
  }

  function isPendingApproval(approval) {
    if (!approval) return false;
    if (approval.status !== "PENDING") return false;
    if (approval.expires_at) {
      var ts = new Date(approval.expires_at).getTime();
      if (!isNaN(ts) && ts < Date.now()) return false;
    }
    return true;
  }

  function renderMergeGate(approvalId, approval) {
    var merge = $("merge-block");
    var openBtn = $("btn-open-approval");
    if (!merge || !openBtn) return;
    /* UI-SPEC: show only while merge/acceptance approval is still pending */
    if (approvalId && isPendingApproval(approval)) {
      merge.hidden = false;
      openBtn.href = "/ui/approvals.html?id=" + encodeURIComponent(approvalId);
    } else {
      merge.hidden = true;
      openBtn.href = "#";
    }
  }

  function formatTtl(expiresAt) {
    var ts = new Date(expiresAt).getTime();
    if (isNaN(ts)) return { text: t("common.emDash"), expired: true, warn: false };
    var rem = ts - Date.now();
    if (rem <= 0) {
      return { text: t("coding.preview.expired"), expired: true, warn: false };
    }
    var totalSec = Math.floor(rem / 1000);
    var totalMin = Math.floor(totalSec / 60);
    var hours = Math.floor(totalMin / 60);
    var mins = totalMin % 60;
    var text;
    if (totalMin < 1) {
      text = t("coding.preview.ttlLessThanMinute");
    } else if (hours >= 1) {
      text = t("coding.preview.ttlHoursMins", { H: hours, M: mins });
    } else {
      text = t("coding.preview.ttlMins", { M: totalMin });
    }
    return { text: text, expired: false, warn: rem <= TTL_WARN_MS };
  }

  function clearTtlTimer() {
    if (state.ttlTimer) {
      clearInterval(state.ttlTimer);
      state.ttlTimer = null;
    }
  }

  function tickTtl() {
    var el = $("preview-ttl");
    var destroy = $("btn-destroy-preview");
    if (!el || !state.preview || !state.preview.expires_at) return;
    if (previewPhase(state.preview) !== "live") return;
    var info = formatTtl(state.preview.expires_at);
    el.textContent = info.text;
    el.className =
      "preview-ttl" + (info.warn && !info.expired ? " warning-text" : " muted");
    if (info.expired) {
      /* Flip to expired terminal UI without waiting for next openDetail */
      renderPreviewBlock();
    }
  }

  function scheduleTtl() {
    clearTtlTimer();
    if (!state.preview || !state.preview.expires_at) return;
    if (previewPhase(state.preview) !== "live") return;
    tickTtl();
    var rem = new Date(state.preview.expires_at).getTime() - Date.now();
    var ms = rem > 0 && rem <= 60000 ? TTL_FAST_MS : TTL_TICK_MS;
    state.ttlTimer = setInterval(function () {
      tickTtl();
      if (!state.preview || previewPhase(state.preview) !== "live") {
        clearTtlTimer();
        return;
      }
      var left = new Date(state.preview.expires_at).getTime() - Date.now();
      var next = left > 0 && left <= 60000 ? TTL_FAST_MS : TTL_TICK_MS;
      if (next !== ms) {
        ms = next;
        clearTtlTimer();
        state.ttlTimer = setInterval(tickTtl, ms);
      }
    }, ms);
  }

  /** @returns {'none'|'live'|'expired'|'destroyed'} */
  function previewPhase(preview) {
    if (!preview || !preview.lan_url) return "none";
    var st = String(preview.status || "").toLowerCase();
    if (st === "released") return "destroyed";
    if (st === "expired") return "expired";
    if (preview.expires_at) {
      var ts = new Date(preview.expires_at).getTime();
      if (!isNaN(ts) && ts <= Date.now()) return "expired";
    }
    if (st && st !== "active" && st !== "allocating") {
      /* Unknown terminal-ish status: treat as destroyed for safety */
      if (st === "destroyed" || st === "freed") return "destroyed";
    }
    return "live";
  }

  function renderPreviewBlock() {
    var noneEl = $("preview-none");
    var termEl = $("preview-terminal");
    var liveEl = $("preview-live");
    var urlEl = $("preview-url");
    var urlInactive = $("preview-url-inactive");
    var hintEl = $("preview-open-hint");
    var destroy = $("btn-destroy-preview");
    var ttlEl = $("preview-ttl");
    if (!noneEl || !liveEl) return;

    var preview = state.preview;
    var phase = previewPhase(preview);

    if (phase === "none") {
      noneEl.hidden = false;
      noneEl.textContent = t("coding.preview.none");
      if (termEl) {
        termEl.hidden = true;
        termEl.textContent = "";
      }
      liveEl.hidden = true;
      clearTtlTimer();
      return;
    }

    if (phase === "destroyed") {
      noneEl.hidden = true;
      if (termEl) {
        termEl.hidden = false;
        termEl.textContent = t("coding.preview.destroyed");
      }
      liveEl.hidden = true;
      clearTtlTimer();
      return;
    }

    /* live or expired — show block; expired: inactive URL, no Destroy */
    noneEl.hidden = true;
    if (termEl) {
      termEl.hidden = true;
      termEl.textContent = "";
    }
    liveEl.hidden = false;

    var url = String(preview.lan_url);
    if (phase === "expired") {
      if (urlEl) urlEl.hidden = true;
      if (urlInactive) {
        urlInactive.hidden = false;
        urlInactive.textContent = url;
      }
      if (hintEl) hintEl.hidden = true;
      if (ttlEl) {
        ttlEl.textContent = t("coding.preview.expired");
        ttlEl.className = "preview-ttl muted";
      }
      if (destroy) {
        destroy.hidden = true;
        destroy.disabled = true;
      }
      clearTtlTimer();
      return;
    }

    /* live */
    if (urlEl) {
      urlEl.hidden = false;
      urlEl.href = url;
      urlEl.textContent = url;
    }
    if (urlInactive) {
      urlInactive.hidden = true;
      urlInactive.textContent = "";
    }
    if (hintEl) hintEl.hidden = false;
    if (destroy) {
      destroy.hidden = false;
      destroy.disabled = state.inFlight;
    }
    scheduleTtl();
  }

  function renderList() {
    var listEl = $("job-list");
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
        "pending-row" +
        (state.selectedId && String(state.selectedId) === String(item.id)
          ? " is-selected"
          : "");

      var title = document.createElement("div");
      title.className = "row-title";
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = statusLabel(item.status);
      title.appendChild(badge);

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var idSpan = document.createElement("span");
      idSpan.className = "mono muted";
      idSpan.textContent = shortId(item.id);
      meta.appendChild(idSpan);
      if (item.task_id) {
        meta.appendChild(document.createTextNode(" · "));
        var taskSpan = document.createElement("span");
        taskSpan.className = "muted";
        taskSpan.textContent = shortId(item.task_id);
        meta.appendChild(taskSpan);
      }
      var when = item.updated_at || item.created_at;
      if (when) {
        meta.appendChild(document.createTextNode(" · "));
        var timeSpan = document.createElement("span");
        timeSpan.className = "muted";
        try {
          timeSpan.textContent = new Date(when).toLocaleString("ru-RU");
        } catch (_) {
          timeSpan.textContent = String(when);
        }
        meta.appendChild(timeSpan);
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
      clearTtlTimer();
      return;
    }
    card.hidden = false;

    $("field-status").textContent = statusLabel(d.status);
    $("field-id").textContent = d.id || "";
    $("field-task-id").textContent = d.task_id || t("common.emDash");
    $("field-task-run-id").textContent = d.task_run_id || t("common.emDash");

    var summary = $("field-summary");
    var bits = [];
    if (d.profile) bits.push(String(d.profile));
    if (d.adapter) bits.push(String(d.adapter));
    if (bits.length) {
      summary.textContent = bits.join(" · ");
      summary.hidden = false;
    } else {
      summary.textContent = "";
      summary.hidden = true;
    }

    var aid = approvalIdFromJob(d);
    renderMergeGate(aid, state.approval);
    renderPreviewBlock();
  }

  async function loadList() {
    setBanner(null);
    setMutating(true);
    try {
      var out = await callGw("CODING_JOB_LIST", {});
      if (!out.ok) return;
      var items = (out.result && out.result.items) || [];
      state.list = Array.isArray(items) ? items : [];
      renderList();
      if (state.selectedId) {
        var still = state.list.some(function (j) {
          return String(j.id) === String(state.selectedId);
        });
        if (still) {
          await openDetail(state.selectedId);
        } else {
          state.selectedId = null;
          state.detail = null;
          state.preview = null;
          state.approval = null;
          renderDetail();
        }
      }
    } catch (_) {
      setBanner(t("coding.errorLoad"), true);
    } finally {
      setMutating(false);
    }
  }

  async function openDetail(id) {
    state.selectedId = id;
    setToast("");
    setBanner(null);
    renderList();
    try {
      var out = await callGw("CODING_JOB_GET", { job_id: id });
      if (!out.ok) {
        if (out.parsed && out.parsed.code === "not_found") {
          setBanner(t("coding.errorNotFound"), true);
        }
        state.detail = null;
        state.preview = null;
        state.approval = null;
        renderDetail();
        return;
      }
      state.detail = out.result || {};
      state.preview = state.detail.preview || null;
      state.approval = null;
      /* If get omitted preview but meta has preview_id, refresh via preview.get */
      if (!state.preview) {
        var meta = state.detail.meta || {};
        var pid = meta.preview_id || meta.previewId;
        if (pid) {
          var prevOut = await callGw("PREVIEW_GET", { preview_id: pid });
          if (prevOut.ok) {
            state.preview = prevOut.result || null;
          }
        }
      }
      var aid = approvalIdFromJob(state.detail);
      if (aid) {
        var apprOut = await callGw("APPROVAL_GET", { approval_id: aid });
        if (apprOut.ok) {
          state.approval = apprOut.result || null;
        }
      }
      renderDetail();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    }
  }

  async function doDestroyPreview() {
    if (!state.preview || state.inFlight) return;
    if (previewPhase(state.preview) !== "live") return;
    var pid = state.preview.id;
    if (!pid) return;
    if (!window.confirm(t("coding.preview.destroyConfirm"))) return;
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("PREVIEW_DESTROY", { preview_id: pid });
      if (!out.ok) return;
      setToast(t("coding.toast.previewDestroyed"));
      /* Prefer destroy result (status=released); fall back to local terminal mark */
      state.preview = out.result
        ? Object.assign({}, out.result, { status: out.result.status || "released" })
        : Object.assign({}, state.preview, { status: "released" });
      if (state.detail) {
        state.detail.preview = state.preview;
      }
      renderPreviewBlock();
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

    $("btn-reload").addEventListener("click", function () {
      if (state.inFlight) return;
      loadList();
    });
    $("btn-destroy-preview").addEventListener("click", doDestroyPreview);

    window.addEventListener("uprava:unauthorized", function () {
      clearTtlTimer();
      showTokenGate(t("common.error401"));
    });

    /* UI-SPEC: after Approvals deep-link return, reload card so decided gate hides */
    window.addEventListener("pageshow", function () {
      if (state.selectedId && UpravaAuth.getToken()) {
        openDetail(state.selectedId);
      }
    });
    document.addEventListener("visibilitychange", function () {
      if (
        document.visibilityState === "visible" &&
        state.selectedId &&
        UpravaAuth.getToken()
      ) {
        openDetail(state.selectedId);
      }
    });

    window.addEventListener("pagehide", clearTtlTimer);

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
