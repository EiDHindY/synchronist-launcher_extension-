/**
 * Unified PriceLabs RM Partners Account Switcher & Listing/Session Inspectors
 *
 * Injected onto `app.pricelabs.co/pl_experts_dashboard` and `/pricing` pages to:
 *   - Search for a client account tile by email or name and click into it
 *   - Read the currently signed-in account UID & email from PriceLabs' top banner
 *   - Detect whether a listing URL loaded cleanly (`"loaded"`), hit the
 *     shared-session mismatch screen (`"no_listings"`), or requires login (`"needs_login"`)
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.plSwitchLoaded) return;
  ns.plSwitchLoaded = true;

  /**
   * Searches RM Partners for `targetEmail` (falling back to `targetName`), clicks
   * the matching account card, and redirects to `finalDestination`. Supports
   * `fastFailMs` when probing candidate accounts during Desk Auto-Switch recovery.
   */
  ns.runPriceLabsSwitch = function runPriceLabsSwitch(targetEmail, targetName, finalDestination, opts = {}) {
    const { fastFailMs = 0 } = opts || {};
    const { createOverlay, typeIntoInput, simulateFullClick, readPriceLabsBanner } = ns.dom;
    const cleanEmail = (targetEmail || "").toLowerCase().trim();
    const cleanName = (targetName || "").toLowerCase().trim();
    const searchTerm = cleanEmail || (targetName || "").trim();

    const { overlay, setStatus } = createOverlay({
      id: "synchronest-status-overlay",
      title: "Synchronest · Switching",
      initialMsg: `Searching for ${targetName || targetEmail}...`,
      borderColor: "rgba(212, 163, 115, 0.55)",
      titleColor: "#d4a373",
      dismissible: true,
      onRetry: () => ns.runPriceLabsSwitch(targetEmail, targetName, finalDestination, opts)
    });

    return new Promise((resolve) => {
      let cardsReadyAt = null;
      let attempts = 0;
      const maxAttempts = 60;

      const timer = setInterval(() => {
        attempts++;
        const url = window.location.href || "";
        if (url.includes("sign_in") || url.includes("login")) {
          clearInterval(timer);
          setStatus("Please log in to PriceLabs first.", true);
          resolve({ success: false, reason: "needs_login" });
          return;
        }

        const bodyText = document.body?.innerText || "";
        const cardsLoaded = bodyText.includes("@") || cardsReadyAt !== null;
        const searchInput = document.querySelector('input[placeholder*="Search" i], input[type="search"], input[type="text"]');

        if (searchInput && (!fastFailMs || cardsLoaded || attempts > 8)) {
          if (cardsReadyAt === null && bodyText.includes("@")) {
            cardsReadyAt = Date.now();
          }
          if (searchInput.value !== searchTerm) {
            setStatus(`Searching: ${targetName || searchTerm}`);
            typeIntoInput(searchInput, searchTerm, { emitKeys: true });
            if (cardsReadyAt === null) cardsReadyAt = Date.now();
          }

          const matches = Array.from(document.querySelectorAll("div, a, tr, li, button")).filter((el) => {
            if (el.closest("[data-synch-overlay]")) return false;
            const text = (el.innerText || el.textContent || "").toLowerCase();
            const matched = cleanEmail ? text.includes(cleanEmail) : (cleanName && text.includes(cleanName));
            return matched && text.length < 250 && el.offsetHeight > 20 && el.offsetWidth > 40;
          });

          if (matches.length > 0) {
            clearInterval(timer);

            let cardContainer = null;
            for (const m of matches) {
              let p = m;
              while (p && p !== document.body) {
                const isTile = p.classList.contains("ant-card") ||
                               p.getAttribute("role") === "button" ||
                               (p.offsetWidth > 150 && p.offsetWidth < 650 && p.offsetHeight > 35 && p.offsetHeight < 220);
                if (isTile) {
                  cardContainer = p;
                  break;
                }
                p = p.parentElement;
              }
              if (cardContainer) break;
            }

            if (!cardContainer) {
              matches.sort((a, b) => (a.innerText?.length || 999) - (b.innerText?.length || 999));
              cardContainer = matches[0];
            }

            setStatus(`Found ${targetName || searchTerm}! Switching...`);
            cardContainer.style.outline = "2px solid #10b981";

            setTimeout(() => {
              cardContainer.scrollIntoView({ behavior: "smooth", block: "center" });
              simulateFullClick(cardContainer);
              const clickableChild = cardContainer.querySelector('a, button, [role="button"]');
              if (clickableChild && clickableChild !== cardContainer) simulateFullClick(clickableChild);
              if (matches[0] && matches[0] !== cardContainer) simulateFullClick(matches[0]);

              setStatus("Account selected! Redirecting...");
              resolve({ success: true });

              let redirected = false;
              const navWatcher = setInterval(() => {
                if (!window.location.href.includes("pl_experts_dashboard")) {
                  clearInterval(navWatcher);
                  redirected = true;
                  window.location.href = finalDestination;
                }
              }, 150);

              setTimeout(() => {
                clearInterval(navWatcher);
                if (!redirected) {
                  redirected = true;
                  window.location.href = finalDestination;
                }
              }, 1800);
            }, 350);
            return;
          }

          if (fastFailMs > 0 && cardsReadyAt !== null && (Date.now() - cardsReadyAt) >= fastFailMs) {
            clearInterval(timer);
            resolve({ success: false, reason: "not_found" });
            return;
          }
        }

        if (attempts >= maxAttempts) {
          clearInterval(timer);
          setStatus(`Could not find ${searchTerm}. Please select card manually.`, true);
          resolve({ success: false, reason: "timeout" });
        }
      }, 200);
    });
  };

  /** Reads active PriceLabs account UID & email via shared `ns.dom.readPriceLabsBanner`. */
  ns.readPriceLabsSession = function readPriceLabsSession() {
    return ns.dom.readPriceLabsBanner();
  };

  /**
   * Polls a newly navigated PriceLabs listing tab until it either displays
   * listing pricing controls (`"loaded"`), confirms two consecutive ticks of
   * `"No Listings To Show"` (`"no_listings"`), or redirects to login (`"needs_login"`).
   */
  ns.inspectPriceLabsListingState = function inspectPriceLabsListingState(listingId) {
    const { readPriceLabsBanner } = ns.dom;
    return new Promise((resolve) => {
      let ticks = 0;
      let noListingsStreak = 0;
      const maxTicks = 48;
      const timer = setInterval(() => {
        ticks++;
        const url = window.location.href || "";
        if (url.includes("sign_in") || url.includes("login")) {
          clearInterval(timer);
          resolve({ status: "needs_login", banner: readPriceLabsBanner() });
          return;
        }

        const bodyLow = (document.body?.innerText || "").toLowerCase();
        const banner = readPriceLabsBanner();

        if (bodyLow.includes("no listings to show") || bodyLow.includes("no listings match the applied filters")) {
          noListingsStreak++;
          if (noListingsStreak >= 2) {
            clearInterval(timer);
            resolve({ status: "no_listings", banner });
          }
          return;
        }
        noListingsStreak = 0;

        const hasCalendarOrListing =
          bodyLow.includes("configure prices") ||
          bodyLow.includes("help me choose a base price") ||
          bodyLow.includes("review prices") ||
          (listingId && bodyLow.includes(listingId.toLowerCase())) ||
          /showing\s+[1-9]\d*\//.test(bodyLow);

        if (hasCalendarOrListing) {
          clearInterval(timer);
          resolve({ status: "loaded", banner });
          return;
        }

        if (ticks >= maxTicks) {
          clearInterval(timer);
          resolve({ status: "timeout", banner });
        }
      }, 250);
    });
  };
})();
