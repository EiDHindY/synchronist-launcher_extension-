/**
 * PriceLabs Pricing Dashboard "Review Prices" Session Guard
 *
 * Injected on `*://app.pricelabs.co/pricing*` (`run_at: document_idle`).
 * Why this exists: PriceLabs shares a single active client session cookie across
 * all open browser tabs. When an operator clicks "Review Prices" on Tab A after
 * another tab switched PriceLabs to a different client, Tab A's new listing tab
 * would otherwise open with "No Listings To Show". Recording the email shown on
 * Tab A's banner lets `bg/desk_router.js` detect and recover the expected client.
 */
(() => {
  if (window.__synchPriceLabsTrackerInstalled) return;
  window.__synchPriceLabsTrackerInstalled = true;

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

  /** Reads the signed-in PriceLabs email from the top banner unless listings already failed to load. */
  const readCurrentBannerEmail = () => {
    const bodyText = document.body?.innerText || "";
    if (/no listings to show/i.test(bodyText)) return "";
    const banner = globalThis.__synch?.dom?.readPriceLabsBanner?.();
    if (banner?.email) return banner.email;
    const fb = bodyText.match(/with email\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    return fb ? fb[1].trim().toLowerCase() : "";
  };

  /** Captures left/middle clicks on listing links / Review Prices buttons to record source account context. */
  const recordOnListingClick = (e) => {
    if (!chrome?.runtime?.id || !autoSwitchEnabled) return;
    const btn = e.target?.closest?.('button, a, [role="button"]');
    if (!btn) return;
    const text = (btn.innerText || btn.textContent || "").trim().toLowerCase();
    const href = btn.getAttribute("href") || btn.href || "";
    if (!text.includes("review prices") && !href.includes("listings=")) return;

    const email = readCurrentBannerEmail();
    if (!email) return;
    try {
      chrome.runtime.sendMessage({ action: "remember_pricelabs_tab_account", email }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  };

  document.addEventListener("click", recordOnListingClick, true);
  document.addEventListener("auxclick", recordOnListingClick, true);
})();
