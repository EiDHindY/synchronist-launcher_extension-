/**
 * PriceLabs Full Account Scanner (Client Sync Engine)
 *
 * Executed inside a dedicated tab controlled by `bg/roster.js` when the user
 * clicks "Update Clients":
 *   1. `scanExpertsAndSwitchMaster`: Scrapes all Expert account tiles/emails
 *      from `app.pricelabs.co/pl_experts_dashboard` and clicks the Master account
 *      (`admin@synchronest.com`) to enter the Master workspace.
 *   2. `scanMasterTags`: Verifies the active account is Master, dismisses any
 *      modal popups, opens the Listing Filters drawer -> Tags multi-select, and
 *      virtual-scrolls the entire dropdown to collect every custom tag so `bg/roster.js`
 *      can separate real Master client names from property/PMS codes.
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.plSyncLoaded) return;
  ns.plSyncLoaded = true;

  const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  const IGNORE_UI_STRINGS = new Set([
    "select all", "unselect all", "clear", "search", "no data", "loading", "loading...", "tags", ""
  ]);

  /** Returns true when PriceLabs redirected to a sign-in or login screen. */
  function isLoginUrl(url = window.location.href || "") {
    return url.includes("sign_in") || url.includes("login");
  }

  /**
   * Walks text nodes on the RM Partners dashboard to extract all Expert account
   * names and emails while locating the Synchronest Master account tile for switching.
   */
  function collectExpertsFromDom(masterEmailLower) {
    const seenEmails = new Map();
    let masterCard = null;
    let masterEmailEl = null;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const raw = (node.nodeValue || "").trim();
      const match = raw.match(EMAIL_REGEX);
      if (!match) continue;

      const email = match[0].toLowerCase();
      const p = node.parentElement;
      if (!p || p.closest("header, nav, [data-synch-overlay]")) continue;

      let tile = null;
      let cur = p;
      while (cur && cur !== document.body) {
        const r = cur.getBoundingClientRect();
        const txt = cur.innerText || "";
        const emailCount = (txt.match(new RegExp(EMAIL_REGEX.source, "g")) || []).length;
        if (emailCount > 1) break;
        if (r.width > 120 && r.width < 700 && r.height >= 35 && r.height <= 230) tile = cur;
        cur = cur.parentElement;
      }
      if (!tile) continue;

      const lines = (tile.innerText || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().includes(email) && !l.toLowerCase().startsWith("last viewed"));
      const clientName = lines[0] || email.split("@")[0];

      if (email === masterEmailLower) {
        masterCard = tile;
        masterEmailEl = p;
        continue;
      }

      if (!seenEmails.has(email)) {
        seenEmails.set(email, { name: clientName, email, accountType: "expert" });
      }
    }

    return { experts: Array.from(seenEmails.values()), masterCard, masterEmailEl };
  }

  ns.scanExpertsAndSwitchMaster = async function scanExpertsAndSwitchMaster(masterEmail) {
    const { createOverlay, simulateFullClick, waitForCondition, sleep } = ns.dom;
    const { setStatus } = createOverlay({
      id: "synch-sync-overlay",
      title: "Synchronest · Client Sync",
      initialMsg: "Step 1/4: Loading RM Partners dashboard...",
      borderColor: "#d4a373",
      titleColor: "#d4a373",
      dismissible: true,
      onRetry: () => ns.scanExpertsAndSwitchMaster(masterEmail)
    });

    if (isLoginUrl()) {
      setStatus("Please log in to PriceLabs first.", true);
      return { needsLogin: true };
    }

    const ready = await waitForCondition(() => {
      if (isLoginUrl()) return { needsLogin: true };
      const bodyText = document.body?.innerText || "";
      if (bodyText.includes("@") && (bodyText.includes("RM Partners") || document.querySelector('input[placeholder*="Search" i]'))) {
        return { ok: true };
      }
      return null;
    }, { timeoutMs: 12000, pollMs: 300 });

    if (ready?.needsLogin) return { needsLogin: true };

    setStatus("Step 1/4: Scrolling & collecting all Expert accounts...");
    window.scrollTo(0, document.body.scrollHeight);
    await sleep(400);
    window.scrollTo(0, 0);
    await sleep(200);

    const { experts, masterCard, masterEmailEl } = collectExpertsFromDom(masterEmail.toLowerCase());
    setStatus(`Step 2/4: Found ${experts.length} Experts! Switching into ${masterEmail}...`);

    if (masterCard) {
      masterCard.style.outline = "2px solid #10b981";
      simulateFullClick(masterCard);
      const clickableChild = masterCard.querySelector('a, button, [role="button"]');
      if (clickableChild && clickableChild !== masterCard) simulateFullClick(clickableChild);
      if (masterEmailEl && masterEmailEl !== masterCard) simulateFullClick(masterEmailEl);
      return { success: true, experts, switchedToMaster: true };
    }

    return { success: true, experts, switchedToMaster: false };
  };

  /** Locates the main Pricing Dashboard "Filters" toolbar button (ignoring Quick Filters). */
  function findFiltersButton() {
    return Array.from(document.querySelectorAll("button")).find((b) => {
      const t = (b.innerText || "").trim().toLowerCase();
      return t.includes("filters") && !t.includes("quick");
    }) || null;
  }

  /** Polls until the Pricing Dashboard finishes switching into `masterEmail` or reports wrongAccount/needsLogin. */
  async function waitForMasterDashboard(masterEmail, setStatus) {
    const { sleep } = ns.dom;
    const masterLower = masterEmail.toLowerCase();
    for (let i = 0; i < 80; i++) {
      if (isLoginUrl()) return { needsLogin: true };
      const bodyText = (document.body?.innerText || "").toLowerCase();
      if (bodyText.includes(masterLower) && findFiltersButton()) {
        return { verified: true };
      }
      if (bodyText.includes("you are currently logged into the account") && !bodyText.includes(masterLower) && i > 12) {
        setStatus(`Not switched to ${masterEmail} yet — retrying switch...`);
        return { wrongAccount: true };
      }
      if (i % 6 === 3) setStatus(`Step 3/4: Waiting for ${masterEmail} Pricing Dashboard... (${Math.round((i * 300) / 1000)}s)`);
      await sleep(300);
    }
    return { reason: `Pricing Dashboard for ${masterEmail} did not finish loading.` };
  }

  /** Dismisses notice modals and opens the Listing Filters drawer, waiting for options to hydrate. */
  async function openFiltersDrawer(setStatus) {
    const { simulateClick, dismissPriceLabsNoticeModals, sleep } = ns.dom;
    if (dismissPriceLabsNoticeModals(true)) {
      setStatus("Step 4/4: Dismissed PriceLabs notice modal...");
      await sleep(400);
    }

    setStatus("Step 4/4: Opening Filters drawer on Pricing Dashboard...");
    const filterBtn = findFiltersButton();
    simulateClick(filterBtn);

    let drawer = null;
    for (let i = 0; i < 35; i++) {
      await sleep(220);
      if (i > 0 && i % 6 === 0) { dismissPriceLabsNoticeModals(true); simulateClick(filterBtn); }
      drawer = Array.from(document.querySelectorAll("div, aside, section, .ant-drawer, .ant-drawer-content")).find((el) => {
        if (el === document.body || el.closest("[data-synch-overlay]")) return false;
        const t = el.innerText || "";
        const r = el.getBoundingClientRect();
        return (t.includes("Filter Listings") || t.includes("Filter by Custom Criteria")) &&
               (t.includes("Apply Filter") || t.includes("Clear Filter")) &&
               r.width > 200 && r.width < window.innerWidth * 0.9 && r.height > 200;
      });
      if (drawer) break;
    }

    if (!drawer) return null;

    for (let w = 0; w < 60; w++) {
      const dt = (drawer.innerText || "").trim();
      if (!dt.toLowerCase().includes("loading") && (dt.includes("Select") || dt.includes("Tags") || dt.toLowerCase().includes("add filter"))) break;
      if (w % 4 === 1) setStatus("Step 4/4: Waiting for Filters drawer options to load...");
      await sleep(250);
    }
    return drawer;
  }

  function findTagsValueSelect(drawer) {
    const { findTextElements } = ns.dom;
    const multi = Array.from(drawer.querySelectorAll(".ant-select-multiple")).find((s) =>
      ((s.closest(".ant-row") || s.parentElement?.parentElement)?.innerText || "").includes("Tags")
    );
    if (multi) return multi;

    for (const lbl of findTextElements(drawer, "Tags", true)) {
      const lRect = lbl.getBoundingClientRect();
      let row = lbl.parentElement;
      while (row && row !== drawer) {
        const rRect = row.getBoundingClientRect();
        if (rRect.width > 250 && rRect.height >= 26 && rRect.height <= 140 && !(row.innerText || "").includes("Filter by Custom Criteria")) {
          const rightBoxes = Array.from(row.querySelectorAll("*")).filter((el) => {
            if (el === lbl || el.contains(lbl) || lbl.contains(el)) return false;
            const t = (el.innerText || "").trim();
            if (t === "Tags" || t.startsWith("Include ")) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 35;
            return sameBand && r.left >= lRect.right - 5 && r.width > 120 && r.height >= 24 && r.height <= 90;
          });
          if (rightBoxes.length > 0) {
            rightBoxes.sort((a, b) => {
              const ra = a.getBoundingClientRect();
              const rb = b.getBoundingClientRect();
              if (Math.abs(rb.left - ra.left) > 40) return rb.left - ra.left;
              return rb.width - ra.width;
            });
            return rightBoxes[0].querySelector(".ant-select-selector") || rightBoxes[0];
          }
        }
        row = row.parentElement;
      }
    }
    return null;
  }

  async function locateOrAddTagsSelector(drawer, setStatus) {
    const { findTextElements, simulateClick, sleep } = ns.dom;
    let tagsMultiSelect = findTagsValueSelect(drawer);
    if (tagsMultiSelect) return tagsMultiSelect;

    const findSelectBoxInDrawer = () => {
      const antSel = Array.from(drawer.querySelectorAll(".ant-select")).find((s) => (s.innerText || "").trim().toLowerCase().startsWith("select"));
      if (antSel) return antSel.querySelector(".ant-select-selector") || antSel;
      const selTxt = findTextElements(drawer, "Select", true)[0];
      if (!selTxt) return null;
      let best = null;
      let cur = selTxt;
      while (cur && cur !== drawer) {
        if ((cur.innerText || "").includes("Filter by Custom Criteria")) break;
        const r = cur.getBoundingClientRect();
        if (r.width >= 100 && r.width <= 450 && r.height >= 26 && r.height <= 68) best = cur;
        cur = cur.parentElement;
      }
      return best || selTxt.parentElement;
    };

    const findCriteriaTagsOption = () => {
      const menus = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden), [role="listbox"], div, ul')).filter((el) => {
        if (el.closest("[data-synch-overlay], table, thead")) return false;
        const t = el.innerText || "";
        if (!t.includes("Tags") || (!t.includes("Property Name") && !t.includes("Listings") && !t.includes("Group"))) return false;
        const r = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return r.width >= 120 && r.width <= 460 && r.height >= 80 && r.height <= 650 && style.display !== "none" && style.visibility !== "hidden";
      });
      if (menus.length === 0) return null;
      menus.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const searchScope = menus[0];
      const opts = Array.from(searchScope.querySelectorAll('.ant-select-item-option, [role="option"], .ant-select-item, li, div, span')).filter((opt) => {
        const r = opt.getBoundingClientRect();
        return (opt.innerText || "").trim() === "Tags" && r.height >= 16 && r.height <= 55 && r.width >= 60;
      });
      if (opts.length > 0) {
        opts.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
        return opts[0];
      }
      return findTextElements(searchScope, "Tags", true)[0] || null;
    };

    setStatus("Step 4/4: Looking for Tags filter in drawer...");
    let selectBox = findSelectBoxInDrawer();
    if (!selectBox) {
      const addFilterEl = Array.from(drawer.querySelectorAll("button, a, span, div")).find((el) => {
        const t = (el.innerText || "").trim().toLowerCase();
        const r = el.getBoundingClientRect();
        return (t === "+ add filter" || t === "add filter") && r.height > 12 && r.height < 60 && r.width < 250;
      });
      if (addFilterEl) {
        simulateClick(addFilterEl);
        await sleep(450);
        selectBox = findSelectBoxInDrawer();
      }
    }

    if (selectBox) {
      setStatus("Step 4/4: Opening filter criteria dropdown...");
      const selTxtEl = findTextElements(selectBox, "Select", true)[0];
      const sr = selectBox.getBoundingClientRect();
      const clickTargets = [
        selectBox,
        selTxtEl,
        document.elementFromPoint(sr.right - 16, sr.top + sr.height * 0.5),
        document.elementFromPoint(sr.left + sr.width * 0.5, sr.top + sr.height * 0.5)
      ].filter(Boolean);
      let tagsOpt = null;
      for (const target of clickTargets) {
        simulateClick(target);
        for (let t = 0; t < 6; t++) {
          await sleep(150);
          tagsOpt = findCriteriaTagsOption();
          if (tagsOpt) break;
        }
        if (tagsOpt) break;
      }
      if (tagsOpt) {
        setStatus("Step 4/4: Selecting 'Tags' filter criteria...");
        simulateClick(tagsOpt);
        for (let w = 0; w < 24; w++) {
          await sleep(250);
          tagsMultiSelect = findTagsValueSelect(drawer);
          if (tagsMultiSelect) break;
        }
      }
    }
    return tagsMultiSelect;
  }

  async function openTagsDropdown(drawer, tagsMultiSelect) {
    const { simulateClick, sleep } = ns.dom;
    simulateClick(tagsMultiSelect.querySelector(".ant-select-selector") || tagsMultiSelect);

    const findDropdownEl = () => {
      const antDrop = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden), [role="listbox"]')).find((d) => {
        const r = d.getBoundingClientRect();
        return r.height > 50 && r.width > 100 && window.getComputedStyle(d).display !== "none";
      });
      if (antDrop) return antDrop;
      const searchInp = Array.from(document.querySelectorAll("input")).find((inp) => {
        const r = inp.getBoundingClientRect();
        const ph = (inp.getAttribute("placeholder") || "").toLowerCase();
        return r.width > 50 && r.height > 15 && window.getComputedStyle(inp).display !== "none" && (ph.includes("search") || inp.type === "search");
      });
      if (!searchInp) return null;
      let p = searchInp.parentElement;
      let best = null;
      while (p && p !== document.body && p !== drawer && p !== tagsMultiSelect && !p.contains(tagsMultiSelect)) {
        const t = p.innerText || "";
        if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) break;
        const r = p.getBoundingClientRect();
        if (r.height >= 90 && r.width >= 150 && r.width <= 800) best = p;
        p = p.parentElement;
      }
      return best;
    };

    let activeDropdown = null;
    for (let i = 0; i < 12; i++) {
      await sleep(150);
      activeDropdown = findDropdownEl();
      if (activeDropdown) break;
    }

    if (!activeDropdown) {
      const bRect = tagsMultiSelect.getBoundingClientRect();
      const hit = document.elementFromPoint(bRect.left + bRect.width * 0.55, bRect.top + bRect.height * 0.5);
      if (hit) simulateClick(hit);
      for (let i = 0; i < 12; i++) {
        await sleep(150);
        activeDropdown = findDropdownEl();
        if (activeDropdown) break;
      }
    }

    if (activeDropdown) {
      for (let w = 0; w < 20; w++) {
        const dt = (activeDropdown.innerText || "").toLowerCase();
        const hasItems = activeDropdown.querySelectorAll('input[type="checkbox"], [role="option"], .ant-select-item-option, label').length > 0;
        if (!dt.includes("loading") && hasItems) break;
        await sleep(250);
      }
    }
    return activeDropdown;
  }

  async function scrollAndCollectTags(activeDropdown, setStatus) {
    const { sleep } = ns.dom;
    const collected = new Set();

    const collectVisible = () => {
      const options = Array.from(activeDropdown.querySelectorAll('.ant-select-item-option, .ant-select-item, .ant-checkbox-wrapper, [role="option"], label, li'));
      if (options.length === 0) {
        for (const c of activeDropdown.querySelectorAll('input[type="checkbox"], [role="checkbox"]')) {
          if (c.parentElement?.parentElement) options.push(c.parentElement.parentElement);
        }
      }
      for (const opt of options) {
        const r = opt.getBoundingClientRect();
        if (r.height <= 0 || r.width <= 0) continue;
        const firstLine = (opt.innerText || opt.textContent || "").trim().split(/\r?\n/)[0].trim();
        if (firstLine && !IGNORE_UI_STRINGS.has(firstLine.toLowerCase())) collected.add(firstLine);
      }
    };

    const scroller = activeDropdown.querySelector(".rc-virtual-list-holder") ||
                     Array.from(activeDropdown.querySelectorAll("div, ul")).find((el) => el.scrollHeight > el.clientHeight + 20) ||
                     activeDropdown;

    collectVisible();
    setStatus(`Step 4/4: Scanning Master tags (${collected.size} found)...`);

    if (scroller && scroller.scrollHeight > scroller.clientHeight + 10) {
      scroller.scrollTop = 0;
      await sleep(150);
      let lastTop = -1;
      let unchangedCount = 0;
      for (let step = 0; step < 250; step++) {
        collectVisible();
        if (step % 3 === 0) setStatus(`Step 4/4: Scanning Master tags (${collected.size} found)...`);
        const maxTop = scroller.scrollHeight - scroller.clientHeight;
        if (scroller.scrollTop >= maxTop - 2) break;
        const delta = Math.max(140, Math.floor(scroller.clientHeight * 0.7));
        scroller.scrollTop = Math.min(maxTop, scroller.scrollTop + delta);
        await sleep(120);
        if (scroller.scrollTop === lastTop) {
          unchangedCount++;
          if (unchangedCount >= 3) break;
        } else {
          unchangedCount = 0;
          lastTop = scroller.scrollTop;
        }
      }
      collectVisible();
    }

    return Array.from(collected);
  }

  ns.scanMasterTags = async function scanMasterTags(masterEmail, expertCount = 0) {
    const { createOverlay, sleep } = ns.dom;
    const { setStatus } = createOverlay({
      id: "synch-sync-overlay",
      title: "Synchronest · Client Sync",
      initialMsg: `Step 3/4: Loading ${masterEmail} Pricing Dashboard...`,
      borderColor: "#d4a373",
      titleColor: "#d4a373",
      dismissible: true,
      onRetry: () => ns.scanMasterTags(masterEmail, expertCount)
    });

    const dashState = await waitForMasterDashboard(masterEmail, setStatus);
    if (dashState.needsLogin) {
      setStatus("Please log in to PriceLabs first.", true);
      return { needsLogin: true };
    }
    if (dashState.wrongAccount) return { success: false, wrongAccount: true };
    if (!dashState.verified) {
      setStatus(dashState.reason, true);
      return { success: false, reason: dashState.reason };
    }

    const drawer = await openFiltersDrawer(setStatus);
    if (!drawer) {
      const reason = "Could not open Pricing Filters drawer to scan Master tags.";
      setStatus(reason, true);
      return { success: false, reason };
    }

    const tagsMultiSelect = await locateOrAddTagsSelector(drawer, setStatus);
    if (!tagsMultiSelect) {
      const preview = (drawer.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140);
      const reason = `Could not locate Tags selector inside ${masterEmail} Filters drawer. Drawer text: [${preview}]`;
      setStatus(reason, true);
      return { success: false, reason };
    }

    setStatus("Step 4/4: Opening Master Tags dropdown...");
    const activeDropdown = await openTagsDropdown(drawer, tagsMultiSelect);
    if (!activeDropdown) {
      const reason = "Tags dropdown did not open inside Filters drawer.";
      setStatus(reason, true);
      return { success: false, reason };
    }

    const tags = await scrollAndCollectTags(activeDropdown, setStatus);
    setStatus(`Synced ${expertCount} Experts + ${tags.length} Master tags. Opening Clients tab...`);
    await sleep(1100);
    return { success: true, tags };
  };
})();
