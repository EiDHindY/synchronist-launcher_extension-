/**
 * Shared Popup DOM Helpers, Inline SVG Icons, Status Banner Manager,
 * Theme Switcher & Accessible Toggletip / Hover-Hint Polyfill.
 */

export const ICONS = {
  info: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  success: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
  error: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  refresh: `<svg class="btn-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>`,
  trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
  users: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
};

/** Escapes HTML special characters before interpolating user/scraped strings into `innerHTML`. */
export function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** Formats an ISO timestamp string cleanly in the user's locale. */
export function formatRelativeDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Creates a `showStatus(msg, type, durationMs)` helper controlling the popup alert banner. */
export function createStatusManager(statusBanner) {
  let statusTimeoutId = null;
  return function showStatus(message, type = "info", durationMs = 4500) {
    if (statusTimeoutId) {
      clearTimeout(statusTimeoutId);
      statusTimeoutId = null;
    }
    const icon = ICONS[type] || ICONS.info;
    statusBanner.innerHTML = `${icon}<span>${escapeHtml(message)}</span>`;
    statusBanner.className = `status-banner ${type}`;
    statusBanner.classList.remove("hidden");

    if (durationMs > 0) {
      statusTimeoutId = setTimeout(() => {
        statusBanner.classList.add("hidden");
      }, durationMs);
    }
  };
}

/** Wires the header Light/Dark toggle button using `localStorage` and OS `prefers-color-scheme`. */
export function initThemeSwitcher(themeToggleBtn, colorSchemeMeta) {
  const darkMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

  const applyStoredSchemeToMeta = () => {
    let saved = null;
    try { saved = localStorage.getItem("color-scheme"); } catch (_) {}
    if (colorSchemeMeta) {
      colorSchemeMeta.content = (saved === "light" || saved === "dark") ? saved : "light dark";
    }
  };

  themeToggleBtn.addEventListener("click", () => {
    const systemScheme = darkMediaQuery.matches ? "dark" : "light";
    let stored = null;
    try { stored = localStorage.getItem("color-scheme"); } catch (_) {}
    const currentRendered = (stored === "light" || stored === "dark") ? stored : systemScheme;
    const target = currentRendered === "dark" ? "light" : "dark";

    try {
      if (target === systemScheme) {
        localStorage.removeItem("color-scheme");
        if (colorSchemeMeta) colorSchemeMeta.content = "light dark";
      } else {
        localStorage.setItem("color-scheme", target);
        if (colorSchemeMeta) colorSchemeMeta.content = target;
      }
    } catch (_) {
      if (colorSchemeMeta) colorSchemeMeta.content = target;
    }
  });

  window.addEventListener("storage", (e) => {
    if (e.key === "color-scheme") applyStoredSchemeToMeta();
  });
  darkMediaQuery.addEventListener("change", applyStoredSchemeToMeta);
}

/**
 * Initializes header/toolbar popover hints (`interestfor` + `popover="hint"`)
 * with hover/focus polyfill support when the browser lacks Chromium's native Interest Invokers.
 */
export function initHeaderTooltips() {
  const supportsInterestFor = "interestForElement" in HTMLButtonElement.prototype;
  const probe = document.createElement("div");
  probe.popover = "hint";
  const supportsHint = probe.popover === "hint";
  const ownedToggletips = new Map();

  if (!supportsHint) {
    document.addEventListener("beforetoggle", (e) => {
      const target = e.target;
      const hasInvoker = target?.id && document.querySelector(`[popovertarget="${CSS.escape(target.id)}"]`);
      if (e.newState === "open" && target.getAttribute("popover") === "hint" && hasInvoker) {
        target.popover = "auto";
      }
    }, true);
  }

  document.addEventListener("toggle", (e) => {
    const id = e.target?.id;
    if (!id || !ownedToggletips.has(id)) return;
    const isOpen = e.newState === "open";
    ownedToggletips.get(id).forEach((trig) => trig.setAttribute("aria-expanded", String(isOpen)));
  }, true);

  document.querySelectorAll("[interestfor]").forEach((trigger) => {
    const targetId = trigger.getAttribute("interestfor");
    const tip = targetId ? document.getElementById(targetId) : null;
    if (!tip || tip.getAttribute("popover") !== "hint") return;
    if (!tip.hasAttribute("role")) tip.setAttribute("role", "tooltip");

    const isToggletip = trigger.getAttribute("popovertarget") === targetId;
    if (isToggletip) {
      if (!trigger.hasAttribute("aria-expanded")) {
        trigger.setAttribute("aria-expanded", String(tip.matches(":popover-open")));
      }
      if (!ownedToggletips.has(targetId)) ownedToggletips.set(targetId, []);
      ownedToggletips.get(targetId).push(trigger);
    } else if (!trigger.hasAttribute("aria-describedby")) {
      trigger.setAttribute("aria-describedby", targetId);
    }

    if (!supportsInterestFor && typeof tip.showPopover === "function") {
      if (!supportsHint) tip.setAttribute("popover", "auto");
      let showTimer = null;
      let hideTimer = null;

      const showTip = () => {
        clearTimeout(hideTimer);
        clearTimeout(showTimer);
        showTimer = setTimeout(() => {
          try { tip.showPopover({ source: trigger }); }
          catch (_) { try { tip.showPopover(); } catch (_) {} }
        }, 160);
      };
      const hideTipSoon = () => {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          try { if (tip.matches(":popover-open")) tip.hidePopover(); } catch (_) {}
        }, 120);
      };

      trigger.addEventListener("mouseenter", showTip);
      trigger.addEventListener("focusin", showTip);
      trigger.addEventListener("mouseleave", hideTipSoon);
      trigger.addEventListener("focusout", hideTipSoon);
      tip.addEventListener("mouseenter", () => clearTimeout(hideTimer));
      tip.addEventListener("mouseleave", hideTipSoon);
    }
  });
}
