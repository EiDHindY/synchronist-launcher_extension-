/**
 * Pacing Desk (`desk.synchronest.com`) Automated Report Filterer
 *
 * Launched on Tab 3 of the 3-tab Pacing workflow (`Pricing Dashboard` ->
 * `Report Builder` -> `Pacing Desk`):
 *   - Waits for the Pacing Desk header control bar to hydrate
 *   - Opens the Report filter popover and resets prior filters if not at "All"
 *   - Selects the client in `ACCOUNT` (Expert only) and `TAG` (`"synchronest"`
 *     case-variants for Expert, or client's custom tag for Master), then clicks `Done`
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.pacingDeskLoaded) return;
  ns.pacingDeskLoaded = true;

  /** Filters the active Pacing Desk report for an Expert or Master client. */
  ns.runPacingDeskFilter = async function runPacingDeskFilter(targetName, accountType, targetTag) {
    const { isElementVisible, simulateClick, typeIntoInput, findTextElements, createOverlay, waitForCondition, buildSearchQueries, sleep } = ns.dom;
    const isMaster = accountType === "master";
    const resolvedTag = isMaster ? (targetTag || targetName || "").trim() : "synchronest";
    const resolvedAccount = isMaster ? "" : (targetName || "").trim();

    const { overlay, setStatus } = createOverlay({
      id: "synch-desk-overlay",
      title: "Synchronest · Pacing Desk",
      initialMsg: "Waiting for Pacing Desk report to load...",
      dismissible: true,
      onRetry: () => ns.runPacingDeskFilter(targetName, accountType, targetTag)
    });

    /** Locates the floating Report filter configuration popover container. */
    const findPopover = () => {
      const candidates = Array.from(document.querySelectorAll('div, section, form, [role="dialog"], [role="region"]')).filter((el) => {
        if (el === document.body || el === document.documentElement || el.closest("[data-synch-overlay]")) return false;
        const t = el.innerText || el.textContent || "";
        if (!t.includes("ACCOUNT") || !t.includes("TAG") || !t.includes("Done")) return false;
        if (!t.includes("Reset to all accounts") && !t.includes("STAY DATES")) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 360 && r.height >= 120 && isElementVisible(el);
      });
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      return candidates[0];
    };

    /** Finds the header Report pill button that toggles the filter popover. */
    const findHeaderReportTrigger = () => {
      const matches = findTextElements(document.body || document, "Pacing window:", false);
      const candidates = [];
      for (const mEl of matches) {
        let cur = mEl;
        for (let d = 0; d < 5 && cur && cur !== document.body; d++) {
          const txt = cur.innerText || "";
          if (!txt.includes("Reset to all accounts") && !txt.includes("STAY DATES")) {
            const r = cur.getBoundingClientRect();
            if (r.top < 240 && r.width >= 180 && r.width <= 760 && r.height >= 24 && r.height <= 64) {
              candidates.push(cur);
            }
          }
          cur = cur.parentElement;
        }
      }
      candidates.sort((a, b) => {
        const aBtn = a.matches?.('button, [role="button"]') ? 0 : 1;
        const bBtn = b.matches?.('button, [role="button"]') ? 0 : 1;
        if (aBtn !== bBtn) return aBtn - bBtn;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      return candidates[0] || null;
    };

    /** Finds the column dropdown trigger directly below `ACCOUNT` / `TAG` labels. */
    const findTriggerBelowLabel = (popover, labelText) => {
      const labels = findTextElements(popover, labelText, true);
      if (labels.length === 0) return null;
      const lblRect = labels[0].getBoundingClientRect();
      const controls = Array.from(popover.querySelectorAll('button, [role="button"], [aria-haspopup], [tabindex], div, span')).filter((el) => {
        if (el === labels[0] || el.contains(labels[0]) || labels[0].contains(el)) return false;
        if (!isElementVisible(el)) return false;
        const t = (el.innerText || el.textContent || "").trim();
        if (!t || (t.includes("\n") && t.includes("Done"))) return false;
        if (/^(account|group|listing|tag|stay dates|select all|clear|done|reset to all accounts)$/i.test(t)) return false;
        const r = el.getBoundingClientRect();
        return r.top >= lblRect.bottom - 4 && r.top <= lblRect.bottom + 70 &&
               Math.abs(r.left - lblRect.left) < 120 &&
               r.width >= 85 && r.width <= 340 && r.height >= 24 && r.height <= 56;
      });
      controls.sort((a, b) => {
        const aBtn = a.matches?.('button, [role="button"], [aria-haspopup]') ? 0 : 1;
        const bBtn = b.matches?.('button, [role="button"], [aria-haspopup]') ? 0 : 1;
        if (aBtn !== bBtn) return aBtn - bBtn;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const dy = Math.abs(ra.top - lblRect.bottom) - Math.abs(rb.top - lblRect.bottom);
        if (Math.abs(dy) > 6) return dy;
        return rb.width - ra.width;
      });
      return controls[0] || null;
    };

    const findOpenSubDropdown = (nearRect = null) => {
      const inputs = Array.from(document.querySelectorAll("input")).filter((inp) => {
        if (inp.closest("[data-synch-overlay]") || !isElementVisible(inp)) return false;
        if (inp.type === "checkbox" || inp.type === "radio" || inp.type === "hidden") return false;
        const ph = (inp.getAttribute("placeholder") || "").toLowerCase();
        const ar = (inp.getAttribute("aria-label") || "").toLowerCase();
        return ph.includes("type to find") || ph.includes("search") || ar.includes("find") || ar.includes("search");
      });
      const cards = [];
      for (const inp of inputs) {
        let cur = inp.parentElement;
        let best = inp.parentElement || inp;
        while (cur && cur !== document.body) {
          const txt = cur.innerText || "";
          if (txt.includes("STAY DATES") || txt.includes("Reset to all accounts")) break;
          const r = cur.getBoundingClientRect();
          if (r.width >= 150 && r.width <= 460 && r.height >= 70 && r.height <= 540 && isElementVisible(cur)) {
            best = cur;
          }
          cur = cur.parentElement;
        }
        cards.push({ card: best, input: inp, rect: best.getBoundingClientRect() });
      }
      if (cards.length === 0) return null;
      if (nearRect) {
        cards.sort((a, b) => Math.abs(a.rect.left - nearRect.left) - Math.abs(b.rect.left - nearRect.left));
      }
      return cards[0];
    };

    /** Strips trailing listing counts (e.g. `12`) from dropdown row text using leaf geometry. */
    const extractCleanRowLabel = (row) => {
      const rRect = row.getBoundingClientRect();
      const leaves = [];
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode())) {
        const txt = (node.nodeValue || "").trim();
        if (!txt || !node.parentElement || !isElementVisible(node.parentElement)) continue;
        leaves.push({ txt, rect: node.parentElement.getBoundingClientRect() });
      }
      if (leaves.length >= 2) {
        leaves.sort((a, b) => a.rect.left - b.rect.left);
        const last = leaves[leaves.length - 1];
        if (/^\d[\d,]*$/.test(last.txt) && last.rect.left > rRect.left + rRect.width * 0.55) {
          return leaves.slice(0, -1).map((l) => l.txt).join(" ").trim();
        }
      }
      const raw = (row.innerText || row.textContent || "").trim();
      const lines = raw.split(/\r?\n|\t/).map((s) => s.trim()).filter(Boolean);
      if (lines.length >= 2 && /^\d[\d,]*$/.test(lines[lines.length - 1])) {
        return lines.slice(0, -1).join(" ").trim();
      }
      const single = lines[0] || raw;
      return single.replace(/\s+\d[\d,]*$/, "").trim() || single;
    };

    const isDeskRowChecked = (row) => {
      const inp = row.querySelector('input[type="checkbox"], [role="checkbox"]');
      if (inp && (inp.checked || inp.getAttribute("aria-checked") === "true")) return true;
      if (row.getAttribute("aria-checked") === "true" || row.getAttribute("aria-selected") === "true") return true;
      return row.querySelector('[aria-checked="true"], [data-state="checked"], .checked') !== null;
    };

    const toggleDeskRow = (row) => {
      const chk = row.querySelector('input[type="checkbox"], [role="checkbox"]');
      simulateClick(chk || row);
    };

    const collectDeskRows = (subCard, searchInp) => {
      const raw = Array.from(subCard.querySelectorAll('label, [role="option"], [role="checkbox"], li, button, div')).filter((el) => {
        if (el === subCard || el === searchInp || el.contains(searchInp) || searchInp.contains(el)) return false;
        if (el.closest("[data-synch-overlay]") || !isElementVisible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.height < 20 || r.height > 54 || r.width < 95) return false;
        const t = (el.innerText || "").trim();
        if (!t || /^(select all|clear)$/i.test(t)) return false;
        if (t.toLowerCase().includes("select all") && t.toLowerCase().includes("clear")) return false;
        const hasChk = el.querySelector('input[type="checkbox"], [role="checkbox"], [aria-checked]') !== null;
        const isDirectRow = el.tagName === "LABEL" || el.getAttribute("role") === "option" || el.getAttribute("role") === "checkbox" ||
                            (r.height <= 42 && !el.querySelector("label, button"));
        return hasChk || isDirectRow;
      });
      raw.sort((a, b) => {
        const aHasChk = a.querySelector('input[type="checkbox"], [role="checkbox"]') ? 0 : 1;
        const bHasChk = b.querySelector('input[type="checkbox"], [role="checkbox"]') ? 0 : 1;
        if (aHasChk !== bHasChk) return aHasChk - bHasChk;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      const deduped = [];
      for (const r of raw) {
        if (!deduped.some((k) => k.contains(r) || r.contains(k))) deduped.push(r);
      }
      return deduped;
    };

    /** Opens a column filter sub-dropdown, searches via `searchQueries`, checks matching row(s), and closes sub-menu. */
    const selectInDeskDropdown = async (popover, columnLabel, { searchQueries, targetValue, selectAllCaseVariants = false }) => {
      const trig = findTriggerBelowLabel(popover, columnLabel);
      if (!trig) return { success: false, reason: `Could not locate ${columnLabel} selector in Pacing Desk filter.` };

      const trigRect = trig.getBoundingClientRect();
      setStatus(`Opening ${columnLabel} filter...`);

      let sub = findOpenSubDropdown(trigRect);
      const matchesColumnPos = (s) => s && Math.abs(s.rect.left - trigRect.left) < 140;

      if (!matchesColumnPos(sub)) {
        simulateClick(trig);
        sub = await waitForCondition(() => {
          const s = findOpenSubDropdown(trigRect);
          return matchesColumnPos(s) ? s : null;
        }, { timeoutMs: 900, pollMs: 150 });
        if (!matchesColumnPos(sub)) {
          simulateClick(trig);
          sub = await waitForCondition(() => {
            const s = findOpenSubDropdown(trigRect);
            return matchesColumnPos(s) ? s : null;
          }, { timeoutMs: 1200, pollMs: 150 });
        }
      }

      if (!matchesColumnPos(sub)) {
        return { success: false, reason: `Could not open ${columnLabel} dropdown list on Pacing Desk.` };
      }

      const targetLow = targetValue.toLowerCase();
      let matchedRows = [];
      for (const q of searchQueries) {
        setStatus(`Searching ${columnLabel} for "${q}"...`);
        typeIntoInput(sub.input, q, { emitKeys: false });
        for (let w = 0; w < 10; w++) {
          await sleep(180);
          const liveSub = findOpenSubDropdown(trigRect) || sub;
          const rows = collectDeskRows(liveSub.card, liveSub.input);
          const exact = rows.filter((r) => extractCleanRowLabel(r).toLowerCase() === targetLow);
          if (exact.length > 0) {
            matchedRows = selectAllCaseVariants ? exact : [exact[0]];
            break;
          }
          if (!selectAllCaseVariants) {
            const qLow = q.toLowerCase();
            const pref = rows.filter((r) => extractCleanRowLabel(r).toLowerCase().startsWith(qLow));
            const part = rows.filter((r) => extractCleanRowLabel(r).toLowerCase().includes(qLow));
            if (pref.length > 0) { matchedRows = [pref[0]]; break; }
            if (part.length > 0) { matchedRows = [part[0]]; break; }
          }
        }
        if (matchedRows.length > 0) break;
      }

      if (matchedRows.length === 0) {
        return { success: false, reason: `Could not find "${targetValue}" in ${columnLabel} on Pacing Desk.` };
      }

      if (selectAllCaseVariants) {
        await sleep(150);
        const liveSub = findOpenSubDropdown(trigRect) || sub;
        const refreshed = collectDeskRows(liveSub.card, liveSub.input).filter((r) => extractCleanRowLabel(r).toLowerCase() === targetLow);
        if (refreshed.length >= matchedRows.length) matchedRows = refreshed;
      }

      const chosenLabels = [];
      for (let i = 0; i < matchedRows.length; i++) {
        const rLabel = extractCleanRowLabel(matchedRows[i]);
        if (!chosenLabels.includes(rLabel)) chosenLabels.push(rLabel);
        setStatus(`Selecting ${columnLabel}: "${rLabel}"${matchedRows.length > 1 ? ` (${i + 1}/${matchedRows.length})` : ""}...`);
        if (!isDeskRowChecked(matchedRows[i])) {
          toggleDeskRow(matchedRows[i]);
          await sleep(160);
        }
      }

      const stayDatesLbl = findTextElements(popover, "STAY DATES", false)[0] || popover;
      simulateClick(stayDatesLbl);
      await sleep(180);

      return { success: true, matchedText: chosenLabels.join(", "), selectedCount: chosenLabels.length };
    };

    const startTime = Date.now();
    const readyState = await waitForCondition(() => {
      const pop = findPopover();
      const trig = findHeaderReportTrigger();
      if (pop || trig) return { pop, trig };
      const bodyText = (document.body?.innerText || "").toLowerCase();
      if ((Date.now() - startTime) >= 6000 && (bodyText.includes("sign in") || bodyText.includes("log in")) && !bodyText.includes("all properties")) {
        return { needsLogin: true };
      }
      return null;
    }, { timeoutMs: 20000, pollMs: 250 });

    if (!readyState) {
      setStatus("Pacing Desk controls did not load in time. Please filter manually.", true);
      return;
    }
    if (readyState.needsLogin) {
      setStatus("Please sign in to desk.synchronest.com first, then retry.", true);
      return;
    }

    try {
      setStatus("Opening Pacing Desk report filters...");
      let popover = findPopover();
      if (!popover) {
        const trigger = findHeaderReportTrigger();
        if (!trigger) {
          setStatus("Could not find report filter selector on Pacing Desk.", true);
          return;
        }
        simulateClick(trigger);
        popover = await waitForCondition(findPopover, { timeoutMs: 5000, pollMs: 200 });
      }

      if (!popover) {
        setStatus("Filter menu did not open on Pacing Desk. Please select manually.", true);
        return;
      }

      const acctTrig = findTriggerBelowLabel(popover, "ACCOUNT");
      const groupTrig = findTriggerBelowLabel(popover, "GROUP");
      const listTrig = findTriggerBelowLabel(popover, "LISTING");
      const tagTrig = findTriggerBelowLabel(popover, "TAG");
      const isDefaultClean = [acctTrig, groupTrig, listTrig, tagTrig].every(
        (el) => !el || (el.innerText || "").trim().toLowerCase().startsWith("all ")
      );

      if (!isDefaultClean) {
        const resetBtn = findTextElements(popover, "Reset to all accounts", true)
          .map((el) => el.closest('button, [role="button"]') || el)
          .find(Boolean);
        if (resetBtn) {
          setStatus("Resetting previous filters on Pacing Desk...");
          simulateClick(resetBtn);
          await waitForCondition(() => {
            const curAcct = (findTriggerBelowLabel(popover, "ACCOUNT")?.innerText || "").trim().toLowerCase();
            const curTag = (findTriggerBelowLabel(popover, "TAG")?.innerText || "").trim().toLowerCase();
            return curAcct.startsWith("all ") && curTag.startsWith("all ");
          }, { timeoutMs: 3500, pollMs: 160 });
          await sleep(180);
        }
      }

      if (!isMaster) {
        const acctRes = await selectInDeskDropdown(popover, "ACCOUNT", {
          searchQueries: buildSearchQueries(resolvedAccount),
          targetValue: resolvedAccount,
          selectAllCaseVariants: false
        });
        if (!acctRes.success) {
          setStatus(acctRes.reason, true);
          return;
        }
      }

      const tagQueries = isMaster ? buildSearchQueries(resolvedTag) : ["synchronest"];
      const tagRes = await selectInDeskDropdown(popover, "TAG", {
        searchQueries: tagQueries,
        targetValue: resolvedTag,
        selectAllCaseVariants: !isMaster
      });
      if (!tagRes.success) {
        setStatus(tagRes.reason, true);
        return;
      }

      const doneBtn = Array.from(popover.querySelectorAll('button, [role="button"]')).find(
        (b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "done" && isElementVisible(b)
      ) || findTextElements(popover, "Done", true)[0];

      if (!doneBtn) {
        setStatus('Selected filters, but could not find "Done" button. Please click Done manually.', true);
        return;
      }

      simulateClick(doneBtn);
      setStatus(`Pacing Desk filtered for ${isMaster ? resolvedTag : resolvedAccount}!`);
      setTimeout(() => overlay?.remove(), 3800);
    } catch (err) {
      console.error("[Synchronest] Pacing Desk error:", err);
      setStatus("Error configuring Pacing Desk: " + err.message, true);
    }
  };
})();
