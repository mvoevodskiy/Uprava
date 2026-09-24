/**
 * Owner Tool Gateway client — POST /v1/gateway/execute (D-09 / D-12).
 * New UUID idempotency_key on every call; apiFetch only for transport auth.
 */
(function (global) {
  "use strict";

  function t(key, vars) {
    return UpravaI18n.t(key, vars);
  }

  function newIdempotencyKey() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  /**
   * Execute a Gateway tool. Always generates a fresh idempotency_key (D-12).
   * @returns {Promise<Response>}
   */
  async function gatewayExecute(tool_id, payload) {
    return UpravaAuth.apiFetch("/v1/gateway/execute", {
      method: "POST",
      body: JSON.stringify({
        tool_id: tool_id,
        payload: payload || {},
        idempotency_key: newIdempotencyKey(),
      }),
    });
  }

  /**
   * Normalize Gateway HTTP + body into a UI-friendly object.
   */
  async function parseGatewayResponse(res) {
    var httpStatus = res.status;
    var body = null;
    try {
      body = await res.json();
    } catch (_) {
      body = null;
    }

    if (httpStatus === 401) {
      return { httpStatus: httpStatus, status: "unauthorized", body: body };
    }

    if (httpStatus === 410) {
      return { httpStatus: httpStatus, status: "error410", body: body };
    }

    // 4xx: detail may be nested GatewayResult (409 conflict, 400 missing key, …)
    if (
      httpStatus >= 400 &&
      httpStatus < 500 &&
      body &&
      body.detail &&
      typeof body.detail === "object" &&
      !Array.isArray(body.detail)
    ) {
      body = body.detail;
    }

    var status =
      body && typeof body.status === "string" ? body.status : null;

    if (!status) {
      if (httpStatus >= 500 || httpStatus === 0) {
        return { httpStatus: httpStatus, status: "error", body: body };
      }
      if (httpStatus >= 400) {
        return {
          httpStatus: httpStatus,
          status: "error",
          body: body,
          message:
            body && typeof body.detail === "string"
              ? body.detail
              : body && body.message
                ? body.message
                : null,
        };
      }
      return { httpStatus: httpStatus, status: "error", body: body };
    }

    return {
      httpStatus: httpStatus,
      status: status,
      tool_id: body.tool_id,
      result: body.result || null,
      approval_id: body.approval_id || null,
      code: body.code || null,
      message: body.message || null,
      body: body,
    };
  }

  /**
   * Render GatewayBanner into el. Returns true if a non-ok status was handled.
   */
  function showGatewayBanner(el, parsed, options) {
    var opts = options || {};
    if (!el) return false;
    el.hidden = true;
    el.textContent = "";
    el.className = "error-banner gateway-banner";

    if (!parsed || parsed.status === "ok") {
      return false;
    }

    if (parsed.status === "unauthorized") {
      return false;
    }

    el.hidden = false;
    el.setAttribute("aria-live", "polite");

    var msg;
    if (parsed.status === "deny") {
      if (parsed.code === "validation" || parsed.code === "not_found") {
        msg =
          parsed.message && String(parsed.message).length < 400
            ? String(parsed.message)
            : t("common.errorGeneric");
        el.appendChild(document.createTextNode(msg));
      } else if (
        parsed.code &&
        String(parsed.code).indexOf("ceo_chat.") === 0 &&
        parsed.message
      ) {
        /* CEO Chat fail-closed codes — show real reason, not "change token" */
        el.appendChild(document.createTextNode(String(parsed.message)));
      } else {
        msg = t("gateway.deny");
        el.appendChild(document.createTextNode(msg));
        _appendChangeToken(el, opts.onChangeToken);
      }
      return true;
    }

    if (parsed.status === "approval_required") {
      el.className = "error-banner gateway-banner gateway-banner-warning";
      el.appendChild(document.createTextNode(t("gateway.approvalRequired") + " "));
      var link = document.createElement("a");
      var aid = parsed.approval_id ? String(parsed.approval_id) : "";
      link.href = "/ui/approvals.html?id=" + encodeURIComponent(aid);
      link.textContent = t("gateway.openApproval");
      el.appendChild(link);
      return true;
    }

    if (parsed.status === "not_implemented") {
      el.appendChild(document.createTextNode(t("gateway.notImplemented")));
      return true;
    }

    if (parsed.status === "conflict") {
      el.appendChild(document.createTextNode(t("gateway.conflict")));
      _appendReload(el, opts.onReload);
      return true;
    }

    if (parsed.status === "in_progress") {
      el.appendChild(document.createTextNode(t("gateway.inProgress")));
      _appendReload(el, opts.onReload);
      return true;
    }

    if (parsed.status === "error410") {
      el.appendChild(document.createTextNode(t("gateway.error410")));
      return true;
    }

    msg =
      parsed.message && String(parsed.message).length < 400
        ? String(parsed.message)
        : opts.fallbackMessage || t("gateway.errorGeneric");
    el.appendChild(document.createTextNode(msg));
    if (opts.onReload) _appendReload(el, opts.onReload);
    return true;
  }

  function _appendReload(el, onReload) {
    if (!onReload) return;
    el.appendChild(document.createTextNode(" "));
    var a = document.createElement("a");
    a.href = "#";
    a.textContent = t("common.reload");
    a.addEventListener("click", function (e) {
      e.preventDefault();
      onReload();
    });
    el.appendChild(a);
  }

  function _appendChangeToken(el, onChangeToken) {
    if (typeof onChangeToken !== "function") return;
    el.appendChild(document.createTextNode(" "));
    var a = document.createElement("a");
    a.href = "#";
    a.textContent = t("gateway.changeToken");
    a.addEventListener("click", function (e) {
      e.preventDefault();
      onChangeToken();
    });
    el.appendChild(a);
  }

  /**
   * Call tool via map key or raw tool_id; parse + banner.
   * @returns {Promise<{ok:boolean, result?:object, parsed?:object}>}
   */
  async function callTool(toolIdOrKey, payload, bannerOptions) {
    var map = global.UpravaToolMap || {};
    var toolId = map[toolIdOrKey] || toolIdOrKey;
    var res = await gatewayExecute(toolId, payload || {});
    var parsed = await parseGatewayResponse(res);

    if (parsed.status === "unauthorized") {
      return { ok: false, unauthorized: true, parsed: parsed };
    }

    if (parsed.status === "ok") {
      if (bannerOptions && bannerOptions.el) {
        bannerOptions.el.hidden = true;
        bannerOptions.el.textContent = "";
      }
      return { ok: true, result: parsed.result || {}, parsed: parsed };
    }

    if (bannerOptions && bannerOptions.el) {
      showGatewayBanner(bannerOptions.el, parsed, {
        onReload: bannerOptions.onReload,
        onChangeToken: bannerOptions.onChangeToken,
        fallbackMessage: bannerOptions.fallbackMessage,
      });
    }
    return { ok: false, parsed: parsed };
  }

  global.UpravaGateway = {
    gatewayExecute: gatewayExecute,
    execute: gatewayExecute,
    newIdempotencyKey: newIdempotencyKey,
    parseGatewayResponse: parseGatewayResponse,
    showGatewayBanner: showGatewayBanner,
    callTool: callTool,
  };
})(window);
