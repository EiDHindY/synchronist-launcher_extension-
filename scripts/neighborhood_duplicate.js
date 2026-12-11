/**
 * PriceLabs "Neighborhood Data" Hover Duplicate Button & Tab Opener
 *
 * Mounted on `*://app.pricelabs.co/pricing*` whenever `neighborhoodDuplicateEnabled`
 * is ON (default true). Why a floating overlay pill instead of mutating React's tab
 * DOM directly? PriceLabs renders the listing view with React — inserting child nodes
 * inside its tablist risks reconciliation errors or stripped buttons when tabs update.
 * Instead, this script:
 *   1. Listens via lightweight document-level `mouseover`/`focusin` delegation for
 *      interaction with the visible `"Neighborhood Data"` tab next to `"Calendar"`.
 *   2. Shows a floating `#synch-neighborhood-dup-wrap` `"Duplicate"` button directly
 *      above the tab, connected by a transparent hover bridge + 200ms close delay so
 *      moving the pointer upward from the tab to the button never flickers.
 *   3. Sends `{ action: "duplicate_neighborhood_data" }` to the background worker,
 *      which opens a new foreground tab to the right of Calendar and calls
 *      `activateNeighborhoodDataTab()` once the cloned tab finishes loading.
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.neighborhoodDuplicateInstalled) return;
  ns.neighborhoodDuplicateInstalled = true;

  const FEATURE_KEY = "neighborhoodDuplicateEnabled";
  const WRAPPER_ID = "synch-neighborhood-dup-wrap";
  const BTN_ID = "synch-neighborhood-dup-btn";
  const OVERLAY_ID = "synch-neighborhood-overlay";
  const TAB_STRIP_NEIGHBORS = ["calendar", "hotel data", "booking insights"];

  let featureEnabled = true;
  let hoveredTabEl = null;
  let hideTimer = null;
  let hideAnimTimer = null;
  let wrapperEl = null;
  let isLaunching = false;

  const normalizeText = (el) => ((el?.innerText ?? el?.textContent) || "").replace(/\s+/g, " ").trim().toLowerCase();

  /**
   * Checks whether `el` resides inside a PriceLabs listing tab strip by looking
   * for neighbor tab labels (`Calendar`, `Hotel Data`, `Booking Insights`) or
   * standard ARIA/Ant tablist semantics within up to 4 ancestor containers.
   */
  function isInsideListingTabStrip(el) {
    if (!el) return false;
    let cur = el.parentElement;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
      if (cur.matches?.('[role="tablist"], .ant-tabs-nav, .nav-tabs')) return true;
      const txt = normalizeText(cur);
      if (txt.length <= 260 && TAB_STRIP_NEIGHBORS.some((kw) => txt.includes(kw))) {
        return true;
      }
      cur = cur.parentElement;
    }
    return Boolean(el.matches?.('[role="tab"]'));
  }

  /** Returns true when `el` looks like the `"Neighborhood Data"` tab control. */
  function isNeighborhoodTabElement(el) {
    if (!el || el.nodeType !== 1 || el.closest?.("[data-synch-overlay]")) return false;
    if (normalizeText(el) !== "neighborhood data") return false;
    const isVisible = ns.dom?.isElementVisible ? ns.dom.isElementVisible(el) : true;
    if (!isVisible) return false;
    const rect = el.getBoundingClientRect();
    // Skip zero-sized stubs and avoid false positives on huge outer layout divs
    if (rect.width > 0 && (rect.width < 60 || rect.width > 340 || rect.height < 20 || rect.height > 75)) {
      return false;
    }
    return isInsideListingTabStrip(el);
  }

  /** Promotes an inner span/label inside the tab to the outer clickable tab box when sized tightly. */
  function resolveClickableTabContainer(el) {
    if (!el) return null;
    const outerTab = el.closest?.('[role="tab"], .ant-tabs-tab, li, button, a');
    if (outerTab && outerTab !== el && normalizeText(outerTab) === "neighborhood data") {
      const r = outerTab.getBoundingClientRect();
      if (r.width === 0 || (r.width <= 340 && r.height <= 75)) return outerTab;
    }
    return el;
  }

  /**
   * Finds the visible `"Neighborhood Data"` tab element anywhere in `root`.
   * Exported on `globalThis.__synch` for background activation and unit tests.
   */
  function findNeighborhoodTabInPage(root = document) {
    const scope = root || document;
    const candidates = Array.from(
      scope.querySelectorAll('[role="tab"], .ant-tabs-tab, a, button, li, div, span')
    ).filter(isNeighborhoodTabElement);
    if (candidates.length === 0) return null;

    // Prefer genuine tab controls first, then smaller tight boxes over outer wrappers
    candidates.sort((a, b) => {
      const aSem = a.matches?.('[role="tab"], a, button, .ant-tabs-tab') ? 0 : 1;
      const bSem = b.matches?.('[role="tab"], a, button, .ant-tabs-tab') ? 0 : 1;
      if (aSem !== bSem) return aSem - bSem;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return resolveClickableTabContainer(candidates[0]);
  }

  /** Resolves the Neighborhood Data tab enclosing `eventTarget` during hover/focus events. */
  function findHoveredNeighborhoodTab(eventTarget) {
    let cur = eventTarget;
    for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
      if (isNeighborhoodTabElement(cur)) return resolveClickableTabContainer(cur);
      cur = cur.parentElement;
    }
    return null;
  }

  /**
   * Returns a directly navigable HTTP(S) `href` on `tabEl` only when it points to a
   * real distinct URL (never empty, `#` fragments, `javascript:`, or the same URL).
   */
  function extractNavigableHref(tabEl) {
    if (!tabEl) return "";
    const anchor = tabEl.matches?.("a[href]") ? tabEl : tabEl.querySelector?.("a[href]");
    if (!anchor) return "";
    const rawHref = (anchor.getAttribute("href") || "").trim();
    if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref)) return "";
    try {
      const resolved = new URL(rawHref, window.location.href);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
      return resolved.href !== window.location.href ? resolved.href : "";
    } catch (_) {
      return "";
    }
  }

  /** Checks standard ARIA / Ant / Bootstrap active-tab indicators on `tabEl`. */
  function isNeighborhoodTabActive(tabEl) {
    if (!tabEl) return false;
    if (tabEl.getAttribute?.("aria-selected") === "true") return true;
    if (tabEl.getAttribute?.("aria-current") === "page") return true;
    if (tabEl.getAttribute?.("data-state") === "active") return true;
    const cls = typeof tabEl.className === "string" ? tabEl.className : (tabEl.getAttribute?.("class") || "");
    if (/(^|\s)(active|is-active|ant-tabs-tab-active)(\s|$)/.test(cls)) return true;
    return Boolean(tabEl.querySelector?.('[aria-selected="true"], .ant-tabs-tab-active, .active'));
  }

  /** Removes `#synch-neighborhood-dup-wrap` immediately and clears hover timers. */
  function hideDuplicateButtonNow() {
    clearTimeout(hideTimer);
    clearTimeout(hideAnimTimer);
    hideTimer = null;
    hideAnimTimer = null;
    hoveredTabEl = null;
    if (wrapperEl) {
      wrapperEl.remove();
      wrapperEl = null;
    }
  }

  /** Schedules button dismissal after a 200ms hover grace period across the gap. */
  function scheduleHideDuplicateButton() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideDuplicateButtonNow, 200);
  }

  /** Builds the floating obsidian-and-gold "Duplicate" hover button once per hover session. */
  function ensureButtonElement() {
    if (wrapperEl && wrapperEl.isConnected) return wrapperEl;

    const wrap = document.createElement("div");
    wrap.id = WRAPPER_ID;
    wrap.setAttribute("data-synch-overlay", "1");
    wrap.style.cssText = `
      position: fixed;
      z-index: 9999998;
      left: 0;
      top: 0;
      padding: 0 0 8px 0;
      margin: 0;
      pointer-events: auto;
    `;

    wrap.innerHTML = `
      <button type="button" id="${BTN_ID}" title="Open Neighborhood Data in a new tab" aria-label="Duplicate Neighborhood Data in a new tab" style="
        display: inline-flex;
        align-items: center;
        gap: 5px;
        background: #171614;
        color: #fafaf9;
        border: 1px solid rgba(232, 180, 127, 0.72);
        border-radius: 7px;
        padding: 5px 10px;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 11.5px;
        font-weight: 600;
        line-height: 1.2;
        letter-spacing: 0.01em;
        white-space: nowrap;
        cursor: pointer;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.36);
        transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, transform 120ms ease;
      ">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#e8b47f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
        <span data-synch-dup-label>Duplicate</span>
      </button>
    `;

    const btn = wrap.querySelector(`#${BTN_ID}`);
    btn.addEventListener("mouseenter", () => {
      clearTimeout(hideTimer);
      btn.style.backgroundColor = "#27231e";
      btn.style.borderColor = "#e8b47f";
      btn.style.color = "#f2c89b";
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.backgroundColor = "#171614";
      btn.style.borderColor = "rgba(232, 180, 127, 0.72)";
      btn.style.color = "#fafaf9";
      scheduleHideDuplicateButton();
    });
    wrap.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    wrap.addEventListener("mouseleave", scheduleHideDuplicateButton);

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      triggerNeighborhoodDuplicate();
    });

    (document.body || document.documentElement).appendChild(wrap);
    wrapperEl = wrap;
    return wrap;
  }

  /** Positions the floating Duplicate button centered cleanly above `tabEl` (flipping below if near viewport top). */
  function positionDuplicateButton(tabEl) {
    if (!tabEl || !wrapperEl) return;
    const tRect = tabEl.getBoundingClientRect();
    if (tRect.width <= 0 || tRect.height <= 0 || tRect.bottom < 0 || tRect.top > window.innerHeight) {
      hideDuplicateButtonNow();
      return;
    }

    const bRect = wrapperEl.getBoundingClientRect();
    const wrapW = bRect.width || 96;
    const wrapH = bRect.height || 34;
    const vw = window.innerWidth || 1280;
    const margin = 8;

    const centeredLeft = tRect.left + (tRect.width - wrapW) / 2;
    const clampedLeft = Math.max(margin, Math.min(vw - wrapW - margin, centeredLeft));

    // Default to floating above the tab; flip below only when top edge is clipped by the viewport
    const placeBelow = tRect.top < wrapH + 4;
    wrapperEl.style.padding = placeBelow ? "8px 0 0 0" : "0 0 8px 0";
    const topPos = placeBelow ? (tRect.bottom - 2) : (tRect.top - wrapH + 3);

    wrapperEl.style.left = `${Math.round(clampedLeft)}px`;
    wrapperEl.style.top = `${Math.round(Math.max(4, topPos))}px`;
  }

  /** Displays and positions the Duplicate pill above the hovered `tabEl`. */
  function showDuplicateButtonFor(tabEl) {
    if (!featureEnabled || !tabEl) return;
    clearTimeout(hideTimer);
    hoveredTabEl = tabEl;
    ensureButtonElement();
    positionDuplicateButton(tabEl);
  }

  /** Sends the duplicate request to the background service worker to open Neighborhood Data in a new foreground tab. */
  function triggerNeighborhoodDuplicate() {
    if (!featureEnabled || !chrome?.runtime?.id || isLaunching) return;
    isLaunching = true;
    const labelSpan = wrapperEl?.querySelector("[data-synch-dup-label]");
    if (labelSpan) labelSpan.textContent = "Opening...";

    const linkHref = extractNavigableHref(hoveredTabEl || findNeighborhoodTabInPage());
    const banner = ns.dom?.readPriceLabsBanner ? ns.dom.readPriceLabsBanner() : { email: "" };
    const payload = {
      action: "duplicate_neighborhood_data",
      currentUrl: window.location.href,
      linkHref,
      accountEmail: banner.email || ""
    };

    try {
      chrome.runtime.sendMessage(payload, () => {
        void chrome.runtime.lastError;
        setTimeout(() => {
          isLaunching = false;
          if (labelSpan && labelSpan.isConnected) labelSpan.textContent = "Duplicate";
          hideDuplicateButtonNow();
        }, 450);
      });
    } catch (_) {
      isLaunching = false;
      if (labelSpan && labelSpan.isConnected) labelSpan.textContent = "Duplicate";
    }
  }

  /**
   * Invoked inside the newly created foreground tab once PriceLabs finishes loading.
   * Waits for `"Neighborhood Data"` to render, activates it cleanly, and verifies
   * the switch without mutating the original Calendar tab.
   */
  async function activateNeighborhoodDataTab() {
    const { createOverlay, waitForCondition, simulateFullClick, sleep } = ns.dom;
    const { overlay, setStatus } = createOverlay({
      id: OVERLAY_ID,
      title: "Synchronest · Neighborhood Data",
      initialMsg: "Opening Neighborhood Data tab...",
      borderColor: "rgba(232, 180, 127, 0.6)",
      titleColor: "#e8b47f",
      dismissible: true,
      onRetry: () => activateNeighborhoodDataTab()
    });

    const ready = await waitForCondition(() => {
      const url = window.location.href || "";
      if (url.includes("sign_in") || url.includes("login")) return { status: "needs_login" };
      const bodyLow = (document.body?.innerText || "").toLowerCase();
      if (bodyLow.includes("no listings to show") || bodyLow.includes("no listings match the applied filters")) {
        return { status: "no_listings" };
      }
      const tabEl = findNeighborhoodTabInPage();
      return tabEl ? { status: "tab_ready", tabEl } : null;
    }, { timeoutMs: 20000, pollMs: 220 });

    if (!ready) {
      setStatus("Could not find Neighborhood Data tab. Click Retry or switch manually.", true);
      return { status: "not_found" };
    }
    if (ready.status === "needs_login") {
      setStatus("Please log in to PriceLabs first, then click Retry.", true);
      return { status: "needs_login" };
    }
    if (ready.status === "no_listings") {
      setStatus("Wrong PriceLabs account active — restoring client account...");
      return { status: "no_listings" };
    }

    const clickTabOnce = (tabEl) => {
      tabEl.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      simulateFullClick(tabEl);
      const innerBtn = tabEl.querySelector?.("a, button");
      if (innerBtn && innerBtn !== tabEl) simulateFullClick(innerBtn);
    };

    if (!isNeighborhoodTabActive(ready.tabEl)) {
      clickTabOnce(ready.tabEl);
      const switched = await waitForCondition(() => {
        const liveTab = findNeighborhoodTabInPage();
        return liveTab && isNeighborhoodTabActive(liveTab) ? liveTab : null;
      }, { timeoutMs: 1800, pollMs: 120 });

      // React tabs hydrated late on initial load can swallow the first synthetic click; retry once cleanly
      if (!switched) {
        const retryTab = findNeighborhoodTabInPage();
        if (retryTab && !isNeighborhoodTabActive(retryTab)) {
          clickTabOnce(retryTab);
          await sleep(250);
        }
      }
    }

    setStatus("Opened Neighborhood Data in this tab.");
    setTimeout(() => overlay?.remove(), 2200);
    return { status: "opened" };
  }

  // Sync feature flag state live from chrome.storage.local
  try {
    chrome.storage?.local?.get?.([FEATURE_KEY], (res) => {
      featureEnabled = res?.[FEATURE_KEY] !== false;
      if (!featureEnabled) hideDuplicateButtonNow();
    });
    chrome.storage?.onChanged?.addListener?.((changes, areaName) => {
      if (areaName === "local" && changes[FEATURE_KEY]) {
        featureEnabled = changes[FEATURE_KEY].newValue !== false;
        if (!featureEnabled) hideDuplicateButtonNow();
      }
    });
  } catch (_) {}

  // Lightweight delegated hover & keyboard-focus listeners (no idle polling or React DOM mutation)
  document.addEventListener("mouseover", (e) => {
    if (!featureEnabled) return;
    if (wrapperEl && wrapperEl.contains(e.target)) {
      clearTimeout(hideTimer);
      return;
    }
    const tabEl = findHoveredNeighborhoodTab(e.target);
    if (tabEl) {
      showDuplicateButtonFor(tabEl);
    } else if (hoveredTabEl) {
      scheduleHideDuplicateButton();
    }
  }, true);

  document.addEventListener("focusin", (e) => {
    if (!featureEnabled) return;
    const tabEl = findHoveredNeighborhoodTab(e.target);
    if (tabEl) showDuplicateButtonFor(tabEl);
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideDuplicateButtonNow();
  }, true);

  window.addEventListener("scroll", () => {
    if (hoveredTabEl && wrapperEl) positionDuplicateButton(hoveredTabEl);
  }, true);

  window.addEventListener("resize", () => {
    if (hoveredTabEl && wrapperEl) positionDuplicateButton(hoveredTabEl);
  });

  ns.findNeighborhoodTabInPage = findNeighborhoodTabInPage;
  ns.extractNavigableHref = extractNavigableHref;
  ns.isNeighborhoodTabActive = isNeighborhoodTabActive;
  ns.activateNeighborhoodDataTab = activateNeighborhoodDataTab;
})();
