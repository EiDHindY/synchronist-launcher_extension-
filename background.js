// Synchronest Launcher & Operations Background Service Worker

// Helper: Open bookmarks into color-coded tab groups (Preserved 100%)
async function launchSynchronestBookmarks() {
  const searchResults = await chrome.bookmarks.search({ title: "Synchronest" });
  
  if (!searchResults || searchResults.length === 0) {
    console.error("Could not find a bookmark folder named 'Synchronest'");
    return { success: false, message: "Could not find a bookmark folder named 'Synchronest'" };
  }
  
  const synchronestFolder = searchResults.find(
    (node) => !node.url && node.title.trim().toLowerCase() === "synchronest"
  ) || searchResults.find((node) => !node.url);

  if (!synchronestFolder) {
    console.error("Could not find a bookmark folder named 'Synchronest'");
    return { success: false, message: "Could not find a bookmark folder named 'Synchronest'" };
  }
  
  const subTree = await chrome.bookmarks.getSubTree(synchronestFolder.id);
  const items = subTree[0]?.children;
  
  if (!items || items.length === 0) {
    return { success: false, message: "Synchronest folder is empty" };
  }

  const colors = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
  let colorIndex = 0;

  const openBookmarkGroup = async (bookmarks, title) => {
    const tabIds = [];
    for (const bookmark of bookmarks) {
      if (bookmark.url) {
        const tab = await chrome.tabs.create({ url: bookmark.url, active: false });
        tabIds.push(tab.id);
      }
    }
    
    if (tabIds.length > 0) {
      const groupId = await chrome.tabs.group({ tabIds: tabIds });
      const groupColor = colors[colorIndex % colors.length];
      
      await chrome.tabGroups.update(groupId, { 
        title: title,
        color: groupColor 
      });
      
      colorIndex++;
    }
  };

  // Direct bookmarks in root Synchronest folder
  const directBookmarks = items.filter((item) => item.url);
  if (directBookmarks.length > 0) {
    await openBookmarkGroup(directBookmarks, synchronestFolder.title || "Synchronest");
  }

  // Subfolders (e.g., Gmail, ClickUp, Slack)
  const subFolders = items.filter((item) => !item.url && item.children && item.children.length > 0);
  for (const folder of subFolders) {
    const folderBookmarks = folder.children.filter((child) => child.url);
    if (folderBookmarks.length > 0) {
      await openBookmarkGroup(folderBookmarks, folder.title);
    }
  }

  return { success: true };
}

// Injected Script: Automated search on pl_experts_dashboard, account card selection, and redirect
function automatePriceLabsAccountSwitch(targetEmail, targetName, finalDestination) {
  console.log(`[Synchronest] Automating account switch to ${targetName} (${targetEmail})...`);

  let overlay = document.getElementById("synchronest-status-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synchronest-status-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 18px;
      right: 24px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #3b82f6;
      border-radius: 8px;
      padding: 10px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
      z-index: 999999;
      display: flex;
      align-items: center;
      gap: 10px;
    `;
    overlay.innerHTML = `
      <span style="font-size: 16px;">⚡</span>
      <div>
        <strong style="color: #60a5fa; display: block; font-size: 12px;">Synchronest Automation</strong>
        <span id="synch-overlay-msg" style="font-size: 12px;">Searching for ${targetName}...</span>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const setStatus = (msg) => {
    const el = document.getElementById("synch-overlay-msg");
    if (el) el.textContent = msg;
  };

  const triggerInputChange = (input, value) => {
    input.focus();
    const valueSetter = Object.getOwnPropertyDescriptor(input, 'value')?.set;
    const proto = Object.getPrototypeOf(input);
    const protoSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (protoSetter && valueSetter !== protoSetter) {
      protoSetter.call(input, value);
    } else if (valueSetter) {
      valueSetter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
  };

  let attempts = 0;
  const maxAttempts = 60;

  const timer = setInterval(() => {
    attempts++;

    const searchInput = document.querySelector('input[placeholder*="Search" i], input[type="search"], input[type="text"]');
    const searchTerm = (targetEmail && targetEmail.trim().length > 0) ? targetEmail.trim() : targetName.trim();

    if (searchInput) {
      if (searchInput.value !== searchTerm) {
        setStatus(`Searching: ${searchTerm}`);
        triggerInputChange(searchInput, searchTerm);
      }

      const cleanEmail = (targetEmail || "").toLowerCase().trim();
      const cleanName = (targetName || "").toLowerCase().trim();

      const candidateCards = Array.from(document.querySelectorAll('div, a, tr, li, button'));
      const matches = candidateCards.filter((el) => {
        const text = (el.innerText || el.textContent || "").toLowerCase();
        const matchesTerm = (cleanEmail && text.includes(cleanEmail)) || (cleanName && text.includes(cleanName));
        return matchesTerm && text.length < 250 && el.offsetHeight > 20 && el.offsetWidth > 40;
      });

      if (matches.length > 0) {
        clearInterval(timer);

        // Find the actual card container (tile), walking up from matched text if needed
        let cardContainer = null;
        for (const m of matches) {
          let p = m;
          while (p && p !== document.body) {
            const isTile = p.classList.contains('ant-card') || 
                           p.getAttribute('role') === 'button' ||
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

        setStatus(`Found account! Switching...`);
        cardContainer.style.outline = "2px solid #10b981";

        setTimeout(() => {
          cardContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });

          const simulateFullClick = (el) => {
            if (!el) return;
            el.focus?.();
            el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
            el.click?.();
          };

          // Trigger clicks on both the container and any inner clickables
          simulateFullClick(cardContainer);
          const clickableChild = cardContainer.querySelector('a, button, [role="button"]');
          if (clickableChild && clickableChild !== cardContainer) {
            simulateFullClick(clickableChild);
          }
          if (matches[0] && matches[0] !== cardContainer) {
            simulateFullClick(matches[0]);
          }

          setStatus(`Account selected! Redirecting...`);

          let redirected = false;
          const navWatcher = setInterval(() => {
            if (!window.location.href.includes("pl_experts_dashboard")) {
              clearInterval(navWatcher);
              redirected = true;
              window.location.href = finalDestination;
            }
          }, 150);

          // Guaranteed fallback: If page hasn't navigated after 1.8s, force redirect to destination!
          setTimeout(() => {
            clearInterval(navWatcher);
            if (!redirected) {
              redirected = true;
              setStatus(`Redirecting...`);
              window.location.href = finalDestination;
            }
          }, 1800);
        }, 400);

        return;
      }
    }

    if (attempts >= maxAttempts) {
      clearInterval(timer);
      setStatus(`Could not find ${searchTerm}. Please select card manually.`);
      setTimeout(() => overlay?.remove(), 6000);
    }
  }, 200);
}

// Injected Script: Automated Listing Filter in Report Builder for Pacing
function automateReportBuilderFilter(targetEmail, targetName, accountType) {
  console.log(`[Synchronest] Automating Report Builder filter for ${targetName} (${targetEmail})...`);

  // UI Status Overlay
  let overlay = document.getElementById("synch-report-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-report-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 24px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #3b82f6;
      border-radius: 8px;
      padding: 10px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.6);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 10px;
    `;
    overlay.innerHTML = `
      <span style="font-size: 16px;">⚡</span>
      <div>
        <strong style="color: #60a5fa; display: block; font-size: 12px;">Synchronest Automation</strong>
        <span id="synch-report-msg" style="font-size: 12px;">Initializing Report Builder filter...</span>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const setStatus = (msg) => {
    const el = document.getElementById("synch-report-msg");
    if (el) el.textContent = msg;
    console.log(`[Synchronest Status] ${msg}`);
  };

  const isElementVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  };

  const simulateClick = (el) => {
    if (!el) return;
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    el.click();
  };

  // Helper: Find visible parent elements of text nodes matching needle (immune to sibling icons/SVGs)
  const findTextElements = (root, needle, exact = false) => {
    if (!root) return [];
    const lowNeedle = needle.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const seen = new Set();
    const matches = [];
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt) continue;
      const lowTxt = txt.toLowerCase();
      const ok = exact ? lowTxt === lowNeedle : lowTxt.includes(lowNeedle);
      if (ok && node.parentElement) {
        const el = node.parentElement;
        if (el.closest("#synch-report-overlay")) continue;
        if (!seen.has(el) && isElementVisible(el)) {
          seen.add(el);
          matches.push(el);
        }
      }
    }
    return matches;
  };

  // Helper: Universally locate the open filter drawer container
  const findDrawer = () => {
    const candidates = Array.from(document.querySelectorAll('div, section, aside, form, [role="dialog"], .ant-drawer, .ant-drawer-content')).filter(el => {
      if (el === document.body || el === document.documentElement || el.closest('#synch-report-overlay')) return false;
      const text = el.innerText || el.textContent || "";
      if (!text.includes("Filter by Custom Criteria") || !text.includes("Apply Filter")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 200 && rect.height > 200 && isElementVisible(el);
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      return candidates[0];
    }

    const applyBtns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(b => {
      return (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter";
    });

    for (const btn of applyBtns) {
      let p = btn.parentElement;
      while (p && p !== document.body) {
        const text = p.innerText || "";
        const rect = p.getBoundingClientRect();
        if (text.includes("Filter by Custom Criteria") && rect.height > 200 && rect.width > 200 && isElementVisible(p)) {
          return p;
        }
        p = p.parentElement;
      }
    }

    return null;
  };

  // Helper: Find the Users selection box in Row 2
  const findUsersSelectBox = (drawer) => {
    // 1. Direct search by "Alexander Katzman" text node inside drawer
    const alexEls = findTextElements(drawer, "Alexander Katzman", false);
    if (alexEls.length > 0) {
      const alexEl = alexEls[0];
      const semantic = alexEl.closest('.ant-select-selector, .ant-select, [role="combobox"]');
      if (semantic && drawer.contains(semantic) && semantic.getBoundingClientRect().width > 120 && !(semantic.innerText || "").includes("Users")) {
        return semantic;
      }
      let best = null;
      let cur = alexEl.parentElement;
      while (cur && cur !== drawer) {
        const txt = cur.innerText || "";
        if (txt.includes("Users") || txt.includes("Tags") || txt.includes("Filter by Custom Criteria")) break;
        const r = cur.getBoundingClientRect();
        if (r.width > 120 && r.height >= 24 && r.height <= 90) {
          best = cur;
        }
        cur = cur.parentElement;
      }
      return best || alexEl.parentElement;
    }

    // 2. Geometric search relative to the "Users" label/dropdown in Row 2
    let userEls = findTextElements(drawer, "Users", true);
    if (userEls.length === 0) {
      userEls = findTextElements(drawer, "Users", false).filter(el => {
        return (el.innerText || "").trim().toLowerCase() === "users";
      });
    }

    for (const uEl of userEls) {
      const uRect = uEl.getBoundingClientRect();
      let row = uEl.parentElement;
      while (row && row !== drawer) {
        const rText = row.innerText || "";
        if (rText.includes("Tags") || rText.includes("Filter by Custom Criteria")) break;
        const rowRect = row.getBoundingClientRect();
        if (rowRect.width > 280 && rowRect.height >= 26 && rowRect.height <= 140) {
          const rightBoxes = Array.from(row.querySelectorAll('*')).filter(el => {
            if (el === uEl || el.contains(uEl) || uEl.contains(el)) return false;
            const t = (el.innerText || "").trim();
            if (t === "Users") return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (uRect.top + uRect.height / 2)) < 35;
            const toRight = r.left >= uRect.right - 5;
            return sameBand && toRight && r.width > 120 && r.height >= 24 && r.height <= 90 && isElementVisible(el);
          });
          if (rightBoxes.length > 0) {
            const semantic = rightBoxes.find(b => b.matches('.ant-select-selector, .ant-select, [role="combobox"], input'));
            if (semantic) return semantic;
            rightBoxes.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);
            return rightBoxes[0];
          }
        }
        row = row.parentElement;
      }
    }

    return null;
  };

  // Helper: Find visible dropdown Search input
  const findDropdownSearchInput = () => {
    const inputs = Array.from(document.querySelectorAll('input')).filter(inp => {
      if (inp.closest('#synch-report-overlay')) return false;
      const rect = inp.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 15 || !isElementVisible(inp)) return false;
      const ph = (inp.getAttribute('placeholder') || '').toLowerCase();
      return ph.includes('search') || inp.type === 'search';
    });
    if (inputs.length > 0) {
      return inputs[inputs.length - 1];
    }
    return null;
  };

  // Helper: Isolate the dropdown container wrapping searchInput
  const findDropdownContainer = (searchInput, userBox, drawer) => {
    let p = searchInput.parentElement;
    let best = null;
    while (p && p !== document.body && p !== drawer && p !== userBox && !p.contains(userBox)) {
      const txt = p.innerText || "";
      if (txt.includes("Filter by Custom Criteria") || txt.includes("Apply Filter")) break;
      const r = p.getBoundingClientRect();
      if (r.height >= 90 && r.width >= 150 && r.width <= 800) {
        best = p;
      }
      p = p.parentElement;
    }
    return best || searchInput.parentElement?.parentElement || document;
  };

  // Helper: React-compatible typing WITHOUT pressing Enter
  const typeIntoInput = (input, text) => {
    input.focus();
    const prevValue = input.value;

    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(input, text);
    } else {
      input.value = text;
    }

    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === text ? "__synch_force__" : prevValue);
    }

    try {
      input.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: text, inputType: text ? 'insertText' : 'deleteContentBackward' }));
    } catch (e) {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const lastKey = text ? text.slice(-1) : 'Backspace';
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: lastKey }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: lastKey }));
  };

  // Helper: Find a clickable option row containing needle inside dropdownRoot
  const findOptionRowInDropdown = (dropdownRoot, searchInput, needle, exact = false) => {
    const lowNeedle = needle.toLowerCase();

    // 1. Check standard option/checkbox rows inside dropdownRoot
    const rowSelectors = 'label, li, [role="option"], [class*="checkbox-wrapper"], .ant-select-item, [class*="option"], [class*="item"], div';
    const rawRows = Array.from(dropdownRoot.querySelectorAll(rowSelectors)).filter(el => {
      if (el === dropdownRoot || el === searchInput || el.contains(searchInput)) return false;
      if (el.closest('#synch-report-overlay')) return false;
      if (!isElementVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.height < 18 || r.height > 75 || r.width < 80) return false;
      const txt = (el.innerText || el.textContent || "").trim().toLowerCase();
      if (!txt) return false;
      return exact ? txt === lowNeedle : txt.includes(lowNeedle);
    });

    if (rawRows.length > 0) {
      // Prefer rows with a checkbox/role, and smallest height/area (innermost option row)
      rawRows.sort((a, b) => {
        const aHasChk = a.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox') ? 0 : 1;
        const bHasChk = b.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox') ? 0 : 1;
        if (aHasChk !== bHasChk) return aHasChk - bHasChk;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return (ra.width * ra.height) - (rb.width * rb.height);
      });
      return rawRows[0];
    }

    // 2. Fallback via TreeWalker text node
    const textEls = findTextElements(dropdownRoot, needle, exact);
    for (const tEl of textEls) {
      if (tEl === searchInput || searchInput.contains(tEl)) continue;
      let cur = tEl;
      while (cur && cur !== dropdownRoot) {
        const r = cur.getBoundingClientRect();
        if (r.height >= 20 && r.height <= 65 && r.width > 80) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return tEl;
    }

    return null;
  };

  // Helper: Click checkbox inside an option row
  const toggleOptionRow = (row) => {
    const chk = row.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox');
    if (chk) {
      simulateClick(chk);
    } else {
      simulateClick(row);
    }
  };

  // Helper: Open Users list, uncheck Alexander, search client, select and apply
  const searchAndSelectClient = async (userBox, drawer, targetName, targetEmail) => {
    setStatus("Opening Users dropdown list...");

    // 1. Click selector box to open dropdown
    const clickTarget = userBox.querySelector('.ant-select-selector') || userBox;
    simulateClick(clickTarget);

    let searchInput = null;
    for (let i = 0; i < 8; i++) {
      await new Promise(r => setTimeout(r, 150));
      searchInput = findDropdownSearchInput();
      if (searchInput) break;
    }

    // Coordinate click fallback in the center-right of userBox if dropdown didn't open yet
    if (!searchInput) {
      const boxRect = userBox.getBoundingClientRect();
      const targetX = boxRect.left + boxRect.width * 0.55;
      const targetY = boxRect.top + boxRect.height * 0.5;
      const hitEl = document.elementFromPoint(targetX, targetY);
      if (hitEl && userBox.contains(hitEl)) {
        simulateClick(hitEl);
      }
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 150));
        searchInput = findDropdownSearchInput();
        if (searchInput) break;
      }
    }

    if (!searchInput) {
      setStatus("Could not open Users dropdown list. Please select manually.");
      setTimeout(() => overlay?.remove(), 8000);
      return;
    }

    const dropdownRoot = findDropdownContainer(searchInput, userBox, drawer);

    // 2. Uncheck "Alexander Katzman" at top of dropdown if currently selected
    const alexRow = findOptionRowInDropdown(dropdownRoot, searchInput, "Alexander Katzman", true);
    if (alexRow) {
      const alexInput = alexRow.querySelector('input[type="checkbox"]');
      const isAlexChecked = (alexInput && alexInput.checked) ||
                            alexRow.querySelector('.ant-checkbox-checked, [aria-checked="true"]') !== null ||
                            alexRow.getAttribute('aria-checked') === 'true' ||
                            (userBox.innerText || "").toLowerCase().includes("alexander katzman");
      if (isAlexChecked) {
        setStatus("Removing default user (Alexander Katzman)...");
        toggleOptionRow(alexRow);
        await new Promise(r => setTimeout(r, 250));
        // Verify and retry row click directly if input click didn't toggle
        if (alexInput && alexInput.checked) {
          simulateClick(alexRow);
          await new Promise(r => setTimeout(r, 250));
        }
      }
    }

    // 3. Build search queries
    const queries = [];
    if (targetName && targetName.trim().length > 0) {
      const cleanName = targetName.trim();
      queries.push(cleanName);
      const parts = cleanName.split(/\s+/).filter(w => w.length >= 3);
      if (parts.length > 1) {
        queries.push(parts[parts.length - 1]); // Last name
        queries.push(parts[0]);                 // First name
      }
    }
    if (targetEmail && targetEmail.includes("@")) {
      const emailUser = targetEmail.split("@")[0].trim();
      if (emailUser.length >= 3 && !queries.includes(emailUser)) {
        queries.push(emailUser);
      }
    }

    let matchedRow = null;
    for (const q of queries) {
      setStatus(`Searching Users list for: "${q}"...`);
      typeIntoInput(searchInput, q);

      for (let w = 0; w < 14; w++) {
        await new Promise(r => setTimeout(r, 200));
        matchedRow = findOptionRowInDropdown(dropdownRoot, searchInput, targetName || q, true) ||
                     findOptionRowInDropdown(dropdownRoot, searchInput, q, false);
        if (matchedRow) break;
      }

      if (matchedRow) break;
    }

    if (matchedRow) {
      const matchedText = (matchedRow.innerText || "").trim() || targetName;
      setStatus(`Found "${matchedText}"! Selecting...`);

      const matchInput = matchedRow.querySelector('input[type="checkbox"]');
      const isAlreadyChecked = (matchInput && matchInput.checked) ||
                               matchedRow.querySelector('.ant-checkbox-checked, [aria-checked="true"]') !== null;
      if (!isAlreadyChecked) {
        toggleOptionRow(matchedRow);
        await new Promise(r => setTimeout(r, 350));
        // Verify selection took effect; if not, click the row directly
        const boxTextLow = (userBox.innerText || "").toLowerCase();
        const isSelectedNow = (matchInput && matchInput.checked) ||
                              matchedRow.querySelector('.ant-checkbox-checked, [aria-checked="true"]') !== null ||
                              queries.some(q => boxTextLow.includes(q.toLowerCase()));
        if (!isSelectedNow) {
          simulateClick(matchedRow);
          await new Promise(r => setTimeout(r, 350));
        }
      }

      // Final check: ensure Alexander Katzman is not still in userBox (unless target user IS Alexander Katzman)
      const targetLow = (targetName || "").toLowerCase();
      if (!targetLow.includes("alexander") && (userBox.innerText || "").toLowerCase().includes("alexander katzman")) {
        typeIntoInput(searchInput, "");
        await new Promise(r => setTimeout(r, 450));
        const alexRowAgain = findOptionRowInDropdown(dropdownRoot, searchInput, "Alexander Katzman", true);
        if (alexRowAgain) {
          toggleOptionRow(alexRowAgain);
          await new Promise(r => setTimeout(r, 300));
        }
      }

      clickApply(drawer, matchedText);
    } else {
      typeIntoInput(searchInput, "");
      setStatus(`Could not find "${targetName}" in Users list. Please select manually.`);
      console.warn(`[Synchronest] No user match found for: ${targetName}`);
      setTimeout(() => overlay?.remove(), 12000);
    }
  };

  const clickApply = (drawer, clientLabel) => {
    setStatus("Applying filter to report...");
    const allButtons = Array.from(drawer.querySelectorAll('button, [role="button"]'));
    const applyBtn = allButtons.find(b => {
      const text = (b.innerText || b.textContent || "").trim().toLowerCase();
      return text === "apply filter";
    });

    const targetBtn = applyBtn || Array.from(document.querySelectorAll('button')).find(b => {
      return (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter";
    });

    if (targetBtn) {
      simulateClick(targetBtn);
      setStatus(`Filter applied for ${clientLabel || "client"}! Refreshing report...`);
      setTimeout(() => overlay?.remove(), 4000);
    } else {
      setStatus("Please click 'Apply Filter' button.");
      setTimeout(() => overlay?.remove(), 5000);
    }
  };

  let drawerHandled = false;
  const handleDrawer = async (drawer) => {
    if (drawerHandled) return;
    drawerHandled = true;
    setStatus("Filter drawer open. Setting up Users filter...");

    try {
      // Wait briefly/retry if rows finished rendering asynchronously inside drawer
      let userBox = null;
      for (let i = 0; i < 12; i++) {
        userBox = findUsersSelectBox(drawer);
        if (userBox) break;
        await new Promise(r => setTimeout(r, 250));
      }

      if (userBox) {
        await searchAndSelectClient(userBox, drawer, targetName, targetEmail);
      } else {
        const dText = (drawer.innerText || "").trim();
        const hasUsersTxt = dText.includes("Users");
        const hasAlexTxt = dText.includes("Alexander");
        console.warn("[Synchronest] Users select box not found. Drawer text:", dText);
        setStatus(`Could not locate Users field in filter drawer (Users=${hasUsersTxt}, Alex=${hasAlexTxt}). Please select manually.`);
        setTimeout(() => overlay?.remove(), 8000);
      }
    } catch (err) {
      console.error("[Synchronest] Filter error:", err);
      setStatus("Error configuring filter: " + err.message);
      setTimeout(() => overlay?.remove(), 6000);
    }
  };

  // Main unified execution loop (handles both already-open drawer and button click opening)
  let clickedFilterBtn = false;
  let ticks = 0;
  let drawerFirstSeenTick = null;

  const mainTimer = setInterval(() => {
    ticks++;

    const drawer = findDrawer();
    if (drawer) {
      if (drawerFirstSeenTick === null) drawerFirstSeenTick = ticks;
      const dText = drawer.innerText || "";
      const rowsReady = dText.includes("Users") || dText.includes("Alexander Katzman");
      const fallbackReady = dText.includes("Tags") && (ticks - drawerFirstSeenTick) >= 6;
      if (rowsReady || fallbackReady) {
        clearInterval(mainTimer);
        handleDrawer(drawer);
        return;
      }
    } else if (!clickedFilterBtn) {
      const buttons = Array.from(document.querySelectorAll('button'));
      const filterBtn = buttons.find(b => {
        const text = (b.innerText || b.textContent || "").toLowerCase();
        return text.includes("listing filter") && isElementVisible(b);
      });

      if (filterBtn) {
        clickedFilterBtn = true;
        setStatus("Opening Listing Filter drawer...");
        simulateClick(filterBtn);
      }
    }

    if (ticks > 65) {
      clearInterval(mainTimer);
      if (drawer) {
        handleDrawer(drawer);
      } else if (!clickedFilterBtn) {
        setStatus("Could not find Listing Filter button.");
        setTimeout(() => overlay?.remove(), 5000);
      } else {
        setStatus("Filter drawer did not open. Please filter manually.");
        setTimeout(() => overlay?.remove(), 5000);
      }
    }
  }, 250);
}


// Injected Script: Automated Synchronest tag verification & filter in Multi-Calendar for Last Booked Date
function automateMultiCalendarTagFilter() {
  console.log("[Synchronest] Verifying Multi-Calendar Synchronest tag filter...");

  // Status Overlay
  let overlay = document.getElementById("synch-multical-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-multical-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 24px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #10b981;
      border-radius: 8px;
      padding: 10px 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.6);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 10px;
    `;
    overlay.innerHTML = `
      <span style="font-size: 16px;">⚡</span>
      <div>
        <strong style="color: #34d399; display: block; font-size: 12px;">Synchronest Automation</strong>
        <span id="synch-multical-msg" style="font-size: 12px;">Checking Synchronest tag filter...</span>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const setStatus = (msg) => {
    const el = document.getElementById("synch-multical-msg");
    if (el) el.textContent = msg;
    console.log(`[Synchronest Multi-Calendar] ${msg}`);
  };

  const triggerInputChange = (input, value) => {
    input.focus();
    const valueSetter = Object.getOwnPropertyDescriptor(input, 'value')?.set;
    const proto = Object.getPrototypeOf(input);
    const protoSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (protoSetter && valueSetter !== protoSetter) {
      protoSetter.call(input, value);
    } else if (valueSetter) {
      valueSetter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }));
  };

  let checkCount = 0;
  const pollTimer = setInterval(async () => {
    checkCount++;

    const currentUrl = window.location.href;
    const hasTagInUrl = currentUrl.includes("tags=Synchronest");

    // Look for the Filters button on Multi-Calendar
    const filterBtn = Array.from(document.querySelectorAll('button')).find(b => {
      const text = (b.innerText || b.textContent || "").trim();
      return (text.startsWith("Filters") || text.includes("Filters")) && !text.toLowerCase().includes("quick");
    });

    const isFilterBadgeActive = filterBtn && (
      filterBtn.innerText.includes("1") || 
      filterBtn.innerText.includes("1X") || 
      filterBtn.innerText.includes("1 X") ||
      filterBtn.querySelector('.ant-badge, [class*="badge"]') !== null
    );

    // If tag is already applied via URL or UI badge, confirm and exit
    if (hasTagInUrl && isFilterBadgeActive) {
      clearInterval(pollTimer);
      setStatus("Synchronest tag filter active! Ready.");
      setTimeout(() => overlay?.remove(), 3500);
      return;
    }

    // If URL has the tag but table is still initializing, wait up to 12 checks (~2.4s)
    if (hasTagInUrl && checkCount <= 12) {
      return;
    }

    // If after 12 checks the filter is still not showing active, open drawer and apply manually
    if (checkCount > 12) {
      clearInterval(pollTimer);

      if (!filterBtn) {
        if (hasTagInUrl) {
          setStatus("Synchronest tag filter loaded from URL.");
        } else {
          setStatus("Filters button not found. Please verify tag manually.");
        }
        setTimeout(() => overlay?.remove(), 4000);
        return;
      }

      setStatus("Applying Synchronest tag filter...");
      filterBtn.click();

      let drawerAttempts = 0;
      const drawerTimer = setInterval(async () => {
        drawerAttempts++;

        const drawer = Array.from(document.querySelectorAll('.ant-drawer, .ant-modal, div')).find(el => {
          const text = (el.innerText || el.textContent || "");
          return text.includes("Filter Listings") && el.offsetHeight > 250;
        });

        if (drawer) {
          clearInterval(drawerTimer);

          // Find the tag multi-select component in the drawer
          const selects = Array.from(drawer.querySelectorAll('.ant-select'));
          const tagMultiSelect = selects.find(s => s.classList.contains('ant-select-multiple')) || selects[selects.length - 1];

          if (tagMultiSelect) {
            // Check if Synchronest is already selected
            const alreadySelected = (tagMultiSelect.innerText || tagMultiSelect.textContent || "").toLowerCase().includes("synchronest");
            if (alreadySelected) {
              const applyBtn = Array.from(drawer.querySelectorAll('button')).find(b => {
                return (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter";
              });
              if (applyBtn) applyBtn.click();
              setStatus("Synchronest tag filter active! Ready.");
              setTimeout(() => overlay?.remove(), 3500);
              return;
            }

            // Open dropdown
            const selectorBox = tagMultiSelect.querySelector('.ant-select-selector') || tagMultiSelect;
            selectorBox.click();
            await new Promise(r => setTimeout(r, 350));

            // Find dropdown on body
            const activeDropdown = Array.from(document.querySelectorAll('.ant-select-dropdown')).find(d => {
              const isHidden = d.classList.contains('ant-select-dropdown-hidden') || d.style.display === 'none';
              return !isHidden && d.offsetHeight > 40;
            });

            const searchInput = activeDropdown?.querySelector('input') || tagMultiSelect.querySelector('input');
            if (searchInput) {
              triggerInputChange(searchInput, "Synchronest");
              await new Promise(r => setTimeout(r, 400));
            }

            // Find and check Synchronest option
            const options = Array.from((activeDropdown || document).querySelectorAll('.ant-select-item, .ant-checkbox-wrapper, [role="option"]'));
            const synchOpt = options.find(el => {
              const text = (el.innerText || el.textContent || "").toLowerCase();
              return text.includes("synchronest") && el.offsetHeight > 15;
            });

            if (synchOpt) {
              const checkbox = synchOpt.querySelector('input[type="checkbox"]') || synchOpt.querySelector('.ant-checkbox') || synchOpt;
              if (checkbox.tagName === 'INPUT' && !checkbox.checked) {
                checkbox.click();
              } else {
                synchOpt.click();
              }
              await new Promise(r => setTimeout(r, 400));
            }

            // Click Apply Filter
            const applyBtn = Array.from(drawer.querySelectorAll('button')).find(b => {
              return (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter";
            });

            if (applyBtn) {
              applyBtn.click();
              setStatus("Synchronest tag applied! Refreshing calendar...");
              setTimeout(() => overlay?.remove(), 3500);
            } else {
              setTimeout(() => overlay?.remove(), 3000);
            }
          }
        }

        if (drawerAttempts > 25) {
          clearInterval(drawerTimer);
          setStatus("Filter drawer did not respond. Please filter manually.");
          setTimeout(() => overlay?.remove(), 4000);
        }
      }, 200);
    }
  }, 200);
}

// Handler for tasks: Last Booked Date and Pacing
async function launchClientTask(client, taskType) {
  if (!client) return { success: false, message: "No client provided" };

  if (taskType === "last_booked_date") {
    // If expert linked, filter to Synchronest tag; if master account, open all listings
    const multiCalUrl = client.accountType === "expert"
      ? "https://app.pricelabs.co/multicalendar?page_number=1&tags=Synchronest&tags_combination_type=include_all"
      : "https://app.pricelabs.co/multicalendar";

    if (client.accountType === "expert") {
      const tab = await chrome.tabs.create({ 
        url: "https://app.pricelabs.co/pl_experts_dashboard", 
        active: true 
      });

      const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
      await chrome.tabGroups.update(groupId, {
        title: `${client.name} — LBD`,
        color: "green"
      });

      let multiCalFilterInjected = false;
      const tabUpdateListener = (tabId, changeInfo, updatedTab) => {
        if (tabId === tab.id && changeInfo.status === "complete") {
          if (updatedTab.url && updatedTab.url.includes("pl_experts_dashboard")) {
            chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: automatePriceLabsAccountSwitch,
              args: [client.email, client.name, multiCalUrl]
            }).catch(console.error);
          } else if (updatedTab.url && (updatedTab.url.includes("/pricing") || updatedTab.url.includes("/dashboard"))) {
            chrome.tabs.update(tab.id, { url: multiCalUrl });
          } else if (updatedTab.url && updatedTab.url.includes("multicalendar")) {
            if (!multiCalFilterInjected) {
              multiCalFilterInjected = true;
              chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: automateMultiCalendarTagFilter
              }).catch(console.error);
            }
            chrome.tabs.onUpdated.removeListener(tabUpdateListener);
          }
        }
      };

      chrome.tabs.onUpdated.addListener(tabUpdateListener);
      setTimeout(() => chrome.tabs.onUpdated.removeListener(tabUpdateListener), 35000);

      return { 
        success: true, 
        message: `Auto-switching to ${client.name} in PriceLabs and opening Multi-Calendar (Synchronest tag)...` 
      };
    } else {
      const tab = await chrome.tabs.create({ url: multiCalUrl, active: true });
      const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
      await chrome.tabGroups.update(groupId, {
        title: `${client.name} — LBD`,
        color: "green"
      });
      return { success: true, message: `Opened Multi-Calendar for ${client.name}` };
    }
  } else if (taskType === "pacing") {
    const pricingFilteredUrl = "https://app.pricelabs.co/pricing?page_number=1&tags=Synchronest&tags_combination_type=include_all";
    const reportBuilderUrl = "https://app.pricelabs.co/report-builder/pl-expert/15045";
    const tabIds = [];

    // Tab 1: Pricing Dashboard filtered to Synchronest listings
    let tab1;
    if (client.accountType === "expert") {
      tab1 = await chrome.tabs.create({ 
        url: "https://app.pricelabs.co/pl_experts_dashboard", 
        active: false 
      });

      const tab1Listener = (tabId, changeInfo, updatedTab) => {
        if (tabId === tab1.id && changeInfo.status === "complete") {
          if (updatedTab.url && updatedTab.url.includes("pl_experts_dashboard")) {
            chrome.scripting.executeScript({
              target: { tabId: tab1.id },
              func: automatePriceLabsAccountSwitch,
              args: [client.email, client.name, pricingFilteredUrl]
            }).catch(console.error);
          } else if (updatedTab.url && (updatedTab.url.includes("/pricing") && !updatedTab.url.includes("tags=Synchronest"))) {
            chrome.tabs.update(tab1.id, { url: pricingFilteredUrl });
            chrome.tabs.onUpdated.removeListener(tab1Listener);
          } else if (updatedTab.url && updatedTab.url.includes("tags=Synchronest")) {
            chrome.tabs.onUpdated.removeListener(tab1Listener);
          }
        }
      };

      chrome.tabs.onUpdated.addListener(tab1Listener);
      setTimeout(() => chrome.tabs.onUpdated.removeListener(tab1Listener), 35000);
    } else {
      tab1 = await chrome.tabs.create({ 
        url: pricingFilteredUrl, 
        active: false 
      });
    }
    tabIds.push(tab1.id);

    // Tab 2: Report Builder (Pacing Performance Report)
    const tab2 = await chrome.tabs.create({ 
      url: reportBuilderUrl, 
      active: true,
      index: tab1.index + 1
    });
    tabIds.push(tab2.id);

    let tab2Executed = false;
    const executeReportFilter = (tabId) => {
      if (tab2Executed) return;
      tab2Executed = true;
      chrome.scripting.executeScript({
        target: { tabId: tabId },
        func: automateReportBuilderFilter,
        args: [client.email, client.name, client.accountType]
      }).catch(console.error);
    };

    const tab2Listener = (tabId, changeInfo, updatedTab) => {
      if (tabId === tab2.id && changeInfo.status === "complete") {
        executeReportFilter(tab2.id);
        chrome.tabs.onUpdated.removeListener(tab2Listener);
      }
    };

    chrome.tabs.onUpdated.addListener(tab2Listener);
    setTimeout(() => chrome.tabs.onUpdated.removeListener(tab2Listener), 35000);

    setTimeout(() => {
      chrome.tabs.get(tab2.id, (t) => {
        if (t && t.status === "complete" && !tab2Executed) {
          executeReportFilter(tab2.id);
        }
      });
    }, 1800);

    // Group both tabs into [🔵 Client Name — Pacing]
    const groupId = await chrome.tabs.group({ tabIds: tabIds });
    await chrome.tabGroups.update(groupId, {
      title: `${client.name} — Pacing`,
      color: "blue"
    });

    return { 
      success: true, 
      message: `Setting up Pacing Dashboard & Report for ${client.name}...` 
    };
  }

  return { success: false, message: "Unknown task type" };
}

// Runtime message listener from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "launch_bookmarks") {
    launchSynchronestBookmarks().then(sendResponse);
    return true;
  }
  
  if (request.action === "launch_task") {
    launchClientTask(request.client, request.taskType).then(sendResponse);
    return true;
  }
});
