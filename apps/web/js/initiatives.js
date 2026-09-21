/**
 * Owner Initiatives UI — list/create/card; strings via UpravaI18n.t (D-19).
 */
(function () {
  "use strict";

  var INITIATIVE_TYPES = [
    "OWNER_DIRECTED",
    "OWNER_SPONSORED_COMMERCIAL",
    "AUTONOMOUS_COMMERCIAL",
    "CLIENT_DELIVERY",
    "INTERNAL_CAPABILITY",
  ];
  var CLIENT_SOURCES = [
    "owner_provided",
    "trusted_referral",
    "inbound",
    "autonomous_pipeline",
  ];
  var COST_KINDS = ["model", "worker", "infra", "tool"];
  var ACCEPTANCE = ["none", "pending", "accepted", "rejected"];

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  var state = {
    list: [],
    profiles: [],
    projects: [],
    selectedId: null,
    detail: null,
    costs: [],
    tasks: [],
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
      return;
    }
    el.hidden = false;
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

  function enumLabel(prefix, value) {
    if (!value) return t("common.emDash");
    var key = prefix + "." + value;
    var label = t(key);
    return label === key ? String(value) : label;
  }

  /** Rubles string (comma or dot) → integer minor units. */
  function rublesToMinor(raw) {
    var s = String(raw || "")
      .trim()
      .replace(/\s/g, "")
      .replace(",", ".");
    if (!s) return null;
    var n = Number(s);
    if (!isFinite(n) || n < 0) return null;
    return Math.round(n * 100);
  }

  /** Integer minor → Russian display with ₽. */
  function formatMoney(minor) {
    if (minor == null || !isFinite(minor)) return t("common.emDash");
    var neg = minor < 0;
    var abs = Math.abs(Math.trunc(minor));
    var whole = Math.floor(abs / 100);
    var frac = String(abs % 100).padStart(2, "0");
    var wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (neg ? "−" : "") + wholeStr + "," + frac + " " + t("initiatives.cost.currency");
  }

  function fillSelect(el, options, selected) {
    if (!el) return;
    el.textContent = "";
    options.forEach(function (opt) {
      var o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      if (selected != null && String(opt.value) === String(selected)) {
        o.selected = true;
      }
      el.appendChild(o);
    });
  }

  function emptyOption() {
    return { value: "", label: t("common.optionalNone") };
  }

  function populateCreateEnums() {
    fillSelect(
      $("create-type"),
      INITIATIVE_TYPES.map(function (v) {
        return { value: v, label: enumLabel("enums.initiative_type", v) };
      })
    );
    fillSelect(
      $("create-client-source"),
      CLIENT_SOURCES.map(function (v) {
        return { value: v, label: enumLabel("enums.client_source", v) };
      })
    );
    fillSelect(
      $("cost-kind"),
      COST_KINDS.map(function (v) {
        return { value: v, label: enumLabel("enums.cost_kind", v) };
      })
    );
    fillSelect(
      $("econ-acceptance"),
      ACCEPTANCE.map(function (v) {
        return { value: v, label: enumLabel("enums.acceptance_status", v) };
      })
    );
    syncClientSourceVisibility();
  }

  function syncClientSourceVisibility() {
    var typeEl = $("create-type");
    var wrap = $("client-source-field");
    var sel = $("create-client-source");
    if (!typeEl || !wrap || !sel) return;
    var isCd = typeEl.value === "CLIENT_DELIVERY";
    wrap.hidden = !isCd;
    sel.required = isCd;
    if (!isCd) sel.value = "";
  }

  function refreshParentAndProfileSelects() {
    var parentOpts = [emptyOption()].concat(
      state.list.map(function (i) {
        var typeRu = enumLabel("enums.initiative_type", i.initiative_type);
        var label = t("initiatives.parentOption", {
          name: i.name || t("common.emDash"),
          type: typeRu,
        });
        return { value: i.id, label: label };
      })
    );
    fillSelect($("create-parent"), parentOpts);

    var profileOpts = [emptyOption()].concat(
      state.profiles.map(function (p) {
        return {
          value: p.id,
          label: enumLabel("enums.pipeline_profile", p.code),
        };
      })
    );
    fillSelect($("create-profile"), profileOpts);
    fillSelect($("card-profile"), profileOpts, state.detail && state.detail.pipeline_profile_id);
  }

  function setMutating(disabled) {
    state.inFlight = disabled;
    [
      "btn-create",
      "btn-assign-profile",
      "btn-link-project",
      "btn-cost",
      "btn-economics",
    ].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = disabled;
    });
    document.querySelectorAll("#stages-list input[type=checkbox]").forEach(function (cb) {
      cb.disabled = disabled;
    });
  }

  async function parseError(res) {
    if (res.status === 401) return t("common.error401");
    try {
      var body = await res.json();
      if (body && body.detail) {
        if (typeof body.detail === "string") return body.detail;
      }
    } catch (_) {
      /* ignore */
    }
    return t("common.errorGeneric");
  }

  function renderList() {
    var listEl = $("initiative-list");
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
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = enumLabel("enums.initiative_type", item.initiative_type);
      var st = document.createElement("span");
      st.className = "badge";
      st.textContent = enumLabel("enums.initiative_status", item.status);
      meta.appendChild(badge);
      meta.appendChild(st);
      btn.appendChild(title);
      btn.appendChild(meta);
      btn.addEventListener("click", function () {
        openDetail(item.id);
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    });
  }

  function renderStages() {
    var list = $("stages-list");
    var empty = $("stages-empty");
    if (!list || !empty) return;
    list.textContent = "";
    var stages = (state.detail && state.detail.stages) || [];
    if (!stages.length) {
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    stages.forEach(function (stage) {
      var li = document.createElement("li");
      li.className = "stage-row";
      var label = document.createElement("label");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!stage.enabled;
      cb.disabled = state.inFlight;
      cb.addEventListener("change", function () {
        toggleStage(stage.id, cb.checked, cb);
      });
      var span = document.createElement("span");
      span.textContent = enumLabel("enums.stage_code", stage.stage_code);
      label.appendChild(cb);
      label.appendChild(span);
      li.appendChild(label);
      list.appendChild(li);
    });
  }

  function taskLabel(taskId) {
    var id = String(taskId || "");
    var found = state.tasks.find(function (task) {
      return String(task.id) === id;
    });
    if (found && found.title) {
      return found.title + " (" + id.slice(0, 8) + "…)";
    }
    return id ? id.slice(0, 8) + "…" : t("common.emDash");
  }

  function renderCosts() {
    var list = $("cost-list");
    var empty = $("cost-empty");
    var totalEl = $("cost-total");
    if (!list || !empty) return;
    list.textContent = "";
    var rows = Array.isArray(state.costs) ? state.costs : [];
    if (!rows.length) {
      empty.hidden = false;
      if (totalEl) {
        totalEl.hidden = true;
        totalEl.textContent = "";
      }
      return;
    }
    empty.hidden = true;
    var sum = 0;
    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.className = "cost-row";
      var amountMinor = Number(row.amount_minor);
      if (isFinite(amountMinor)) sum += amountMinor;
      li.textContent = t("initiatives.cost.row", {
        kind: enumLabel("enums.cost_kind", row.kind),
        amount: formatMoney(amountMinor),
        task: taskLabel(row.task_id),
      });
      list.appendChild(li);
    });
    if (totalEl) {
      totalEl.hidden = false;
      totalEl.textContent = t("initiatives.cost.total", {
        amount: formatMoney(sum),
      });
    }
  }

  function renderTaskSelect() {
    var opts = [emptyOption()].concat(
      state.tasks.map(function (task) {
        return {
          value: task.id,
          label: (task.title || "") + " (" + String(task.id).slice(0, 8) + "…)",
        };
      })
    );
    fillSelect($("cost-task"), opts);
  }

  function renderLinkProject() {
    var linked = $("linked-project");
    var d = state.detail;
    if (linked) {
      if (d && d.linked_project_id) {
        var name = "";
        if (d.linked_projects && d.linked_projects.length) {
          name = d.linked_projects[0].name || "";
        }
        linked.textContent =
          t("initiatives.link.linked") +
          ": " +
          (name || "") +
          " (" +
          d.linked_project_id +
          ")";
      } else {
        linked.textContent = "";
      }
    }
    var opts = [emptyOption()].concat(
      state.projects
        .filter(function (p) {
          return !p.initiative_id || (d && p.initiative_id === d.id);
        })
        .map(function (p) {
          return { value: p.id, label: p.name || String(p.id) };
        })
    );
    fillSelect(
      $("link-project"),
      opts,
      d && d.linked_project_id ? d.linked_project_id : undefined
    );
  }

  function renderEconomics() {
    var section = $("economics-section");
    var form = $("economics-form");
    var noProj = $("economics-no-project");
    if (!section) return;
    var d = state.detail;
    var isCd = d && d.initiative_type === "CLIENT_DELIVERY";
    section.hidden = !isCd;
    if (!isCd) return;

    var linked = d.linked_projects && d.linked_projects[0];
    if (!linked) {
      if (noProj) noProj.hidden = false;
      if (form) form.hidden = true;
      return;
    }
    if (noProj) noProj.hidden = true;
    if (form) form.hidden = false;

    var order = linked.order_value_minor;
    var rework = linked.rework_cost_minor;
    $("econ-order").value =
      order == null ? "" : (order / 100).toFixed(2).replace(".", ",");
    $("econ-rework").value =
      rework == null ? "" : (rework / 100).toFixed(2).replace(".", ",");
    $("econ-acceptance").value = linked.acceptance_status || "none";
    $("econ-margin").textContent = formatMoney(linked.margin_minor);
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
    $("field-name").textContent = d.name || "";
    $("field-type").textContent = enumLabel("enums.initiative_type", d.initiative_type);
    $("field-status").textContent = enumLabel("enums.initiative_status", d.status);
    $("field-id").textContent = d.id || "";
    var parentWrap = $("field-parent-wrap");
    if (d.parent_initiative_id) {
      parentWrap.hidden = false;
      var parentRow = state.list.find(function (i) {
        return i.id === d.parent_initiative_id;
      });
      $("field-parent").textContent = parentRow
        ? t("initiatives.parentOption", {
            name: parentRow.name || t("common.emDash"),
            type: enumLabel("enums.initiative_type", parentRow.initiative_type),
          })
        : d.parent_initiative_id;
    } else {
      parentWrap.hidden = true;
    }
    refreshParentAndProfileSelects();
    renderStages();
    renderCosts();
    renderTaskSelect();
    renderLinkProject();
    renderEconomics();
  }

  async function loadProfiles() {
    var res = await UpravaAuth.apiFetch("/pipeline-profiles");
    if (res.status === 401) {
      showTokenGate(t("common.error401"));
      return;
    }
    if (!res.ok) return;
    state.profiles = await res.json();
  }

  async function loadProjects() {
    var res = await UpravaAuth.apiFetch("/projects");
    if (res.status === 401) {
      showTokenGate(t("common.error401"));
      return;
    }
    if (!res.ok) return;
    state.projects = await res.json();
  }

  async function loadList() {
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch("/initiatives");
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(t("initiatives.errorLoad"), true);
        return;
      }
      state.list = await res.json();
      refreshParentAndProfileSelects();
      renderList();
    } catch (_) {
      setBanner(t("initiatives.errorLoad"), true);
    }
  }

  async function openDetail(id, opts) {
    var options = opts || {};
    state.selectedId = id;
    if (!options.keepToast) setToast("");
    setBanner(null);
    renderList();
    try {
      var res = await UpravaAuth.apiFetch(
        "/initiatives/" + encodeURIComponent(id)
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(t("common.errorGeneric"), false);
        return;
      }
      state.detail = await res.json();

      var costsRes = await UpravaAuth.apiFetch(
        "/initiatives/" + encodeURIComponent(id) + "/costs"
      );
      var costsBody = costsRes.ok ? await costsRes.json() : [];
      state.costs = Array.isArray(costsBody) ? costsBody : [];

      var tasksRes = await UpravaAuth.apiFetch(
        "/initiatives/" + encodeURIComponent(id) + "/tasks"
      );
      var tasksBody = tasksRes.ok ? await tasksRes.json() : [];
      state.tasks = Array.isArray(tasksBody) ? tasksBody : [];

      await loadProjects();
      renderDetail();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    }
  }

  async function doCreate(e) {
    e.preventDefault();
    if (state.inFlight) return;
    var name = ($("create-name").value || "").trim();
    var type = $("create-type").value;
    if (!name || !type) return;
    if (type === "CLIENT_DELIVERY" && !$("create-client-source").value) {
      setBanner(t("initiatives.clientSourceRequired"), false);
      return;
    }
    var body = {
      name: name,
      initiative_type: type,
    };
    if (type === "CLIENT_DELIVERY") {
      body.client_source = $("create-client-source").value;
    }
    var parent = $("create-parent").value;
    if (parent) body.parent_initiative_id = parent;
    var profile = $("create-profile").value;
    if (profile) body.pipeline_profile_id = profile;

    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch("/initiatives", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(await parseError(res), false);
        return;
      }
      var created = await res.json();
      $("create-form").reset();
      syncClientSourceVisibility();
      setToast(t("initiatives.toast.created"));
      await loadList();
      if (
        !state.list.some(function (row) {
          return row.id === created.id;
        })
      ) {
        state.list.unshift(created);
        renderList();
        refreshParentAndProfileSelects();
      }
      await openDetail(created.id);
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doAssignProfile() {
    if (!state.detail || state.inFlight) return;
    var profileId = $("card-profile").value;
    if (!profileId) {
      setBanner(t("initiatives.profile.selectRequired"), false);
      return;
    }
    var hasStages = state.detail.stages && state.detail.stages.length > 0;
    if (hasStages && !window.confirm(t("initiatives.profile.replaceConfirm"))) {
      return;
    }
    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/initiatives/" + encodeURIComponent(state.detail.id) + "/profile",
        {
          method: "POST",
          body: JSON.stringify({ pipeline_profile_id: profileId }),
        }
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(await parseError(res), false);
        return;
      }
      state.detail = await res.json();
      setToast(t("initiatives.toast.profileAssigned"));
      renderDetail();
      await loadList();
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function toggleStage(stageId, enabled, checkbox) {
    if (!state.detail || state.inFlight) return;
    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/initiatives/" +
          encodeURIComponent(state.detail.id) +
          "/stages/" +
          encodeURIComponent(stageId),
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: enabled }),
        }
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        checkbox.checked = !enabled;
        setBanner(await parseError(res), false);
        return;
      }
      var updated = await res.json();
      state.detail.stages = (state.detail.stages || []).map(function (s) {
        return s.id === updated.id ? updated : s;
      });
      setToast(t("initiatives.toast.stageUpdated"));
      renderStages();
    } catch (_) {
      checkbox.checked = !enabled;
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doCost(e) {
    e.preventDefault();
    if (!state.detail || state.inFlight) return;
    var taskId = $("cost-task").value;
    if (!taskId) {
      setBanner(t("initiatives.cost.taskRequired"), false);
      return;
    }
    var amountMinor = rublesToMinor($("cost-amount").value);
    if (amountMinor == null) {
      setBanner(t("common.errorGeneric"), false);
      return;
    }
    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/initiatives/" + encodeURIComponent(state.detail.id) + "/costs",
        {
          method: "POST",
          body: JSON.stringify({
            task_id: taskId,
            kind: $("cost-kind").value,
            amount_minor: amountMinor,
            currency: "RUB",
          }),
        }
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(await parseError(res), false);
        return;
      }
      await res.json();
      $("cost-amount").value = "";
      setToast(t("initiatives.toast.costSaved"));
      await openDetail(state.detail.id, { keepToast: true });
      var costList = $("cost-list");
      if (costList && costList.scrollIntoView) {
        costList.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doLinkProject() {
    if (!state.detail || state.inFlight) return;
    var projectId = $("link-project").value;
    if (!projectId) {
      setBanner(t("initiatives.link.required"), false);
      return;
    }
    var current = state.detail.linked_projects && state.detail.linked_projects[0];
    if (current && String(current.id) !== String(projectId)) {
      var ok = window.confirm(
        t("initiatives.link.replaceConfirm", {
          name: current.name || String(current.id).slice(0, 8),
        })
      );
      if (!ok) return;
    }
    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/projects/" + encodeURIComponent(projectId) + "/link-initiative",
        {
          method: "PATCH",
          body: JSON.stringify({ initiative_id: state.detail.id }),
        }
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(await parseError(res), false);
        return;
      }
      setToast(t("initiatives.toast.projectLinked"));
      await openDetail(state.detail.id, { keepToast: true });
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function doEconomics(e) {
    e.preventDefault();
    if (!state.detail || state.inFlight) return;
    var linked = state.detail.linked_projects && state.detail.linked_projects[0];
    if (!linked) {
      setBanner(t("initiatives.economics.noProject"), false);
      return;
    }
    var orderMinor = rublesToMinor($("econ-order").value);
    var reworkMinor = rublesToMinor($("econ-rework").value);
    var body = {
      acceptance_status: $("econ-acceptance").value,
    };
    if (orderMinor != null) body.order_value_minor = orderMinor;
    if (reworkMinor != null) body.rework_cost_minor = reworkMinor;

    setMutating(true);
    setBanner(null);
    try {
      var res = await UpravaAuth.apiFetch(
        "/projects/" + encodeURIComponent(linked.id) + "/economics",
        {
          method: "PATCH",
          body: JSON.stringify(body),
        }
      );
      if (res.status === 401) {
        showTokenGate(t("common.error401"));
        return;
      }
      if (!res.ok) {
        setBanner(await parseError(res), false);
        return;
      }
      setToast(t("initiatives.toast.economicsSaved"));
      await openDetail(state.detail.id);
    } catch (_) {
      setBanner(t("common.errorGeneric"), false);
    } finally {
      setMutating(false);
    }
  }

  async function bootApp() {
    populateCreateEnums();
    $("create-type").addEventListener("change", syncClientSourceVisibility);
    $("create-form").addEventListener("submit", doCreate);
    $("btn-assign-profile").addEventListener("click", doAssignProfile);
    $("btn-link-project").addEventListener("click", doLinkProject);
    $("cost-form").addEventListener("submit", doCost);
    $("economics-form").addEventListener("submit", doEconomics);

    $("token-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("token-input");
      var val = (input && input.value) || "";
      if (!val.trim()) return;
      UpravaAuth.setToken(val.trim());
      input.value = "";
      showApp();
      startLoaded();
    });

    window.addEventListener("uprava:unauthorized", function () {
      showTokenGate(t("common.error401"));
    });

    if (UpravaAuth.getToken()) {
      showApp();
      await startLoaded();
    } else {
      showTokenGate(null);
    }
  }

  async function startLoaded() {
    await loadProfiles();
    await loadProjects();
    await loadList();
  }

  document.addEventListener("DOMContentLoaded", function () {
    UpravaI18n.boot().then(bootApp);
  });
})();
