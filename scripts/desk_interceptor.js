/**
 * Pacing Desk Link Interceptor (`desk.synchronest.com`)
 *
 * Declared at `run_at: document_start` on `*://desk.synchronest.com/*`.
 * Intercepts left/middle clicks on outbound PriceLabs listing links (`listings=...`)
 * whenever `deskAutoSwitchEnabled` is ON:
 *   - Reads the top `REPORT` bar to determine which client filter is active
 *   - If `"All accounts"` / `"Synchronest"` (unfiltered by client) is active,
 *     blocks navigation, highlights the `REPORT` pill, and anchors a "Select Client First"
 *     tooltip next to the clicked arrow so the user picks a client before opening PriceLabs
 *   - Otherwise passes URL, `#sn-account` hash, Report client name, and row subtitle
 *     to `bg/desk_router.js` (`open_desk_listing`) to auto-switch PriceLabs accounts
 */
(() => {
  if (window.__synchDeskInterceptorInstalled) return;
  window.__synchDeskInterceptorInstalled = true;

  let autoSwitchEnabled = true;
  try {
    chrome.storage.local.get(["deskAutoSwitchEnabled"], (res) => {
      autoSwitchEnabled = res?.deskAutoSwitchEnabled !== false;
    });
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes.deskAutoSwitchEnabled) {
        autoSwitchEnabled = changes.deskAutoSwitchEnabled.newValue !== false;
      }
    });
  } catch (_) {}

  /**
   * Parses the client name out of the Desk `REPORT` summary pill while ignoring
   * generic scopes (`All accounts`, `Synchronest`, date ranges, and item counts).
   */
  const parseReportPillText = (rawFull) => {
    const full = (rawFull || "").replace(/\s+/g, " ").trim();
    if (!full || full.includes("Reset to all accounts")) return "";
    const withoutPrefix = full.replace(/^report\b[\s·:|–-]*/i, "").trim();
    const parts = withoutPrefix.split(/\s*·\s*/).map((p) => p.trim()).filter(Boolean);
    const ignoreRe = /^(all accounts|all properties|all groups|all listings|all tags|custom|select report|synchronest|\d+\s+(?:accounts?|groups?|listings?|tags?))$/i;
    const datePartRe = /^(pacing window:|next\s+\d+|last\s+\d+|this month\b|ytd\b|\w{3}\s+\d{1,2},\s+\d{4})/i;
    for (const part of parts) {
      if (datePartRe.test(part) || /\b\d{4}\s*-\s*\w{3}\s+\d{1,2},\s+\d{4}/.test(part)) break;
      if (!ignoreRe.test(part)) return part;
    }
    return "";
  };

  /** Inspects the top `REPORT` header element to detect active client name or unfiltered `"All accounts"` state. */
  const getReportFilterState = () => {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, null);
    let bestPill = null;
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt) continue;
      const isReportLabel = /^report$/i.test(txt);
      const isDateLabel = /(pacing window:|next\s+\d+|last\s+\d+|this month:|ytd:)/i.test(txt);
      if (!isReportLabel && !isDateLabel) continue;

      let cur = node.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        const full = (cur.innerText || cur.textContent || "").replace(/\s+/g, " ").trim();
        if (/^report\b/i.test(full) && full.length <= 220 && !full.includes("Reset to all accounts")) {
          const rect = cur.getBoundingClientRect();
          if (rect.top < 260 && rect.width >= 150 && rect.height >= 20 && rect.height <= 75) {
            const parsed = parseReportPillText(full);
            if (parsed) {
              return { pillEl: cur, fullText: full, clientName: parsed, isAllAccountsUnfiltered: false };
            }
            if (!bestPill) bestPill = { el: cur, fullText: full };
          }
        }
        cur = cur.parentElement;
      }
    }

    if (!bestPill) {
      return { pillEl: null, fullText: "", clientName: "", isAllAccountsUnfiltered: false };
    }
    return {
      pillEl: bestPill.el,
      fullText: bestPill.fullText,
      clientName: "",
      isAllAccountsUnfiltered: true
    };
  };

  let activeTooltip = null;
  let tooltipTimer = null;
  let pillHighlightRestore = null;
  let pillHighlightTimer = null;
  let outsideDismissHandler = null;
  let keyDismissHandler = null;

  const dismissAllAccountsTooltip = () => {
    clearTimeout(tooltipTimer);
    tooltipTimer = null;
    if (outsideDismissHandler) {
      document.removeEventListener("pointerdown", outsideDismissHandler, true);
      outsideDismissHandler = null;
    }
    if (keyDismissHandler) {
      document.removeEventListener("keydown", keyDismissHandler, true);
      keyDismissHandler = null;
    }
    if (activeTooltip) {
      activeTooltip.remove();
      activeTooltip = null;
    }
  };

  const highlightReportPill = (pillEl) => {
    clearTimeout(pillHighlightTimer);
    pillHighlightTimer = null;
    if (pillHighlightRestore) {
      pillHighlightRestore();
      pillHighlightRestore = null;
    }
    if (!pillEl || !pillEl.style) return;

    const prevOutline = pillEl.style.outline;
    const prevOffset = pillEl.style.outlineOffset;
    const prevShadow = pillEl.style.boxShadow;
    const prevTransition = pillEl.style.transition;

    pillEl.style.transition = "box-shadow 0.2s ease, outline-color 0.2s ease";
    pillEl.style.outline = "2px solid #e8b47f";
    pillEl.style.outlineOffset = "2px";
    pillEl.style.boxShadow = "0 0 0 5px rgba(232, 180, 127, 0.24)";

    pillHighlightRestore = () => {
      pillEl.style.outline = prevOutline;
      pillEl.style.outlineOffset = prevOffset;
      pillEl.style.boxShadow = prevShadow;
      pillEl.style.transition = prevTransition;
    };

    pillHighlightTimer = setTimeout(() => {
      if (pillHighlightRestore) {
        pillHighlightRestore();
        pillHighlightRestore = null;
      }
      pillHighlightTimer = null;
    }, 2600);
  };

  /** Anchors a dismissible warning tooltip beside `anchor` when no client filter is active. */
  const showAllAccountsTooltip = (anchor, pillEl) => {
    dismissAllAccountsTooltip();
    highlightReportPill(pillEl);

    const tip = document.createElement("div");
    tip.id = "synch-all-accounts-tooltip";
    tip.setAttribute("role", "status");
    tip.style.cssText = `
      position: fixed;
      z-index: 9999999;
      background: #171614;
      color: #fafaf9;
      border: 1px solid rgba(232, 180, 127, 0.6);
      border-radius: 9px;
      padding: 10px 12px;
      width: 278px;
      max-width: calc(100vw - 24px);
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12px;
      line-height: 1.4;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.68);
      display: flex;
      align-items: flex-start;
      gap: 9px;
      pointer-events: auto;
      visibility: hidden;
    `;
    tip.innerHTML = `
      <span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;background:#fafaf9;color:#141210;font-weight:800;font-size:11px;flex-shrink:0;margin-top:1px;">S</span>
      <div style="flex:1;min-width:0;">
        <div style="color:#e8b47f;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:2px;">Select Client First</div>
        <div style="color:#e7e2da;font-size:12px;">No specific client is selected in the <strong>Report</strong> filter. Pick a client from the <strong>Account</strong> / <strong>Tag</strong> dropdowns above before opening PriceLabs.</div>
      </div>
      <button type="button" data-synch-tip-close aria-label="Dismiss tooltip" style="background:transparent;border:none;color:#a8a095;font-size:15px;line-height:1;cursor:pointer;padding:0 2px;flex-shrink:0;">&times;</button>
    `;

    (document.body || document.documentElement).appendChild(tip);
    activeTooltip = tip;

    const aRect = anchor.getBoundingClientRect();
    const tRect = tip.getBoundingClientRect();
    const tipW = tRect.width || 278;
    const tipH = tRect.height || 88;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const margin = 10;

    let left = aRect.right + 10;
    if (left + tipW + margin > vw) {
      left = Math.max(margin, aRect.left - tipW - 10);
    }
    if (left + tipW + margin > vw) {
      left = Math.max(margin, vw - tipW - margin);
    }

    let top = aRect.top - 10;
    if (top + tipH + margin > vh) {
      top = Math.max(margin, vh - tipH - margin);
    }
    if (top < margin) top = margin;

    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    tip.style.visibility = "visible";

    tip.querySelector("[data-synch-tip-close]")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      dismissAllAccountsTooltip();
    });

    outsideDismissHandler = (ev) => {
      if (tip.contains(ev.target)) return;
      dismissAllAccountsTooltip();
    };
    keyDismissHandler = (ev) => {
      if (ev.key === "Escape") dismissAllAccountsTooltip();
    };
    setTimeout(() => {
      if (activeTooltip !== tip) return;
      document.addEventListener("pointerdown", outsideDismissHandler, true);
      document.addEventListener("keydown", keyDismissHandler, true);
    }, 0);

    tooltipTimer = setTimeout(dismissAllAccountsTooltip, 4500);
  };

  /** Reads listing title & subtitle (often client/PM name) from the clicked table cell/row. */
  const extractRowContext = (anchor) => {
    let cell = anchor.closest("td, th, [role='cell'], [role='gridcell']");
    if (!cell) {
      let cur = anchor.parentElement;
      for (let d = 0; d < 5 && cur && cur !== document.body; d++) {
        const lines = (cur.innerText || "").trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length >= 2 && lines.length <= 8 && !/^(month|revpar|revenue)/i.test(lines[0])) {
          cell = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!cell) cell = anchor.closest("tr, [role='row']") || anchor.parentElement;
    }
    if (!cell) return { rowListingName: "", rowSubtitle: "" };
    const rawLines = (cell.innerText || cell.textContent || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^(month|revpar|revenue|occupancy)/i.test(l));
    return { rowListingName: rawLines[0] || "", rowSubtitle: rawLines[1] || "" };
  };

  const buildPayload = (anchor, reportClientName = "") => {
    const rawUrl = anchor.href;
    let snAccountId = "";
    let cleanUrl = rawUrl;
    let listingId = "";
    try {
      const u = new URL(rawUrl);
      const match = (u.hash || "").match(/sn-account=([^&]+)/i);
      snAccountId = match ? decodeURIComponent(match[1]).trim() : "";
      if (/^#?sn-account=/i.test(u.hash || "")) u.hash = "";
      cleanUrl = u.toString();
      listingId = u.searchParams.get("listings") || "";
    } catch (_) {}
    return {
      rawUrl,
      cleanUrl,
      snAccountId,
      listingId,
      reportClientName,
      ...extractRowContext(anchor)
    };
  };

  const findPriceLabsListingAnchor = (target) => {
    const anchor = target?.closest?.('a[href*="app.pricelabs.co"]');
    if (!anchor || !anchor.href) return null;
    if (!anchor.href.includes("/pricing") && !anchor.href.includes("listings=")) return null;
    return anchor;
  };

  /** Captures left/middle clicks on PriceLabs listing arrows and routes through `bg/desk_router.js`. */
  const onPointerActivate = (e) => {
    if (!chrome?.runtime?.id || !autoSwitchEnabled) return;
    if (e.type === "click" && e.button !== 0) return;
    if (e.type === "auxclick" && e.button !== 1) return;

    const anchor = findPriceLabsListingAnchor(e.target);
    if (!anchor) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();

    const reportState = getReportFilterState();
    if (reportState.isAllAccountsUnfiltered) {
      showAllAccountsTooltip(anchor, reportState.pillEl);
      return;
    }

    dismissAllAccountsTooltip();
    const payload = buildPayload(anchor, reportState.clientName);
    const openInBackground = e.type === "auxclick" || e.ctrlKey || e.metaKey || e.shiftKey;

    try {
      chrome.runtime.sendMessage({ action: "open_desk_listing", ...payload, openInBackground }, (resp) => {
        if (chrome.runtime.lastError || !resp?.handled) {
          window.open(payload.rawUrl, "_blank", "noopener");
        }
      });
    } catch (_) {
      window.open(payload.rawUrl, "_blank", "noopener");
    }
  };

  const onPreContext = (e) => {
    if (!chrome?.runtime?.id || !autoSwitchEnabled) return;
    const anchor = findPriceLabsListingAnchor(e.target);
    if (!anchor) return;
    const reportState = getReportFilterState();
    try {
      chrome.runtime.sendMessage({ action: "remember_desk_context", ...buildPayload(anchor, reportState.clientName) }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  };

  document.addEventListener("click", onPointerActivate, true);
  document.addEventListener("auxclick", onPointerActivate, true);
  document.addEventListener("contextmenu", onPreContext, true);

  const ns = (globalThis.__synch = globalThis.__synch || {});
  ns.parseReportPillText = parseReportPillText;
  ns.getReportFilterState = getReportFilterState;
})();
