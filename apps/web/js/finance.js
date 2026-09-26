/**
 * Owner Finance UI — §15.1 metrics, Ratio threshold, stop-loss, proposals (D-25..D-27).
 * Domain reads/writes via gatewayExecute only; Ratio never computed client-side.
 * Gateway tool ids (via tool-map): economics.commercial_ai_cost.get, proposal.list, proposal.get,
 * settings.commercial_ai_cost_ratio_threshold.get|update.
 */
(function () {
  "use strict";

  /** §15.1 inventory — wire field + display kind + i18n metric keys */
  var METRICS = [
    {
      id: "revenue",
      field: "revenue",
      kind: "money",
      labelKey: "finance.metric.revenue",
      formulaKey: "finance.metric.revenueFormula",
    },
    {
      id: "margin",
      field: "margin",
      kind: "money",
      labelKey: "finance.metric.margin",
      formulaKey: "finance.metric.marginFormula",
    },
    {
      id: "aiCost",
      field: "ai_cost",
      kind: "money",
      labelKey: "finance.metric.aiCost",
      formulaKey: "finance.metric.aiCostFormula",
    },
    {
      id: "aiCostRatio",
      field: "ratio",
      kind: "ratio",
      labelKey: "finance.metric.aiCostRatio",
      formulaKey: "finance.metric.aiCostRatioFormula",
    },
    {
      id: "cac",
      field: "cac",
      kind: "money",
      labelKey: "finance.metric.cac",
      formulaKey: "finance.metric.cacFormula",
    },
    {
      id: "conversion",
      field: "conversion",
      kind: "percent",
      labelKey: "finance.metric.conversion",
      formulaKey: "finance.metric.conversionFormula",
    },
    {
      id: "pipeline",
      field: "pipeline",
      kind: "money",
      labelKey: "finance.metric.pipeline",
      formulaKey: "finance.metric.pipelineFormula",
    },
    {
      id: "refunds",
      field: "refunds",
      kind: "money",
      labelKey: "finance.metric.refunds",
      formulaKey: "finance.metric.refundsFormula",
    },
    {
      id: "payback",
      field: "payback",
      kind: "number",
      labelKey: "finance.metric.payback",
      formulaKey: "finance.metric.paybackFormula",
    },
    {
      id: "capitalEfficiency",
      field: "capital_efficiency",
      kind: "number",
      labelKey: "finance.metric.capitalEfficiency",
      formulaKey: "finance.metric.capitalEfficiencyFormula",
    },
    {
      id: "developmentCostPerDelivery",
      field: "development_cost_per_delivery",
      kind: "money",
      labelKey: "finance.metric.developmentCostPerDelivery",
      formulaKey: "finance.metric.developmentCostPerDeliveryFormula",
    },
  ];

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    aggregate: null,
    proposals: [],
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
    var save = $("btn-threshold-save");
    if (reload) reload.disabled = disabled;
    if (save) save.disabled = disabled;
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

  /** Integer minor → Russian money; null/absent → 0 (D-27). */
  function formatMoney(minor) {
    var n = minor == null || !isFinite(Number(minor)) ? 0 : Number(minor);
    var neg = n < 0;
    var abs = Math.abs(Math.trunc(n));
    var whole = Math.floor(abs / 100);
    var frac = String(abs % 100).padStart(2, "0");
    var wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (neg ? "−" : "") + wholeStr + "," + frac + " " + t("initiatives.cost.currency");
  }

  /** Ratio float (0.25) or null → percent display; null → 0% (D-27). */
  function formatRatio(ratio) {
    if (ratio == null || !isFinite(Number(ratio))) return "0%";
    var pct = Number(ratio) * 100;
    var s = pct.toFixed(2).replace(".", ",").replace(/,?0+$/, "").replace(/,$/, "");
    if (!s) s = "0";
    return s + "%";
  }

  function formatPercent(value) {
    if (value == null || !isFinite(Number(value))) return "0%";
    var n = Number(value);
    // Wire may be fraction (0.12) or already percent (12)
    var pct = n <= 1 && n >= -1 ? n * 100 : n;
    var s = pct.toFixed(2).replace(".", ",").replace(/,?0+$/, "").replace(/,$/, "");
    if (!s) s = "0";
    return s + "%";
  }

  function formatNumber(value) {
    if (value == null || !isFinite(Number(value))) return "0";
    return String(Number(value));
  }

  function metricValue(agg, def) {
    var raw = agg ? agg[def.field] : null;
    if (def.kind === "money") return formatMoney(raw);
    if (def.kind === "ratio") return formatRatio(raw);
    if (def.kind === "percent") return formatPercent(raw);
    return formatNumber(raw);
  }

  function bpsToPercent(bps) {
    var n = bps == null || !isFinite(Number(bps)) ? 2500 : Number(bps);
    return String(n / 100).replace(".", ",");
  }

  function percentInputToBps(raw) {
    var s = String(raw || "")
      .trim()
      .replace(/\s/g, "")
      .replace(",", ".");
    if (!s) return null;
    var n = Number(s);
    if (!isFinite(n) || n <= 0) return null;
    return Math.round(n * 100);
  }

  function enumLabel(prefix, value) {
    if (!value) return t("common.emDash");
    var key = prefix + "." + value;
    var label = t(key);
    return label === key ? String(value) : label;
  }

  function renderMetricPanel() {
    var root = $("metric-panel");
    if (!root) return;
    root.textContent = "";
    var agg = state.aggregate || {};
    METRICS.forEach(function (def) {
      var row = document.createElement("div");
      row.className = "metric-row";
      row.setAttribute("data-metric", def.id);

      var label = document.createElement("span");
      label.className = "label";
      label.textContent = t(def.labelKey);

      var value = document.createElement("div");
      value.className = "metric-value";
      value.textContent = metricValue(agg, def);
      if (def.id === "aiCostRatio" && agg.breach) {
        value.className = "metric-value warning-text";
      }

      var formula = document.createElement("p");
      formula.className = "helper muted";
      formula.textContent = t(def.formulaKey);

      row.appendChild(label);
      row.appendChild(value);
      row.appendChild(formula);
      root.appendChild(row);
    });
  }

  function renderRatioThreshold() {
    var agg = state.aggregate || {};
    var ratioEl = $("ratio-display");
    if (ratioEl) {
      ratioEl.textContent = formatRatio(agg.ratio);
      ratioEl.className = agg.breach ? "metric-value warning-text" : "metric-value";
    }
    var input = $("threshold-input");
    if (input && document.activeElement !== input) {
      input.value = bpsToPercent(agg.threshold_bps);
    }
  }

  function firstPendingApprovalId() {
    var items = state.proposals || [];
    for (var i = 0; i < items.length; i++) {
      var p = items[i];
      if (p && p.approval_id && p.status === "pending_approval") {
        return p.approval_id;
      }
    }
    return null;
  }

  function renderStopLoss() {
    var root = $("stop-loss-status");
    var linkWrap = $("stop-loss-approval");
    if (!root) return;
    root.textContent = "";
    var agg = state.aggregate || {};
    var statuses = [];
    var hardBlocked = !!(
      agg.commercial_external_spend_blocked ||
      agg.hard_budget_breached ||
      agg.breach
    );
    if (agg.breach) {
      statuses.push({ key: "finance.stopLoss.breach", warn: true });
    }
    if (hardBlocked) {
      statuses.push({ key: "finance.stopLoss.hardBlock", warn: true, destructive: true });
    }
    if (!statuses.length) {
      statuses.push({ key: "finance.stopLoss.ok", warn: false });
    }

    statuses.forEach(function (s) {
      var badge = document.createElement("div");
      badge.className = "badge";
      if (s.destructive) badge.className = "badge destructive-text";
      else if (s.warn) badge.className = "badge warning-text";
      badge.textContent = t(s.key);
      root.appendChild(badge);
    });

    var aid = firstPendingApprovalId();
    if (linkWrap) {
      if (aid) {
        linkWrap.hidden = false;
        linkWrap.textContent = "";
        var a = document.createElement("a");
        a.href = "approvals.html?id=" + encodeURIComponent(aid);
        a.textContent = t("finance.openApproval");
        linkWrap.appendChild(a);
      } else {
        linkWrap.hidden = true;
        linkWrap.textContent = "";
      }
    }
  }

  function renderProposals() {
    var listEl = $("proposals-list");
    var emptyEl = $("proposals-empty");
    if (!listEl || !emptyEl) return;
    listEl.textContent = "";
    var items = Array.isArray(state.proposals) ? state.proposals : [];
    if (!items.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    listEl.hidden = false;
    items.forEach(function (item) {
      var li = document.createElement("li");
      var row = document.createElement("div");
      row.className = "pending-row finance-proposal-row";

      var title = document.createElement("div");
      title.className = "row-title";
      title.textContent = enumLabel("enums.proposalType", item.proposal_type);

      var meta = document.createElement("div");
      meta.className = "row-meta";
      var st = document.createElement("span");
      st.className = "badge";
      st.textContent = enumLabel("enums.proposalStatus", item.status);
      meta.appendChild(st);

      var idEl = document.createElement("div");
      idEl.className = "mono muted";
      idEl.textContent = item.id || "";

      row.appendChild(title);
      row.appendChild(meta);
      row.appendChild(idEl);

      if (item.approval_id) {
        var link = document.createElement("a");
        link.className = "btn btn-secondary";
        link.href = "approvals.html?id=" + encodeURIComponent(item.approval_id);
        link.textContent = t("finance.openApproval");
        row.appendChild(link);
      }

      li.appendChild(row);
      listEl.appendChild(li);
    });
  }

  function renderAll() {
    renderMetricPanel();
    renderRatioThreshold();
    renderStopLoss();
    renderProposals();
  }

  async function loadAggregate() {
    var out = await callGw("ECONOMICS_COMMERCIAL_AI_COST_GET", {});
    if (!out.ok) return false;
    state.aggregate = out.result || {};
    return true;
  }

  async function loadProposals() {
    var out = await callGw("PROPOSAL_LIST", { limit: 50 });
    if (!out.ok) return false;
    var items = (out.result && out.result.items) || [];
    state.proposals = Array.isArray(items) ? items : [];
    return true;
  }

  async function loadAll() {
    setBanner(null);
    setToast("");
    try {
      var okAgg = await loadAggregate();
      var okProp = await loadProposals();
      if (!okAgg && !okProp) {
        setBanner(t("finance.errorLoad"), true);
        return;
      }
      renderAll();
    } catch (_) {
      setBanner(t("finance.errorLoad"), true);
    }
  }

  async function saveThreshold(e) {
    e.preventDefault();
    if (state.inFlight) return;
    var bps = percentInputToBps($("threshold-input").value);
    if (bps == null) {
      setBanner(t("finance.errorSaveThreshold"), false);
      return;
    }
    setMutating(true);
    setBanner(null);
    try {
      var out = await callGw("SETTINGS_COMMERCIAL_AI_COST_RATIO_THRESHOLD_UPDATE", {
        threshold_bps: bps,
      });
      if (!out.ok) {
        setBanner(t("finance.errorSaveThreshold"), false);
        return;
      }
      setToast(t("finance.toast.thresholdSaved"));
      await loadAggregate();
      renderAll();
    } catch (_) {
      setBanner(t("finance.errorSaveThreshold"), false);
    } finally {
      setMutating(false);
    }
  }

  async function bootApp() {
    $("btn-reload").addEventListener("click", function () {
      loadAll();
    });
    $("threshold-form").addEventListener("submit", saveThreshold);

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

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      await loadAll();
    } else {
      showTokenGate(null);
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(bootApp);
  });
})();
