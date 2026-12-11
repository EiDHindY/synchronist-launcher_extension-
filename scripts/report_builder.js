/**
 * PriceLabs Report Builder Automated Filter Workflow
 *
 * Orchestrates configuring the "Filter by Custom Criteria" drawer on
 * `app.pricelabs.co/report-builder/pl-expert/15045` during the Pacing workflow:
 *   - Master clients: applies the client's tag under `Tags` (Include Any/All) and
 *     removes any stale `Users` filter row so all Master-owned listings appear
 *   - Expert clients: selects all `synchronest` tag case-variants (`Include Any of...`),
 *     ensures a `Users` filter row exists, selects the matching Expert user, and
 *     clicks `Apply Filter`
 * Uses DOM locators from `scripts/report_dom.js` and shared overlay HUD from `scripts/dom_helpers.js`.
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.reportBuilderLoaded) return;
  ns.reportBuilderLoaded = true;

  /** Configures `Tags` + `Users` filters in Report Builder for Master or Expert clients. */
  ns.runReportBuilderFilter = async function runReportBuilderFilter(targetEmail, targetName, accountType, targetTag) {
    const { isElementVisible, simulateClick, typeIntoInput, findTextElements, createOverlay, waitForCondition, buildSearchQueries, sleep } = ns.dom;
    const {
      findDrawer,
      findRowSelectBox,
      findOpenDropdown,
      findSearchInputInContext,
      collectMatchingOptionRows,
      findOptionRowInDropdown,
      isRowSelected,
      toggleOptionRow,
      clearNonMatchingChips,
      getSelectedChipTexts,
      closeOpenDropdown,
      findAddFilterButton,
      waitForRowSelectBox,
      isDisabledOption,
      findFieldMenuRoot,
      findFieldOptionInMenu,
      getFieldScrollContainers
    } = ns.reportDom;

    const isMaster = accountType === "master";
    const resolvedTag = isMaster ? (targetTag || targetName || "").trim() : "synchronest";
    const resolvedUser = isMaster ? "" : (targetName || "").trim();

    const { overlay, setStatus } = createOverlay({
      id: "synch-report-overlay",
      title: "Synchronest · Pacing Filter",
      initialMsg: "Initializing Report Builder filter...",
      dismissible: true,
      onRetry: () => ns.runReportBuilderFilter(targetEmail, targetName, accountType, targetTag)
    });

    /** Opens a row's multi-select dropdown while avoiding the row's adjacent delete trash icon. */
    const openRowDropdown = async (selectBox, drawer, baselineInputs) => {
      const sr = selectBox.getBoundingClientRect();
      const rightSpaceHit = document.elementFromPoint(sr.left + sr.width * 0.62, sr.top + sr.height * 0.5);
      const arrowHit = document.elementFromPoint(sr.right - 8, sr.top + sr.height * 0.5);
      const clickTargets = [rightSpaceHit, selectBox.querySelector(".ant-select-selector"), selectBox.querySelector("input"), arrowHit, selectBox]
        .filter((el, idx, arr) => el && arr.indexOf(el) === idx && selectBox.contains(el) && !el.closest('button[aria-label*="delete" i], button[aria-label*="trash" i], [aria-label*="remove filter" i]'));

      let dropdownRoot = findOpenDropdown(selectBox, drawer, null);
      for (const target of clickTargets) {
        if (dropdownRoot || !drawer.contains(selectBox)) break;
        simulateClick(target);
        for (let i = 0; i < 8; i++) {
          await sleep(175);
          dropdownRoot = findOpenDropdown(selectBox, drawer, baselineInputs);
          if (dropdownRoot || !drawer.contains(selectBox)) break;
        }
      }

      let searchInput = findSearchInputInContext(dropdownRoot, selectBox, drawer, baselineInputs);
      if (!dropdownRoot && !searchInput) return { dropdownRoot: null, searchInput: null };

      if (dropdownRoot) {
        for (let w = 0; w < 20; w++) {
          const dt = (dropdownRoot.innerText || "").toLowerCase();
          const hasOpts = dropdownRoot.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, label') !== null;
          if (!dt.includes("loading") && (hasOpts || w > 6)) break;
          await sleep(250);
        }
        searchInput = findSearchInputInContext(dropdownRoot, selectBox, drawer, baselineInputs) || searchInput;
      }
      return { dropdownRoot, searchInput };
    };

    /** Unchecks stale selections that survived chip clearing before typing the new target query. */
    const uncheckStaleChips = async (afterClearChips, primaryTarget, rowLabel, dropdownRoot, searchInput) => {
      const targetLow = primaryTarget.toLowerCase();
      const seenStale = new Set();
      // Only uncheck chips still present BEFORE opening the dropdown; post-open innerText can expose options like "Alexander Katzman".
      const staleToUncheck = afterClearChips.filter((txt) => {
        const clean = (txt || "").trim();
        const low = clean.toLowerCase();
        if (!clean || targetLow.includes(low) || seenStale.has(low)) return false;
        seenStale.add(low);
        return true;
      });
      for (const stale of staleToUncheck) {
        setStatus(`Clearing previous ${rowLabel} selection: "${stale}"...`);
        if (searchInput) {
          typeIntoInput(searchInput, stale);
          await sleep(350);
        }
        const staleRow = findOptionRowInDropdown(dropdownRoot || document, searchInput, stale, true) ||
                         findOptionRowInDropdown(dropdownRoot || document, searchInput, stale, false);
        if (staleRow && isRowSelected(staleRow)) {
          toggleOptionRow(staleRow);
          await sleep(250);
        }
      }
    };

    /** Types ordered fallback queries into `searchInput` and returns matched dropdown option row(s). */
    const searchAndMatchRows = async (queries, selectBox, drawer, dropdownRoot, searchInput, baselineInputs, rowLabel, primaryTarget, exactMatchOnly, selectAllExact) => {
      for (const q of queries) {
        setStatus(`Searching ${rowLabel} for: "${q}"...`);
        if (searchInput) typeIntoInput(searchInput, q);

        for (let w = 0; w < 14; w++) {
          await sleep(200);
          const activeDrop = findOpenDropdown(selectBox, drawer, baselineInputs) || dropdownRoot || document;
          let matchedRows = [];
          if (selectAllExact) {
            matchedRows = collectMatchingOptionRows(activeDrop, searchInput, primaryTarget, true);
            if (matchedRows.length === 0 && !exactMatchOnly) {
              matchedRows = collectMatchingOptionRows(activeDrop, searchInput, q, false);
            }
          } else {
            const single = findOptionRowInDropdown(activeDrop, searchInput, primaryTarget, true) ||
                           (exactMatchOnly ? null : (
                             findOptionRowInDropdown(activeDrop, searchInput, q, true) ||
                             findOptionRowInDropdown(activeDrop, searchInput, q, false)
                           ));
            if (single) matchedRows = [single];
          }
          if (matchedRows.length > 0) {
            if (selectAllExact) {
              await sleep(150);
              const settleDrop = findOpenDropdown(selectBox, drawer, baselineInputs) || activeDrop;
              const settled = collectMatchingOptionRows(settleDrop, searchInput, primaryTarget, true);
              if (settled.length >= matchedRows.length) matchedRows = settled;
            }
            return matchedRows;
          }
        }
      }
      return [];
    };

    const applyMatchedSelections = async (matchedRows, selectBox, drawer, dropdownRoot, searchInput, baselineInputs, rowLabel, fallbackDefaultChip, primaryTarget, selectAllExact) => {
      const rowLabelOf = (r) => (r.innerText || r.textContent || "").trim().split(/\r?\n/)[0].trim();
      const targets = selectAllExact ? matchedRows : [matchedRows[0]];
      const exactLabels = [];
      for (const r of targets) {
        const lbl = rowLabelOf(r) || primaryTarget;
        if (!exactLabels.includes(lbl)) exactLabels.push(lbl);
      }

      for (let idx = 0; idx < exactLabels.length; idx++) {
        const exactLbl = exactLabels[idx];
        setStatus(`Selecting ${rowLabel}: "${exactLbl}"${exactLabels.length > 1 ? ` (${idx + 1}/${exactLabels.length})` : ""}...`);
        const liveDrawer0 = findDrawer() || drawer;
        const liveBox0 = liveDrawer0.contains(selectBox) ? selectBox : (findRowSelectBox(liveDrawer0, rowLabel, fallbackDefaultChip) || selectBox);
        const liveDrop0 = findOpenDropdown(liveBox0, liveDrawer0, baselineInputs) || dropdownRoot || document;
        const curCandidates = collectMatchingOptionRows(liveDrop0, searchInput, exactLbl, true);
        const targetRow = curCandidates.find((c) => rowLabelOf(c) === exactLbl) || targets[idx] || curCandidates[0];
        if (!targetRow || isRowSelected(targetRow)) continue;

        toggleOptionRow(targetRow);
        await sleep(250);
        const liveDrawer = findDrawer() || drawer;
        const liveBox = liveDrawer.contains(selectBox) ? selectBox : (findRowSelectBox(liveDrawer, rowLabel, fallbackDefaultChip) || selectBox);
        const liveDrop = findOpenDropdown(liveBox, liveDrawer, baselineInputs) || dropdownRoot || document;
        const liveCandidates = collectMatchingOptionRows(liveDrop, searchInput, exactLbl, true);
        const liveMatchedRow = liveCandidates.find((c) => rowLabelOf(c) === exactLbl) ||
                               (targetRow.isConnected !== false ? targetRow : (liveCandidates[0] || targetRow));
        const liveChipsLower = getSelectedChipTexts(liveBox, liveDrop).map((t) => t.toLowerCase());
        const hasChipAlready = liveChipsLower.includes(exactLbl.toLowerCase()) ||
                               (!selectAllExact && exactLabels.some((lbl) => liveChipsLower.includes(lbl.toLowerCase())));
        if (!isRowSelected(liveMatchedRow) && !hasChipAlready) {
          simulateClick(liveMatchedRow);
          await sleep(250);
        }
      }
      return exactLabels;
    };

    const replaceFilterRowValue = async (selectBox, drawer, rowLabel, fallbackDefaultChip, queries, primaryTarget, exactMatchOnly = false, selectAllExact = false) => {
      const targetLow = primaryTarget.toLowerCase();
      const initialChips = getSelectedChipTexts(selectBox, findOpenDropdown(selectBox, drawer, null));
      if (!selectAllExact && initialChips.length === 1 && initialChips[0].toLowerCase() === targetLow) {
        return { success: true, matchedText: initialChips[0], selectedCount: 1 };
      }

      await clearNonMatchingChips(selectBox, primaryTarget, drawer, rowLabel);
      drawer = findDrawer() || drawer;
      if (selectBox.isConnected === false || !drawer.contains(selectBox)) {
        selectBox = findRowSelectBox(drawer, rowLabel, fallbackDefaultChip) || selectBox;
      }
      const afterClearChips = getSelectedChipTexts(selectBox, findOpenDropdown(selectBox, drawer, null));
      if (!selectAllExact && afterClearChips.length === 1 && afterClearChips[0].toLowerCase() === targetLow) {
        return { success: true, matchedText: afterClearChips[0], selectedCount: 1 };
      }

      setStatus(`Opening ${rowLabel} dropdown...`);
      const baselineInputs = new Set(Array.from(document.querySelectorAll("input")));
      const { dropdownRoot, searchInput } = await openRowDropdown(selectBox, drawer, baselineInputs);
      if (!dropdownRoot && !searchInput) {
        return { success: false, reason: `Could not open ${rowLabel} dropdown list.` };
      }

      await uncheckStaleChips(afterClearChips, primaryTarget, rowLabel, dropdownRoot, searchInput);
      const matchedRows = await searchAndMatchRows(
        queries, selectBox, drawer, dropdownRoot, searchInput, baselineInputs, rowLabel, primaryTarget, exactMatchOnly, selectAllExact
      );
      if (matchedRows.length === 0) {
        return { success: false, reason: `Could not find "${primaryTarget}" in ${rowLabel} list. Please select manually.` };
      }

      const exactLabels = await applyMatchedSelections(
        matchedRows, selectBox, drawer, dropdownRoot, searchInput, baselineInputs, rowLabel, fallbackDefaultChip, primaryTarget, selectAllExact
      );
      return { success: true, matchedText: exactLabels.join(", "), selectedCount: exactLabels.length };
    };

    const clickApply = (drawer, clientLabel) => {
      setStatus("Applying filter to report...");
      const applyBtn = Array.from(drawer.querySelectorAll('button, [role="button"]')).find((b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter") ||
                       Array.from(document.querySelectorAll("button")).find((b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter");
      if (applyBtn) {
        simulateClick(applyBtn);
        setStatus(`Filter applied for ${clientLabel || "client"}! Refreshing report...`);
        setTimeout(() => overlay?.remove(), 3800);
      } else {
        setStatus("Could not find 'Apply Filter' button — please click Apply Filter manually.", true);
      }
    };

    const removeFilterRow = async (drawer, rowLabel, selectBox) => {
      if (!selectBox || !drawer.contains(selectBox)) return { success: true };
      setStatus(`Removing ${rowLabel} filter row...`);
      const sbRect = selectBox.getBoundingClientRect();
      const rowCenterY = sbRect.top + sbRect.height * 0.5;
      const hitTargets = [18, 26, 34, 42]
        .map((dx) => document.elementFromPoint(sbRect.right + dx, rowCenterY))
        .filter((el) => el && drawer.contains(el) && !selectBox.contains(el) && !el.closest("[data-synch-overlay]"));

      const otherRowLabel = rowLabel === "Users" ? "Tags" : "Users";
      const semanticCandidates = Array.from(drawer.querySelectorAll('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i], svg, span, i')).filter((el) => {
        if (selectBox.contains(el) || el.contains(selectBox) || el.closest("[data-synch-overlay]") || !isElementVisible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.width > 58 || r.height < 12 || r.height > 58) return false;
        const sameBand = Math.abs((r.top + r.height * 0.5) - rowCenterY) < 28;
        const toRight = r.left >= sbRect.right - 2;
        const t = (el.innerText || "").trim();
        const hasSvgOrBtn = el.tagName.toLowerCase() === "button" || el.tagName.toLowerCase() === "svg" || el.querySelector("svg") !== null;
        if (t && !hasSvgOrBtn && !/^(🗑|×|✕|delete|trash|remove)?$/i.test(t)) return false;
        return sameBand && toRight;
      });

      semanticCandidates.sort((a, b) => {
        const aBtn = (a.tagName.toLowerCase() === "button" || a.getAttribute("role") === "button") ? 0 : 1;
        const bBtn = (b.tagName.toLowerCase() === "button" || b.getAttribute("role") === "button") ? 0 : 1;
        if (aBtn !== bBtn) return aBtn - bBtn;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs((ra.top + ra.height * 0.5) - rowCenterY) - Math.abs((rb.top + rb.height * 0.5) - rowCenterY);
      });

      const clickPool = [];
      for (const el of [...semanticCandidates, ...hitTargets]) {
        const btn = el.closest('button, [role="button"]');
        const resolved = btn && drawer.contains(btn) && !btn.contains(selectBox) ? btn : el;
        if (!resolved) continue;
        const rr = resolved.getBoundingClientRect();
        if (Math.abs((rr.top + rr.height * 0.5) - rowCenterY) >= 28) continue;
        const pText = resolved.parentElement?.innerText || "";
        if (pText.includes(otherRowLabel) && !pText.includes(rowLabel)) continue;
        if (!clickPool.includes(resolved)) clickPool.push(resolved);
      }

      for (const target of clickPool) {
        simulateClick(target);
        for (let w = 0; w < 10; w++) {
          await sleep(150);
          const liveDrawer = findDrawer() || drawer;
          const stillHasBox = selectBox.isConnected !== false && liveDrawer.contains(selectBox);
          if (!stillHasBox || !findRowSelectBox(liveDrawer, rowLabel, "")) return { success: true };
        }
      }
      return {
        success: false,
        reason: `Selected Tag, but could not click the trash icon to remove the ${rowLabel} row. Please delete ${rowLabel} and click Apply Filter.`
      };
    };

    const pickNewFieldSelector = (drawer, addBtn, desiredLabel, baselineControls) => {
      const drawerRect = drawer.getBoundingClientRect();
      const liveAddBtn = findAddFilterButton(drawer);
      const liveAddRect = liveAddBtn && liveAddBtn.isConnected !== false ? liveAddBtn.getBoundingClientRect() : null;
      const maxBottom = liveAddRect && liveAddRect.height > 0 ? liveAddRect.top + 8 : Infinity;
      const otherLabel = desiredLabel === "Users" ? "tags" : "users";
      const excludedFieldTokens = new Set([
        "search", "listing filter", "by listing info", "by account",
        "property name", "listings", "pms", "group", "sub group",
        "sync on/off", "br size", "city", "first reservation date",
        "first sync date", "last sync date"
      ]);

      const isLeftSelectorCandidate = (el) => {
        if (!el || el === addBtn || addBtn.contains(el) || el.contains(addBtn) || el.closest("[data-synch-overlay]")) return false;
        if (el.closest('.ant-select-dropdown, [role="listbox"], [role="menu"], ul') || !isElementVisible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 70 || r.width > 280 || r.height < 20 || r.height > 64) return false;
        if (r.left > drawerRect.left + drawerRect.width * 0.42 || r.bottom > maxBottom) return false;
        const t = (el.innerText || "").trim().toLowerCase();
        if (!t || t === otherLabel || t === desiredLabel.toLowerCase() || excludedFieldTokens.has(t)) return false;
        if (t.startsWith("include ") || t.includes("add filter") || t.includes("another tag") ||
            t.includes("clear filter") || t.includes("apply filter") || t === "cancel" ||
            t.includes("filter by custom") || t.includes("by listing info") || t.includes("by account")) return false;
        return true;
      };

      const candidateSet = new Set(
        Array.from(drawer.querySelectorAll('.ant-select-selector, .ant-select, [role="combobox"], select, button, [role="button"]'))
      );
      for (const sEl of findTextElements(drawer, "Select", true)) {
        let cur = sEl;
        let chosen = null;
        for (let depth = 0; depth < 5 && cur && cur !== drawer; depth++) {
          const cr = cur.getBoundingClientRect();
          if (cr.width >= 75 && cr.width <= 280 && cr.height >= 22 && cr.height <= 64 && cr.left <= drawerRect.left + drawerRect.width * 0.42) {
            chosen = cur;
            if (cur.matches?.('.ant-select-selector, .ant-select, [role="combobox"], button, [role="button"]')) break;
          }
          cur = cur.parentElement;
        }
        candidateSet.add(chosen || sEl);
      }

      const valid = Array.from(candidateSet).filter(isLeftSelectorCandidate);
      if (valid.length === 0) return null;
      valid.sort((a, b) => {
        const ta = (a.innerText || "").trim().toLowerCase();
        const tb = (b.innerText || "").trim().toLowerCase();
        const aSel = (ta === "select" || ta.startsWith("select")) ? 0 : 1;
        const bSel = (tb === "select" || tb.startsWith("select")) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        const aFresh = baselineControls.has(a) ? 1 : 0;
        const bFresh = baselineControls.has(b) ? 1 : 0;
        if (aFresh !== bFresh) return aFresh - bFresh;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        if (Math.abs(rb.top - ra.top) > 8) return rb.top - ra.top;
        return ra.left - rb.left;
      });
      return valid[0];
    };

    const selectCustomFieldType = async (fieldSelector, drawer, desiredLabel) => {
      const baselineInputs = new Set(Array.from(document.querySelectorAll("input")));
      const fsRect = fieldSelector.getBoundingClientRect();

      let fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel);
      for (let pre = 0; pre < 2 && !fieldMenu; pre++) {
        await sleep(150);
        fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel);
      }
      if (!fieldMenu) {
        const centerHit = document.elementFromPoint(fsRect.left + fsRect.width * 0.45, fsRect.top + fsRect.height * 0.5);
        const clickTargets = [centerHit, fieldSelector.querySelector?.(".ant-select-selector"), fieldSelector]
          .filter((el, idx, arr) => el && arr.indexOf(el) === idx && !el.closest("[data-synch-overlay]"));
        for (const trig of clickTargets) {
          if (fieldMenu) break;
          simulateClick(trig);
          for (let w = 0; w < 6; w++) {
            await sleep(150);
            fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel);
            if (fieldMenu) break;
          }
        }
      }

      let matchedFieldOpt = null;
      if (fieldMenu) {
        const searchInp = findSearchInputInContext(fieldMenu, fieldSelector, drawer, baselineInputs);
        if (searchInp) {
          typeIntoInput(searchInp, desiredLabel);
          await sleep(250);
          fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel) || fieldMenu;
        }

        for (let scrollStep = 0; scrollStep < 18; scrollStep++) {
          fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel) || fieldMenu;
          matchedFieldOpt = findFieldOptionInMenu(fieldMenu, searchInp, desiredLabel);
          const activeScroller = getFieldScrollContainers(fieldMenu, fieldSelector)[0] || null;

          if (matchedFieldOpt) {
            matchedFieldOpt.scrollIntoView?.({ block: "center", inline: "nearest" });
            if (activeScroller) {
              const scRect = activeScroller.getBoundingClientRect();
              const mRect = matchedFieldOpt.getBoundingClientRect();
              if (scRect.height > 0 && (mRect.bottom > scRect.bottom - 2 || mRect.top < scRect.top + 2)) {
                const delta = (mRect.top - scRect.top) - Math.max(0, (scRect.height - mRect.height) / 2);
                activeScroller.scrollTop = Math.max(0, Math.min(activeScroller.scrollHeight, activeScroller.scrollTop + delta));
                activeScroller.dispatchEvent(new Event("scroll", { bubbles: true }));
              }
            }
            await sleep(80);
            if (matchedFieldOpt.isConnected === false) {
              fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs, desiredLabel) || fieldMenu;
              matchedFieldOpt = findFieldOptionInMenu(fieldMenu, searchInp, desiredLabel) || matchedFieldOpt;
            }
            break;
          }

          if (activeScroller && activeScroller.scrollTop + activeScroller.clientHeight < activeScroller.scrollHeight - 2) {
            const stepPx = Math.max(120, Math.floor((activeScroller.clientHeight || 220) * 0.72));
            activeScroller.scrollTop = Math.min(activeScroller.scrollHeight, activeScroller.scrollTop + stepPx);
            activeScroller.dispatchEvent(new Event("scroll", { bubbles: true }));
            try {
              activeScroller.dispatchEvent(new WheelEvent("wheel", { deltaY: stepPx, bubbles: true, cancelable: true }));
            } catch (_) {}
            setStatus(`Scrolling filter list to find ${desiredLabel}...`);
            await sleep(160);
          } else if (scrollStep === 0) {
            await sleep(150);
          } else {
            break;
          }
        }
      }

      if (!matchedFieldOpt) {
        const floatingMatches = findTextElements(document.body || document, desiredLabel, true).filter((el) => {
          if (fieldSelector.contains(el) || el.contains(fieldSelector) || el.closest("[data-synch-overlay]") || isDisabledOption(el)) return false;
          const er = el.getBoundingClientRect();
          return er.top >= fsRect.top - 220 && er.top <= fsRect.bottom + 420 && Math.abs(er.left - fsRect.left) < 260;
        });
        if (floatingMatches.length > 0) {
          matchedFieldOpt = floatingMatches[0];
          matchedFieldOpt.scrollIntoView?.({ block: "center", inline: "nearest" });
        }
      }
      return { matchedFieldOpt, fieldMenu };
    };

    /** Ensures a filter row for `desiredLabel` (`Tags` / `Users`) exists, adding one via "+ Add Filter" if absent. */
    const ensureFilterRow = async (drawer, desiredLabel, valueHint) => {
      const existingBox = findRowSelectBox(drawer, desiredLabel, valueHint);
      if (existingBox) return { selectBox: existingBox, created: false };

      const addBtn = findAddFilterButton(drawer);
      if (!addBtn) {
        return { selectBox: null, reason: `Could not locate ${desiredLabel} field or "+ Add Filter" button in filter drawer. Please add manually.` };
      }

      setStatus(`Adding ${desiredLabel} filter row...`);
      const baselineControls = new Set(Array.from(drawer.querySelectorAll('.ant-select, .ant-select-selector, [role="combobox"], select, button, [role="button"]')));
      simulateClick(addBtn);

      let fieldSelector = null;
      for (let i = 0; i < 15; i++) {
        await sleep(200);
        drawer = findDrawer() || drawer;
        const directBox = findRowSelectBox(drawer, desiredLabel, valueHint);
        if (directBox) return { selectBox: directBox, created: true };
        fieldSelector = pickNewFieldSelector(drawer, addBtn, desiredLabel, baselineControls);
        if (fieldSelector) break;
      }

      if (!fieldSelector) {
        return { selectBox: null, reason: `Clicked "+ Add Filter", but could not find the new filter selector for ${desiredLabel}. Please select manually.` };
      }

      if (fieldSelector.tagName === "SELECT") {
        const opt = Array.from(fieldSelector.options || []).find((o) => (o.text || "").trim().toLowerCase() === desiredLabel.toLowerCase()) ||
                    Array.from(fieldSelector.options || []).find((o) => (o.text || "").trim().toLowerCase().includes(desiredLabel.toLowerCase()));
        if (opt) {
          fieldSelector.value = opt.value;
          fieldSelector.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } else {
        const { matchedFieldOpt, fieldMenu } = await selectCustomFieldType(fieldSelector, drawer, desiredLabel);
        if (!matchedFieldOpt) {
          return { selectBox: null, reason: `Added a new filter row, but could not select "${desiredLabel}". Please select manually.` };
        }
        setStatus(`Selecting "${desiredLabel}" filter type...`);
        toggleOptionRow(matchedFieldOpt);
        await sleep(250);
        drawer = findDrawer() || drawer;
        if (!findRowSelectBox(drawer, desiredLabel, valueHint) && matchedFieldOpt.isConnected !== false) {
          const fieldAppeared = findTextElements(drawer, desiredLabel, true).some((el) => !fieldMenu?.contains(el));
          if (!fieldAppeared) {
            const innerLabel = findTextElements(matchedFieldOpt, desiredLabel, true)[0];
            if (innerLabel && innerLabel !== matchedFieldOpt) simulateClick(innerLabel);
          }
        }
      }

      const newBox = await waitForCondition(() => {
        drawer = findDrawer() || drawer;
        return findRowSelectBox(drawer, desiredLabel, valueHint);
      }, { timeoutMs: 8000, pollMs: 200 });
      if (newBox) return { selectBox: newBox, created: true };

      return { selectBox: null, reason: `Selected "${desiredLabel}" filter type, but could not locate its value selector. Please select manually.` };
    };

    /** Switches the `Tags` match operator from `"Include All of..."` to `"Include Any of..."` for case-variant tags. */
    const switchTagsOperatorToAny = async (drawer, fallbackTagBox) => {
      drawer = findDrawer() || drawer;
      const freshTagBox = findRowSelectBox(drawer, "Tags", "") || fallbackTagBox;
      const tbRect = freshTagBox.getBoundingClientRect();
      const opBox = findTextElements(drawer, "Include All", false)
        .map((el) => el.closest('.ant-select, [role="combobox"], [class*="select" i], button') || el)
        .find((el) => {
          const r = el.getBoundingClientRect();
          return Math.abs((r.top + r.height * 0.5) - (tbRect.top + tbRect.height * 0.5)) < 40 && r.right <= tbRect.left + 8 && r.width < 260;
        });
      if (!opBox) return;

      const preAnyMatches = new Set(findTextElements(document.body || document, "Include Any", false));
      simulateClick(opBox);
      await sleep(250);
      const obRect = opBox.getBoundingClientRect();
      const opDrop = findOpenDropdown(opBox, drawer, null);
      const allAny = findTextElements(document.body || document, "Include Any", false).filter((el) => {
        if (opBox.contains(el) || el.closest("[data-synch-overlay]")) return false;
        const r = el.getBoundingClientRect();
        return r.width > 40 && r.height >= 16 && r.height <= 60 &&
               r.top >= obRect.top - 40 && r.top <= obRect.bottom + 240 && Math.abs(r.left - obRect.left) < 140;
      });
      const anyOpt = (opDrop && findOptionRowInDropdown(opDrop, null, "Include Any", false)) ||
        allAny.find((el) => !preAnyMatches.has(el)) ||
        allAny.find((el) => !drawer.contains(el));
      if (anyOpt) { simulateClick(anyOpt); await sleep(200); }
      await closeOpenDropdown(findDrawer() || drawer);
    };

    /** Executes the full Drawer configuration sequence once the Filter drawer is ready. */
    const handleDrawer = async (drawer) => {
      setStatus("Filter drawer open. Configuring filters...");
      try {
        for (let w = 0; w < 20; w++) {
          drawer = findDrawer() || drawer;
          if (!(drawer.innerText || "").toLowerCase().includes("loading")) break;
          await sleep(250);
        }

        const tagEnsure = await ensureFilterRow(drawer, "Tags", "synchronest");
        drawer = findDrawer() || drawer;
        if (!tagEnsure.selectBox) {
          setStatus(tagEnsure.reason || `Could not locate Tags field for "${resolvedTag}". Please select manually.`, true);
          return;
        }

        const tagParts = resolvedTag.split(/\s+/).filter((w) => w.length >= 3);
        const tagQueries = isMaster ? (tagParts.length > 1 ? [resolvedTag, tagParts[0]] : [resolvedTag]) : ["synchronest"];
        const tagRes = await replaceFilterRowValue(tagEnsure.selectBox, drawer, "Tags", "", tagQueries, resolvedTag, true, !isMaster);
        drawer = findDrawer() || drawer;
        if (!tagRes.success) { setStatus(tagRes.reason, true); return; }
        await closeOpenDropdown(drawer);

        if (!isMaster && (tagRes.selectedCount || 0) > 1) {
          await switchTagsOperatorToAny(drawer, tagEnsure.selectBox);
        }

        if (isMaster) {
          const currentUserBox = await waitForRowSelectBox(drawer, "Users", "");
          drawer = findDrawer() || drawer;
          if (currentUserBox) {
            const rmRes = await removeFilterRow(drawer, "Users", currentUserBox);
            drawer = findDrawer() || drawer;
            if (!rmRes.success) { setStatus(rmRes.reason, true); return; }
          }
          await closeOpenDropdown(drawer);
          clickApply(drawer, resolvedTag);
          return;
        }

        let userBox = await waitForRowSelectBox(drawer, "Users", "");
        drawer = findDrawer() || drawer;
        if (!userBox) {
          const userEnsure = await ensureFilterRow(drawer, "Users", "");
          drawer = findDrawer() || drawer;
          if (!userEnsure.selectBox) { setStatus(userEnsure.reason, true); return; }
          userBox = userEnsure.selectBox;
        }

        const userRes = await replaceFilterRowValue(userBox, drawer, "Users", "", buildSearchQueries(resolvedUser, targetEmail), resolvedUser);
        drawer = findDrawer() || drawer;
        if (!userRes.success) { setStatus(userRes.reason, true); return; }
        await closeOpenDropdown(drawer);
        clickApply(drawer, userRes.matchedText);
      } catch (err) {
        console.error("[Synchronest] Filter error:", err);
        setStatus("Error configuring filter: " + err.message, true);
      }
    };

    let clickedFilterBtn = false;
    let drawerFirstSeenAt = null;
    const readyDrawer = await waitForCondition(() => {
      const drawer = findDrawer();
      if (drawer) {
        if (drawerFirstSeenAt === null) drawerFirstSeenAt = Date.now();
        const dText = drawer.innerText || "";
        const elapsed = Date.now() - drawerFirstSeenAt;
        const rowsReady = isMaster
          ? (dText.includes("Tags") && (dText.includes("Users") || elapsed >= 1000))
          : (dText.includes("Tags") && dText.includes("Users"));
        const fallbackReady = (dText.includes("Tags") || dText.includes("Add Filter") || dText.includes("Clear Filter")) &&
                              !dText.toLowerCase().includes("loading") && elapsed >= 1500;
        if (rowsReady || fallbackReady) return drawer;
      } else if (!clickedFilterBtn) {
        const filterBtn = Array.from(document.querySelectorAll("button")).find((b) =>
          (b.innerText || b.textContent || "").toLowerCase().includes("listing filter") && isElementVisible(b)
        );
        if (filterBtn) {
          clickedFilterBtn = true;
          setStatus("Opening Listing Filter drawer...");
          simulateClick(filterBtn);
        }
      }
      return null;
    }, { timeoutMs: 20000, pollMs: 250 });

    if (readyDrawer) {
      await handleDrawer(readyDrawer);
    } else {
      const lastDrawer = findDrawer();
      if (lastDrawer) await handleDrawer(lastDrawer);
      else setStatus(clickedFilterBtn ? "Filter drawer did not open. Please filter manually." : "Could not find Listing Filter button.", true);
    }
  };
})();
