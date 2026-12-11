/**
 * Shared Page DOM Helpers & Synchronest HUD Overlay Utility
 *
 * Injected on PriceLabs (`app.pricelabs.co`) and Pacing Desk (`desk.synchronest.com`)
 * pages so every automation script shares one battle-tested toolkit for:
 * - Visibility checks (`isElementVisible`)
 * - React-safe synthetic clicks & controlled input typing (`simulateClick`, `typeIntoInput`)
 * - Overlay status banners with inline Retry / Dismiss actions (`createOverlay`)
 * - Reactive DOM waits (`waitForCondition`)
 * - PriceLabs session banner parsing & modal dismissal (`readPriceLabsBanner`, `dismissPriceLabsNoticeModals`)
 * - Ordered search query generation (`buildSearchQueries`)
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.dom) return;

  const LOGO_SVG = `<svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#fafaf9"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#141210" stroke-width="2.6" stroke-linecap="round"/></svg>`;

  /** Returns `true` when `el` has rendered dimensions and is not hidden by CSS. */
  function isElementVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  /** Dispatches pointer + mouse + native `.click()` events for dropdowns/menus that listen on pointerdown. */
  function simulateClick(el) {
    if (!el) return;
    el.focus?.();
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    el.click?.();
  }

  /** Dispatches mouse + click events + native `.click()` without synthetic pointerdown. */
  function simulateFullClick(el) {
    if (!el) return;
    el.focus?.();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    el.click?.();
  }

  /**
   * Writes `text` into a controlled React `<input>` using the native prototype setter
   * and resets React's internal `_valueTracker` so `onChange`/`onInput` handlers fire reliably.
   */
  function typeIntoInput(input, text, { emitKeys = true } = {}) {
    if (!input) return;
    input.focus();
    const prevValue = input.value;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, text);
    else input.value = text;

    // Reset React's hidden value tracker so setting the same value still fires React change detection
    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === text ? "__synch_force__" : prevValue);
    }

    try {
      input.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        data: text,
        inputType: text ? "insertText" : "deleteContentBackward"
      }));
    } catch (_) {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));

    if (emitKeys) {
      const lastKey = text ? text.slice(-1) : "Backspace";
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: lastKey }));
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: lastKey }));
    }
  }

  /** Walks visible text nodes inside `root` matching `needle` while skipping Synchronest overlays. */
  function findTextElements(root, needle, exact = false, excludeSelector = "[data-synch-overlay]") {
    if (!root || !needle) return [];
    const lowNeedle = needle.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const seen = new Set();
    const matches = [];
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt) continue;
      const lowTxt = txt.toLowerCase();
      if (exact ? lowTxt === lowNeedle : lowTxt.includes(lowNeedle)) {
        const el = node.parentElement;
        if (!el || (excludeSelector && el.closest(excludeSelector))) continue;
        if (!seen.has(el) && isElementVisible(el)) {
          seen.add(el);
          matches.push(el);
        }
      }
    }
    return matches;
  }

  /**
   * Creates or reuses a floating fixed-position Synchronest status HUD in the
   * top-right corner of the active web page, with optional Retry + Dismiss controls.
   */
  function createOverlay({
    id,
    title,
    initialMsg = "",
    borderColor = "rgba(232, 180, 127, 0.55)",
    titleColor = "#e8b47f",
    dismissible = false,
    onRetry = null
  }) {
    let overlay = document.getElementById(id);
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = id;
      overlay.setAttribute("data-synch-overlay", "1");
      overlay.style.cssText = `
        position: fixed;
        top: 20px;
        right: 24px;
        background: #171614;
        color: #fafaf9;
        border: 1px solid ${borderColor};
        border-radius: 8px;
        padding: 10px 14px;
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12.5px;
        box-shadow: 0 12px 28px rgba(0,0,0,0.68);
        z-index: 9999999;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: 440px;
      `;
      const showClose = dismissible || typeof onRetry === "function";
      overlay.innerHTML = `
        ${LOGO_SVG}
        <div style="flex:1;min-width:0;">
          <strong data-synch-title style="color: ${titleColor}; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;"></strong>
          <span data-synch-msg style="font-size: 12px; color: #fafaf9;"></span>
        </div>
        <button type="button" data-synch-retry title="Retry" style="display:none;align-items:center;gap:4px;background:rgba(232,180,127,0.14);border:1px solid rgba(232,180,127,0.55);color:#e8b47f;font-size:11px;font-weight:600;line-height:1;border-radius:6px;cursor:pointer;padding:6px 10px;flex-shrink:0;">Retry</button>
        ${showClose ? '<button type="button" data-synch-close title="Dismiss" style="background:transparent;border:none;color:#c7c0b7;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;display:none;flex-shrink:0;">&times;</button>' : ""}
      `;
      const titleEl = overlay.querySelector("[data-synch-title]");
      if (titleEl) titleEl.textContent = title;
      (document.body || document.documentElement).appendChild(overlay);
      overlay.querySelector("[data-synch-close]")?.addEventListener("click", () => overlay?.remove());
      overlay.querySelector("[data-synch-retry]")?.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const fn = overlay._synchRetryFn;
        if (typeof fn !== "function") return;
        overlay._synchSetStatus?.("Retrying...", false);
        fn();
      });
    }

    overlay._synchRetryFn = typeof onRetry === "function" ? onRetry : null;
    const msgEl = overlay.querySelector("[data-synch-msg]");
    const closeBtn = overlay.querySelector("[data-synch-close]");
    const retryBtn = overlay.querySelector("[data-synch-retry]");

    const setStatus = (msg, isError = false) => {
      if (msgEl) {
        msgEl.textContent = msg;
        msgEl.style.color = isError ? "#fca5a5" : "#fafaf9";
      }
      if (retryBtn) {
        retryBtn.style.display = (isError && typeof overlay._synchRetryFn === "function") ? "inline-flex" : "none";
      }
      if (closeBtn) closeBtn.style.display = isError ? "inline-block" : "none";
      overlay.style.borderColor = isError ? "rgba(248, 113, 113, 0.75)" : borderColor;
    };

    overlay._synchSetStatus = setStatus;
    if (initialMsg) setStatus(initialMsg, false);

    const setRetryHandler = (fn) => {
      overlay._synchRetryFn = typeof fn === "function" ? fn : null;
    };

    return { overlay, setStatus, setRetryHandler };
  }

  /**
   * Resolves as soon as `predicate()` returns a truthy value, reacting immediately
   * via `MutationObserver` with a lightweight poll fallback for layout/URL changes.
   */
  function waitForCondition(predicate, { timeoutMs = 12000, pollMs = 200, root = null } = {}) {
    return new Promise((resolve) => {
      try {
        const immediate = predicate();
        if (immediate) {
          resolve(immediate);
          return;
        }
      } catch (_) {}

      let settled = false;
      let observer = null;
      let pollId = null;
      let timeoutId = null;

      const finish = (val) => {
        if (settled) return;
        settled = true;
        observer?.disconnect();
        if (pollId) clearInterval(pollId);
        if (timeoutId) clearTimeout(timeoutId);
        resolve(val);
      };

      const check = () => {
        try {
          const val = predicate();
          if (val) finish(val);
        } catch (_) {}
      };

      const targetNode = root || document.body || document.documentElement;
      if (targetNode && typeof MutationObserver !== "undefined") {
        observer = new MutationObserver(check);
        observer.observe(targetNode, { childList: true, subtree: true, attributes: true });
      }
      pollId = setInterval(check, pollMs);
      timeoutId = setTimeout(() => finish(null), timeoutMs);
    });
  }

  /**
   * Reads the currently signed-in PriceLabs account UID and email from the top
   * banner (`"You are currently logged into the account (UID: ...) with email ..."`).
   */
  function readPriceLabsBanner() {
    const bodyText = document.body?.innerText || "";
    const m = bodyText.match(/logged into the account\s*\(\s*UID\s*:\s*([^)]+)\)\s*with email\s*([^\s\n]+)/i);
    if (m) {
      return { uid: m[1].trim(), email: m[2].trim().toLowerCase() };
    }
    const fb = bodyText.match(/with email\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    return { uid: "", email: fb ? fb[1].trim().toLowerCase() : "" };
  }

  /**
   * Dismisses blocking PriceLabs announcement or reconnection modals without
   * closing Listing Filter drawers. Shared by Multi-Calendar and Sync scanners.
   *
   * @param {boolean} [sendEscape=false] - Dispatch Escape key after clicking modal close controls
   * @returns {boolean} True if at least one notice modal close button was clicked
   */
  function dismissPriceLabsNoticeModals(sendEscape = false) {
    let dismissed = false;
    const modals = Array.from(document.querySelectorAll('.ant-modal, [role="dialog"], div')).filter((el) => {
      if (el.closest("[data-synch-overlay]")) return false;
      const t = el.innerText || "";
      if (t.includes("Filter Listings") || t.includes("Filter by Custom Criteria")) return false;
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const looksLikeNotice =
        t.includes("Reconnection Required") ||
        t.includes("Welcome Back") ||
        el.matches('.ant-modal, [role="dialog"]');
      return looksLikeNotice && r.width > 200 && r.width < 900 && r.height > 100 && r.height < 600;
    });

    for (const m of modals) {
      const mr = m.getBoundingClientRect();
      const closeBtn = m.querySelector('.ant-modal-close, button[aria-label="Close" i], [aria-label="close" i], [class*="close" i]') ||
                       Array.from(m.querySelectorAll("button, span, svg")).find((b) => {
                         const br = b.getBoundingClientRect();
                         const txt = (b.innerText || b.textContent || "").trim();
                         const topRight = br.width > 0 && br.width <= 48 && br.height <= 48 &&
                                          br.top < mr.top + 75 && br.right > mr.right - 75;
                         return topRight && (txt === "" || txt === "×" || txt === "✕" || txt.toLowerCase() === "x");
                       });
      if (closeBtn) {
        simulateClick(closeBtn);
        dismissed = true;
      }
    }
    if (dismissed && sendEscape) {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    }
    return dismissed;
  }

  /** Builds ordered search queries: full name -> last name -> first name -> email prefix. */
  function buildSearchQueries(name, email = "") {
    const queries = [];
    if (name && name.trim().length > 0) {
      const cleanName = name.trim();
      queries.push(cleanName);
      const parts = cleanName.split(/\s+/).filter((w) => w.length >= 3);
      if (parts.length > 1) {
        queries.push(parts[parts.length - 1]);
        queries.push(parts[0]);
      }
    }
    if (email && email.includes("@") && email.toLowerCase() !== "admin@synchronest.com") {
      const emailUser = email.split("@")[0].trim();
      if (emailUser.length >= 3 && !queries.includes(emailUser)) queries.push(emailUser);
    }
    return queries;
  }

  /** Promisified `setTimeout` delay helper. */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  ns.dom = {
    isElementVisible,
    simulateClick,
    simulateFullClick,
    typeIntoInput,
    findTextElements,
    createOverlay,
    waitForCondition,
    readPriceLabsBanner,
    dismissPriceLabsNoticeModals,
    buildSearchQueries,
    sleep
  };
})();
