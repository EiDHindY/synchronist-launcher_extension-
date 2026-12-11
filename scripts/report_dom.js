/**
 * PriceLabs Report Builder DOM Locators & Filter Chip Helpers
 *
 * Isolates all geometry- and Ant-Design-based DOM queries for the Report Builder
 * "Listing Filter" drawer (`app.pricelabs.co/report-builder/...`) from the workflow
 * orchestration in `scripts/report_builder.js`:
 *   - Drawer location & row value box detection (`findDrawer`, `findRowSelectBox`)
 *   - Portal dropdown & floating search input discovery (`findOpenDropdown`, `findFloatingSearchInputs`)
 *   - Virtual-scroll option matching & chip clearing (`collectMatchingOptionRows`, `clearNonMatchingChips`)
 *   - Field-type chooser menu lookup (`findFieldMenuRoot`, `findFieldOptionInMenu`)
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.reportDom) return;

  const { isElementVisible, simulateClick, findTextElements, sleep } = ns.dom;

  /** Locates the active "Filter by Custom Criteria" drawer element. */
  function findDrawer() {
    const candidates = Array.from(
      document.querySelectorAll('div, section, aside, form, [role="dialog"], .ant-drawer, .ant-drawer-content')
    ).filter((el) => {
      if (el === document.body || el === document.documentElement || el.closest("[data-synch-overlay]")) return false;
      const text = el.innerText || el.textContent || "";
      if (!text.includes("Filter by Custom Criteria") || !text.includes("Apply Filter")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 200 && rect.height > 200 && isElementVisible(el);
    });
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return candidates[0];
  }

  /** Finds the value select box on the filter row matching `rowLabel` (or `defaultChipHint`). */
  function findRowSelectBox(drawer, rowLabel, defaultChipHint) {
    let labelEls = findTextElements(drawer, rowLabel, true);
    if (labelEls.length === 0) {
      labelEls = findTextElements(drawer, rowLabel, false).filter((el) => {
        return (el.innerText || "").trim().toLowerCase() === rowLabel.toLowerCase();
      });
    }

    const otherLabel = rowLabel === "Users" ? "Tags" : "Users";
    for (const lEl of labelEls) {
      const lRect = lEl.getBoundingClientRect();
      const rawLeftDropdown = lEl.closest('.ant-select, [role="combobox"], [class*="select" i]');
      const rawLeftRect = rawLeftDropdown ? rawLeftDropdown.getBoundingClientRect() : null;
      const leftDropdown = (rawLeftDropdown && rawLeftRect && rawLeftRect.width <= 260 && rawLeftRect.height <= 64)
        ? rawLeftDropdown
        : null;
      let minRight = leftDropdown ? rawLeftRect.right - 2 : lRect.right + 10;

      let row = lEl.parentElement;
      while (row && row !== drawer) {
        const rText = row.innerText || "";
        if (rText.includes(otherLabel) || rText.includes("Filter by Custom Criteria")) break;
        const rowRect = row.getBoundingClientRect();
        if (rowRect.width > 280 && rowRect.height >= 26 && rowRect.height <= 160) {
          const opEls = findTextElements(row, "Include ", false);
          for (const opEl of opEls) {
            const opBox = opEl.closest('.ant-select, [role="combobox"], [class*="select" i]') || opEl;
            const opR = opBox.getBoundingClientRect();
            if (opR.width < 260 && opR.right > minRight && opR.right < rowRect.right - 140) {
              minRight = Math.max(minRight, opR.right - 2);
            }
          }

          const rowTrashCandidates = Array.from(
            row.querySelectorAll('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i], svg')
          ).filter((el) => {
            if (!isElementVisible(el)) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 40;
            const t = (el.innerText || "").trim();
            if (r.right < rowRect.right - 64 || el.closest('.ant-select, [role="combobox"]')) return false;
            return (
              sameBand &&
              r.left >= minRight + 100 &&
              r.width >= 12 &&
              r.width <= 58 &&
              r.height >= 12 &&
              r.height <= 58 &&
              (!t || t.length <= 2 || /^(delete|trash|remove)$/i.test(t))
            );
          });
          rowTrashCandidates.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
          const rowTrash = rowTrashCandidates[0] || null;
          const maxAllowedRight = rowTrash ? rowTrash.getBoundingClientRect().left - 2 : rowRect.right;

          const matchesValueBox = (el, excludedEl) => {
            if (el === excludedEl || el.contains(lEl) || lEl.contains(el)) return false;
            if (rowTrash && (el === rowTrash || el.contains(rowTrash) || rowTrash.contains(el))) return false;
            const t = (el.innerText || "").trim();
            if (t === rowLabel || t.startsWith("Include ")) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 40;
            return sameBand && r.left >= minRight && r.right <= maxAllowedRight + 4 && r.width > 120 && r.height >= 24 && r.height <= 95 && isElementVisible(el);
          };

          const antBoxes = Array.from(row.querySelectorAll('.ant-select-selector, .ant-select, [role="combobox"]'))
            .filter((el) => matchesValueBox(el, leftDropdown));
          if (antBoxes.length > 0) {
            antBoxes.sort((a, b) => {
              const ra = a.getBoundingClientRect();
              const rb = b.getBoundingClientRect();
              if (Math.abs(rb.left - ra.left) > 40) return rb.left - ra.left;
              return ra.width - rb.width;
            });
            const picked = antBoxes[0].querySelector(".ant-select-selector");
            return picked && (!rowTrash || !picked.contains(rowTrash)) ? picked : antBoxes[0];
          }

          const rightBoxes = Array.from(row.querySelectorAll("*")).filter((el) => matchesValueBox(el, lEl));
          if (rightBoxes.length > 0) {
            rightBoxes.sort((a, b) => {
              const ra = a.getBoundingClientRect();
              const rb = b.getBoundingClientRect();
              if (Math.abs(rb.left - ra.left) > 40) return rb.left - ra.left;
              const aHasCtrl = a.querySelector("input, svg") ? 0 : 1;
              const bHasCtrl = b.querySelector("input, svg") ? 0 : 1;
              if (aHasCtrl !== bHasCtrl) return aHasCtrl - bHasCtrl;
              return rb.width - ra.width;
            });
            const picked = rightBoxes[0].querySelector(".ant-select-selector");
            return picked && (!rowTrash || !picked.contains(rowTrash)) ? picked : rightBoxes[0];
          }
        }
        row = row.parentElement;
      }
    }

    if (defaultChipHint) {
      const chipEls = findTextElements(drawer, defaultChipHint, false);
      for (const chipEl of chipEls) {
        const semantic = chipEl.closest('.ant-select-selector, .ant-select, [role="combobox"]');
        if (semantic && drawer.contains(semantic) && semantic.getBoundingClientRect().width > 120 && !(semantic.innerText || "").includes(rowLabel)) {
          return semantic.querySelector(".ant-select-selector") || semantic;
        }
      }
    }
    return null;
  }

  function findFloatingSearchInputs(selectBox, drawer, baselineInputs = null) {
    const sRect = selectBox ? selectBox.getBoundingClientRect() : null;
    const isVisibleTextInp = (inp) => {
      if (!inp || inp.closest("[data-synch-overlay]")) return false;
      if (inp.type === "checkbox" || inp.type === "radio" || inp.type === "hidden") return false;
      const r = inp.getBoundingClientRect();
      if (!isElementVisible(inp) || r.height < 14) return false;
      const ph = (inp.getAttribute("placeholder") || "").toLowerCase();
      return r.width >= 50 || ph.includes("search") || inp.type === "search";
    };

    const isInOptionMenu = (inp) => {
      if (inp.closest('.ant-select-dropdown, [role="listbox"], [role="menu"]')) return true;
      let cur = inp.parentElement;
      while (cur && cur !== document.body && cur !== drawer && cur !== selectBox) {
        const cr = cur.getBoundingClientRect();
        const cText = cur.innerText || "";
        if (cText.includes("Filter by Custom Criteria") || cText.includes("Apply Filter")) break;
        if (
          cr.height >= 70 &&
          cr.width >= 100 &&
          cr.width <= 650 &&
          (cur.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, [class*="option" i], label, li') !== null ||
            cText.toLowerCase().includes("loading"))
        ) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const filterValidDropdownInputs = (list) => list.filter((inp) => {
      if (inp.closest('.ant-select-selector, [role="combobox"]')) return false;
      const r = inp.getBoundingClientRect();
      if (selectBox && selectBox.contains(inp) && !isInOptionMenu(inp)) return false;
      if (drawer && drawer.contains(inp) && !isInOptionMenu(inp)) return false;
      if (!sRect) return true;
      return r.bottom >= sRect.top - 50 && r.top <= sRect.bottom + 260 && Math.abs(r.left - sRect.left) < 220;
    });

    const allInputs = Array.from(document.querySelectorAll("input")).filter(isVisibleTextInp);
    if (baselineInputs) {
      const freshInputs = filterValidDropdownInputs(allInputs.filter((inp) => !baselineInputs.has(inp)));
      if (freshInputs.length > 0) {
        const menuSearch = freshInputs.filter((inp) => isInOptionMenu(inp) && ((inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search"));
        if (menuSearch.length > 0) return [menuSearch[menuSearch.length - 1]];
        const searchLike = freshInputs.filter((inp) => (inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search");
        return [searchLike.length > 0 ? searchLike[searchLike.length - 1] : freshInputs[freshInputs.length - 1]];
      }
    }
    return filterValidDropdownInputs(allInputs);
  }

  /** Finds the visible dropdown menu anchored near `selectBox` (Ant portals or floating React lists). */
  function findOpenDropdown(selectBox, drawer, baselineInputs = null) {
    const sRect = selectBox.getBoundingClientRect();
    const isNearSelect = (r) => r.bottom >= sRect.top - 50 && r.top <= sRect.bottom + 260 && Math.abs(r.left - sRect.left) < 240;

    const climbFloatingCard = (startEl) => {
      let cur = startEl;
      let best = startEl;
      while (cur && cur !== document.body && cur !== drawer && cur !== selectBox && !cur.contains(selectBox)) {
        const txt = cur.innerText || "";
        if (txt.includes("Filter by Custom Criteria") || txt.includes("Apply Filter")) break;
        const r = cur.getBoundingClientRect();
        if (r.height >= 36 && r.width >= 100 && r.width <= 800 && isNearSelect(r)) best = cur;
        cur = cur.parentElement;
      }
      return best;
    };

    const floatingInputs = findFloatingSearchInputs(selectBox, drawer, baselineInputs);
    if (floatingInputs.length > 0) {
      const inp = floatingInputs[floatingInputs.length - 1];
      const card = climbFloatingCard(inp.parentElement || inp);
      if (card && card !== inp && isElementVisible(card)) return card;
      return inp.parentElement || inp;
    }

    const antDrop = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden), [role="listbox"], [role="menu"]')).find((d) => {
      if (d === selectBox || d.closest("[data-synch-overlay]") || d.contains(selectBox)) return false;
      const t = d.innerText || "";
      if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) return false;
      const r = d.getBoundingClientRect();
      return r.height > 40 && r.width > 120 && isElementVisible(d) && isNearSelect(r);
    });
    if (antDrop) return climbFloatingCard(antDrop);

    const candidates = Array.from(document.querySelectorAll("div, ul")).filter((el) => {
      if (el === document.body || el === drawer || el === selectBox || el.closest("[data-synch-overlay]") || el.contains(selectBox)) return false;
      const t = el.innerText || "";
      if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.width > 650 || r.height < 36 || r.height > 600 || !isElementVisible(el)) return false;
      if (!isNearSelect(r)) return false;
      return el.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, [class*="option" i], label, li') !== null || t.toLowerCase().includes("loading");
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      return climbFloatingCard(candidates[0]);
    }
    return null;
  }

  function findSearchInputInContext(dropdownRoot, selectBox, drawer, baselineInputs = null) {
    const isTextInp = (inp) => inp && inp.type !== "checkbox" && inp.type !== "radio" && inp.type !== "hidden" && isElementVisible(inp);
    if (dropdownRoot) {
      const inDrop = Array.from(dropdownRoot.querySelectorAll("input")).filter(isTextInp);
      const searchInDrop = inDrop.find((inp) => (inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search");
      if (searchInDrop || inDrop[0]) return searchInDrop || inDrop[0];
    }
    const floatingInputs = findFloatingSearchInputs(selectBox, drawer, baselineInputs);
    if (floatingInputs.length > 0) {
      const preferred = floatingInputs.find((inp) => (inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search");
      return preferred || floatingInputs[floatingInputs.length - 1];
    }
    if (selectBox) {
      const boxInp = selectBox.querySelector('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])');
      if (boxInp && isElementVisible(boxInp)) return boxInp;
    }
    return null;
  }

  /** Returns visible option rows inside `dropdownRoot` matching `needle` (optionally exact first-line match). */
  function collectMatchingOptionRows(dropdownRoot, searchInput, needle, exact = false) {
    if (!needle || !dropdownRoot) return [];
    const lowNeedle = needle.toLowerCase();
    const rowSelectors = '.ant-select-item-option, [role="option"], .ant-select-item, .ant-checkbox-wrapper, label, li, [class*="option"], [class*="item"], div';
    const rawRows = Array.from(dropdownRoot.querySelectorAll(rowSelectors)).filter((el) => {
      if (el === dropdownRoot || el === searchInput || el.contains(searchInput) || el.closest("[data-synch-overlay]") || !isElementVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.height < 18 || r.height > 75 || r.width < 60) return false;
      const txt = (el.innerText || el.textContent || "").trim().split(/\r?\n/)[0].trim().toLowerCase();
      if (!txt || txt === "loading..." || txt === "loading") return false;
      return exact ? txt === lowNeedle : txt.includes(lowNeedle);
    });

    if (rawRows.length > 0) {
      rawRows.sort((a, b) => {
        const aHasChk = a.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox') ? 0 : 1;
        const bHasChk = b.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox') ? 0 : 1;
        if (aHasChk !== bHasChk) return aHasChk - bHasChk;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      const deduped = [];
      for (const r of rawRows) {
        if (!deduped.some((k) => k.contains(r) || r.contains(k))) deduped.push(r);
      }
      return deduped;
    }

    const textEls = findTextElements(dropdownRoot, needle, exact);
    const wrapped = [];
    for (const tEl of textEls) {
      if (tEl === searchInput || (searchInput && searchInput.contains(tEl))) continue;
      let cur = tEl;
      let chosen = tEl;
      while (cur && cur !== dropdownRoot) {
        const r = cur.getBoundingClientRect();
        if (r.height >= 20 && r.height <= 65 && r.width > 60) { chosen = cur; break; }
        cur = cur.parentElement;
      }
      if (!wrapped.some((k) => k.contains(chosen) || chosen.contains(k))) wrapped.push(chosen);
    }
    return wrapped;
  }

  const findOptionRowInDropdown = (dropdownRoot, searchInput, needle, exact = false) =>
    collectMatchingOptionRows(dropdownRoot, searchInput, needle, exact)[0] || null;

  /** Returns `true` when an option row's checkbox/ARIA/Ant-Design selection state is checked. */
  function isRowSelected(row) {
    if (!row) return false;
    const inp = row.querySelector('input[type="checkbox"], [role="checkbox"]');
    if (inp && (inp.checked || inp.getAttribute("aria-checked") === "true")) return true;
    if ([row.getAttribute("aria-selected"), row.getAttribute("aria-checked")].includes("true")) return true;
    const cls = typeof row.className === "string" ? row.className : (row.getAttribute("class") || "");
    if (cls.includes("ant-select-item-option-selected") || cls.includes("ant-checkbox-checked")) return true;
    return row.querySelector('.ant-checkbox-checked, .ant-select-item-option-selected, [aria-checked="true"], [aria-selected="true"]') !== null;
  }

  function toggleOptionRow(row) {
    const chk = row.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox');
    simulateClick(chk || row);
  }

  /** Clicks chip remove icons (`×`) inside `selectBox` that do not match `primaryTarget`. */
  async function clearNonMatchingChips(selectBox, primaryTarget, drawer = null, rowLabel = "") {
    const targetLow = primaryTarget.toLowerCase();
    for (let pass = 0; pass < 5; pass++) {
      const activeBox = (selectBox && selectBox.isConnected !== false)
        ? selectBox
        : (drawer && rowLabel ? findRowSelectBox(findDrawer() || drawer, rowLabel, "") : null);
      if (!activeBox) break;
      const sr = activeBox.getBoundingClientRect();
      const closeIcons = Array.from(
        activeBox.querySelectorAll('.ant-select-selection-item-remove, [aria-label="close" i], [aria-label*="remove" i], span, button, svg')
      ).filter((el) => {
        if (!isElementVisible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.width > 24 || r.height <= 0 || r.height > 24) return false;
        if (r.left > sr.right - 40) return false;
        const aria = (el.getAttribute("aria-label") || "").toLowerCase();
        if (aria.includes("delete") || aria.includes("trash") || aria.includes("filter")) return false;
        const t = (el.innerText || "").trim();
        const matchesClose = el.matches?.(".ant-select-selection-item-remove") || aria === "close" ||
                             (aria.includes("remove") && !aria.includes("filter")) ||
                             t === "×" || t === "✕" || t === "x" || el.tagName.toLowerCase() === "svg";
        if (!matchesClose) return false;
        const pill = el.closest('.ant-select-selection-item, [class*="chip" i], [class*="tag" i], [class*="pill" i]') || el.parentElement;
        if (!pill || !activeBox.contains(pill) || pill === activeBox) return false;
        if (pill.getBoundingClientRect().width >= sr.width - 10) return false;
        const pText = (pill.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!pText || pText.length > 80 || pText.includes(targetLow)) return false;
        if (pText.includes("tags") || pText.includes("users") || pText.includes("include")) return false;
        return true;
      });
      if (!closeIcons[0]) break;
      simulateClick(closeIcons[0]);
      await sleep(200);
    }
  }

  /** Extracts currently selected chip texts from `selectBox`, excluding any inline dropdown menu. */
  function getSelectedChipTexts(selectBox, excludeDropRoot = null) {
    const isPlaceholderText = (t) => /^(search(\.\.\.)?|select(\.\.\.)?|choose|all)$/i.test(t);
    const inDropdownMenu = (el) => Boolean(
      (excludeDropRoot && excludeDropRoot !== selectBox && excludeDropRoot.contains(el)) ||
      el?.closest?.('.ant-select-dropdown, [role="listbox"], [role="menu"], ul')
    );
    const items = Array.from(
      selectBox.querySelectorAll('.ant-select-selection-item, [class*="chip" i], [class*="tag" i], [class*="pill" i]')
    ).filter((el) => !inDropdownMenu(el));
    if (items.length > 0) {
      return items.map((el) => (el.innerText || el.textContent || "").replace(/[×✕]/g, "").trim()).filter((t) => t && !isPlaceholderText(t));
    }

    const textShowFilter = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4;
    const chunks = [];
    const walker = document.createTreeWalker(selectBox, textShowFilter, null);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || inDropdownMenu(parent) || parent.closest("input, button")) continue;
      const optContainer = parent.closest('label, [role="option"], .ant-select-item-option');
      if (optContainer && optContainer.querySelector('input[type="checkbox"], [role="checkbox"], [role="option"]')) continue;
      const rawText = (node.nodeValue || "").replace(/[×✕]/g, "");
      for (const part of rawText.split(/\r?\n+/)) {
        const t = part.trim();
        if (t && !isPlaceholderText(t)) chunks.push(t);
      }
    }
    return chunks;
  }

  /** Clicks outside active dropdown and dispatches Escape so portals close before next step. */
  async function closeOpenDropdown(drawer) {
    const header = findTextElements(drawer, "Filter by Custom Criteria", false)[0] || drawer;
    simulateClick(header);
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    await sleep(250);
  }

  function findAddFilterButton(drawer) {
    const els = Array.from(drawer.querySelectorAll('button, [role="button"], a, span, div')).filter((el) => {
      if (el.closest("[data-synch-overlay]") || !isElementVisible(el)) return false;
      const t = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      return t && !t.includes("another") && !t.includes("tag") && /^\+?\s*add\s+filter$/.test(t);
    });
    if (els.length === 0) return null;
    els.sort((a, b) => {
      const aClickable = a.matches?.('button, [role="button"], a') ? 0 : 1;
      const bClickable = b.matches?.('button, [role="button"], a') ? 0 : 1;
      if (aClickable !== bClickable) return aClickable - bClickable;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return els[0];
  }

  async function waitForRowSelectBox(drawer, rowLabel, defaultChipHint, maxAttempts = 4) {
    let liveDrawer = findDrawer() || drawer;
    let box = findRowSelectBox(liveDrawer, rowLabel, defaultChipHint);
    for (let i = 0; !box && i < maxAttempts; i++) {
      await sleep(200);
      liveDrawer = findDrawer() || drawer;
      box = findRowSelectBox(liveDrawer, rowLabel, defaultChipHint);
    }
    return box;
  }

  const FIELD_MENU_LANDMARKS = [
    "by listing info", "by account", "property name",
    "first reservation date", "last sync date", "sync on/off"
  ];

  function isDisabledOption(el) {
    if (!el || el.disabled === true || el.getAttribute("aria-disabled") === "true") return true;
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    return cls.includes("disabled");
  }

  /** Finds the field-type chooser dropdown popover opened near `fsEl`. */
  function findFieldMenuRoot(fsEl, curDrawer, baseInputs, desiredLabel) {
    const fsRect = fsEl.getBoundingClientRect();
    const stdDrop = findOpenDropdown(fsEl, curDrawer, baseInputs);
    const validStdDrop = (stdDrop && stdDrop !== fsEl && !stdDrop.contains(fsEl) && !stdDrop.closest("[data-synch-overlay]") &&
      !(stdDrop.innerText || "").includes("Filter by Custom Criteria") && !(stdDrop.innerText || "").includes("Apply Filter"))
      ? stdDrop
      : null;
    if (validStdDrop && validStdDrop.querySelector('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])')) {
      return validStdDrop;
    }

    const anchors = [];
    for (const kw of [...FIELD_MENU_LANDMARKS, desiredLabel.toLowerCase()]) {
      for (const el of findTextElements(document.body || document, kw, false)) {
        if (el.closest("[data-synch-overlay]") || el === fsEl || fsEl.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.top >= fsRect.top - 260 && r.top <= fsRect.bottom + 420 && Math.abs(r.left - fsRect.left) <= 260) anchors.push(el);
      }
    }

    let bestCard = null;
    let bestScore = -1;
    for (const anchor of anchors) {
      let cur = anchor.parentElement;
      while (cur && cur !== document.body && cur !== curDrawer && cur !== fsEl && !cur.contains(fsEl)) {
        const txt = cur.innerText || "";
        if (txt.includes("Filter by Custom Criteria") || txt.includes("Apply Filter")) break;
        const cr = cur.getBoundingClientRect();
        if (cr.width >= 110 && cr.width <= 380 && cr.height >= 90 && cr.height <= 560 &&
            Math.abs(cr.left - fsRect.left) <= 200 && cr.bottom >= fsRect.top - 220 && cr.top <= fsRect.bottom + 340) {
          const lowTxt = txt.toLowerCase();
          const kwHits = FIELD_MENU_LANDMARKS.filter((k) => lowTxt.includes(k)).length + (lowTxt.includes(desiredLabel.toLowerCase()) ? 1 : 0);
          const score = kwHits * 5 + (cur.scrollHeight > cur.clientHeight + 4 ? 10 : 0) + cr.height / 1000;
          if (kwHits >= 2 && score > bestScore) { bestScore = score; bestCard = cur; }
        }
        cur = cur.parentElement;
      }
    }
    return bestCard || validStdDrop;
  }

  /** Finds an enabled option row inside the field-type chooser matching `desiredLabel`. */
  function findFieldOptionInMenu(menuRoot, searchInp, desiredLabel) {
    if (!menuRoot) return null;
    const stdOpt = findOptionRowInDropdown(menuRoot, searchInp, desiredLabel, true);
    if (stdOpt && !isDisabledOption(stdOpt) && (stdOpt.innerText || "").trim().toLowerCase() === desiredLabel.toLowerCase()) {
      return stdOpt;
    }
    for (const tEl of findTextElements(menuRoot, desiredLabel, true)) {
      if (searchInp && (tEl === searchInp || searchInp.contains(tEl))) continue;
      let cur = tEl;
      let picked = isDisabledOption(tEl) ? null : tEl;
      for (let d = 0; d < 4 && cur && cur !== menuRoot; d++) {
        const cr = cur.getBoundingClientRect();
        const cTxt = (cur.innerText || "").trim().toLowerCase();
        if (cTxt.includes("by account") || cTxt.includes("by listing info") || cTxt.includes("property name")) break;
        if (cr.height >= 18 && cr.height <= 58 && cr.width >= 60 && cr.width <= 360 && !isDisabledOption(cur)) picked = cur;
        cur = cur.parentElement;
      }
      if (picked && isElementVisible(picked)) return picked;
    }
    return null;
  }

  /** Finds scrollable containers inside or wrapping `menuRoot`. */
  function getFieldScrollContainers(menuRoot, fsEl) {
    if (!menuRoot) return [];
    const nodes = [menuRoot, ...Array.from(menuRoot.querySelectorAll("*"))];
    let p = menuRoot.parentElement;
    for (let d = 0; d < 2 && p && p !== document.body && p !== fsEl && !p.contains(fsEl); d++) {
      if (p.getBoundingClientRect().width <= 420) nodes.push(p);
      p = p.parentElement;
    }
    return nodes
      .filter((el) => !el.closest("[data-synch-overlay]") && el.scrollHeight > el.clientHeight + 4 && el.clientHeight >= 50)
      .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
  }

  ns.reportDom = {
    findDrawer,
    findRowSelectBox,
    findFloatingSearchInputs,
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
  };
})();
