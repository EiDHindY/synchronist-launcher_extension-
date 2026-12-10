// Synchronest Launcher & Operations Background Service Worker (v2.1)

const MASTER_ACCOUNT_EMAIL = "admin@synchronest.com";
const MASTER_USER_LABEL = "Synchronest";
const EXPERT_DEFAULT_TAG = "Synchronest";
const REPORT_BUILDER_URL = "https://app.pricelabs.co/report-builder/pl-expert/15045";
const PACING_DESK_URL = "https://desk.synchronest.com/";

// ============================================================================
// 1. Bundled Client Seeding & Merging (Preserves edits, never auto-deletes)
// ============================================================================

function normalizeClientKey(client) {
  if (!client) return "";
  if (client.accountType === "master") {
    return "master:" + (client.tag || client.name || "").trim().toLowerCase();
  }
  const email = (client.email || "").trim().toLowerCase();
  if (email) return "expert_email:" + email;
  return "expert_name:" + (client.name || "").trim().toLowerCase();
}

async function readBundledDefaultClients() {
  try {
    const url = chrome.runtime.getURL("default_clients.json");
    const resp = await fetch(url);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    // Missing or empty default_clients.json is valid (e.g. fresh clone without bundled roster)
    return [];
  }
}

async function seedBundledClientsIfNeeded() {
  const bundled = await readBundledDefaultClients();
  if (bundled.length === 0) return { seededCount: 0 };

  const stored = await chrome.storage.local.get(["clients", "removedClientKeys"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const existingKeys = new Set(existing.map(normalizeClientKey));
  const removedKeys = new Set(Array.isArray(stored.removedClientKeys) ? stored.removedClientKeys : []);
  const now = new Date().toISOString();

  let seededCount = 0;
  for (const item of bundled) {
    if (!item || !item.name) continue;
    const accountType = item.accountType === "master" ? "master" : "expert";
    const normalizedItem = {
      id: item.id || ("client_" + accountType + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7)),
      name: item.name.trim(),
      accountType,
      email: accountType === "master" ? MASTER_ACCOUNT_EMAIL : (item.email || "").trim(),
      tag: accountType === "master" ? (item.tag || item.name).trim() : EXPERT_DEFAULT_TAG,
      createdAt: item.createdAt || now,
      source: "bundled"
    };
    const key = normalizeClientKey(normalizedItem);
    if (key && !existingKeys.has(key) && !removedKeys.has(key)) {
      existingKeys.add(key);
      existing.push(normalizedItem);
      seededCount++;
    }
  }

  if (seededCount > 0) {
    await chrome.storage.local.set({ clients: existing });
  }
  return { seededCount, total: existing.length };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove(["syncProgress"]).catch(() => {});
  seedBundledClientsIfNeeded().catch(console.error);
  injectInterceptorIntoOpenDeskTabs().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.remove(["syncProgress"]).catch(() => {});
  seedBundledClientsIfNeeded().catch(console.error);
  injectInterceptorIntoOpenDeskTabs().catch(console.error);
});

// ============================================================================
// 2. Bookmark Group Launcher (100% Preserved)
// ============================================================================

async function launchSynchronestBookmarks() {
  const missingFolderMsg = "Create a Synchronest folder in your Chrome bookmarks first and add tabs to it in order to use the Launch Tabs button.";
  const emptyFolderMsg = "Your Synchronest bookmark folder is empty. Add tabs to it in order to use the Launch Tabs button.";

  const searchResults = await chrome.bookmarks.search({ title: "Synchronest" });
  const synchronestFolder = Array.isArray(searchResults)
    ? searchResults.find((node) => !node.url && node.title.trim().toLowerCase() === "synchronest") ||
      searchResults.find((node) => !node.url)
    : null;

  if (!synchronestFolder) {
    return { success: false, message: missingFolderMsg };
  }

  const subTree = await chrome.bookmarks.getSubTree(synchronestFolder.id);
  const items = subTree[0]?.children;

  if (!items || items.length === 0) {
    return { success: false, message: emptyFolderMsg };
  }

  const colors = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
  let colorIndex = 0;
  let openedGroups = 0;

  const openBookmarkGroup = async (bookmarks, title) => {
    const tabIds = [];
    for (const bookmark of bookmarks) {
      if (bookmark.url) {
        const tab = await chrome.tabs.create({ url: bookmark.url, active: false });
        tabIds.push(tab.id);
      }
    }

    if (tabIds.length > 0) {
      const groupId = await chrome.tabs.group({ tabIds });
      const groupColor = colors[colorIndex % colors.length];
      await chrome.tabGroups.update(groupId, {
        title: title,
        color: groupColor
      });
      colorIndex++;
      openedGroups++;
    }
  };

  const directBookmarks = items.filter((item) => item.url);
  if (directBookmarks.length > 0) {
    await openBookmarkGroup(directBookmarks, synchronestFolder.title || "Synchronest");
  }

  const subFolders = items.filter((item) => !item.url && item.children && item.children.length > 0);
  for (const folder of subFolders) {
    const folderBookmarks = folder.children.filter((child) => child.url);
    if (folderBookmarks.length > 0) {
      await openBookmarkGroup(folderBookmarks, folder.title);
    }
  }

  if (openedGroups === 0) {
    return { success: false, message: emptyFolderMsg };
  }

  return { success: true };
}

// ============================================================================
// 3. Injected Script: PriceLabs RM Partners Account Switcher
// ============================================================================

function automatePriceLabsAccountSwitch(targetEmail, targetName, finalDestination) {
  console.log(`[Synchronest] Switching PriceLabs account to ${targetName} (${targetEmail})...`);

  let overlay = document.getElementById("synchronest-status-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synchronest-status-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 18px;
      right: 24px;
      background: #0c0b0a;
      color: #f5f5f4;
      border: 1px solid rgba(212, 163, 115, 0.55);
      border-radius: 8px;
      padding: 10px 15px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 12px 28px rgba(0,0,0,0.65);
      z-index: 999999;
      display: flex;
      align-items: center;
      gap: 10px;
    `;
    overlay.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#f5f5f4"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div>
        <strong style="color: #d4a373; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Switching</strong>
        <span id="synch-overlay-msg" style="font-size: 12px; color: #f5f5f4;">Searching for ${targetName}...</span>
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
    const prevValue = input.value;
    const protoSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (protoSetter) {
      protoSetter.call(input, value);
    } else {
      input.value = value;
    }
    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === value ? "__synch_force__" : prevValue);
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter" }));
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

      const candidateCards = Array.from(document.querySelectorAll("div, a, tr, li, button"));
      const matches = candidateCards.filter((el) => {
        const text = (el.innerText || el.textContent || "").toLowerCase();
        const matchesTerm = cleanEmail ? text.includes(cleanEmail) : (cleanName && text.includes(cleanName));
        return matchesTerm && text.length < 250 && el.offsetHeight > 20 && el.offsetWidth > 40;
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

        setStatus(`Found ${targetName}! Switching...`);
        cardContainer.style.outline = "2px solid #10b981";

        setTimeout(() => {
          cardContainer.scrollIntoView({ behavior: "smooth", block: "center" });

          const simulateFullClick = (el) => {
            if (!el) return;
            el.focus?.();
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
            el.click?.();
          };

          simulateFullClick(cardContainer);
          const clickableChild = cardContainer.querySelector('a, button, [role="button"]');
          if (clickableChild && clickableChild !== cardContainer) {
            simulateFullClick(clickableChild);
          }
          if (matches[0] && matches[0] !== cardContainer) {
            simulateFullClick(matches[0]);
          }

          setStatus("Account selected! Redirecting...");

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
              setStatus("Redirecting...");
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

// ============================================================================
// 4. Injected Script: Automated Listing Filter in Report Builder (Expert + Master)
// ============================================================================

function automateReportBuilderFilter(targetEmail, targetName, accountType, targetTag) {
  const isMaster = accountType === "master";
  const resolvedTag = isMaster ? (targetTag || targetName || "").trim() : "synchronest";
  const resolvedUser = isMaster ? "" : (targetName || "").trim();

  console.log(`[Synchronest] Automating Report Builder (mode=${accountType}, tag=${resolvedTag}, user=${isMaster ? "REMOVE_USERS_ROW" : resolvedUser})...`);

  let overlay = document.getElementById("synch-report-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-report-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 24px;
      background: #171614;
      color: #fafaf9;
      border: 1px solid rgba(232, 180, 127, 0.55);
      border-radius: 8px;
      padding: 10px 14px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 12px 28px rgba(0,0,0,0.68);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 420px;
    `;
    overlay.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#fafaf9"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#141210" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div style="flex:1;min-width:0;">
        <strong style="color: #e8b47f; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Pacing Filter</strong>
        <span id="synch-report-msg" style="font-size: 12px; color: #fafaf9;">Initializing Report Builder filter...</span>
      </div>
      <button id="synch-report-close" type="button" title="Dismiss" style="background:transparent;border:none;color:#c7c0b7;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;display:none;">&times;</button>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector("#synch-report-close")?.addEventListener("click", () => overlay?.remove());
  }

  const setStatus = (msg, isError = false) => {
    const el = document.getElementById("synch-report-msg");
    if (el) {
      el.textContent = msg;
      el.style.color = isError ? "#fca5a5" : "#fafaf9";
    }
    const closeBtn = document.getElementById("synch-report-close");
    if (closeBtn) closeBtn.style.display = isError ? "inline-block" : "none";
    overlay.style.borderColor = isError ? "rgba(248, 113, 113, 0.75)" : "rgba(232, 180, 127, 0.55)";
    console.log(`[Synchronest Report] ${msg}`);
  };

  const isElementVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  };

  const simulateClick = (el) => {
    if (!el) return;
    el.focus?.();
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    el.click?.();
  };

  const findTextElements = (root, needle, exact = false) => {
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

  const findDrawer = () => {
    const candidates = Array.from(document.querySelectorAll('div, section, aside, form, [role="dialog"], .ant-drawer, .ant-drawer-content')).filter((el) => {
      if (el === document.body || el === document.documentElement || el.closest("#synch-report-overlay")) return false;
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
    return null;
  };

  const findRowSelectBox = (drawer, rowLabel, defaultChipHint) => {
    // 1. Direct label-row geometric search: find label ("Tags" or "Users") -> pick multi-select value box, NEVER including row trash button
    let labelEls = findTextElements(drawer, rowLabel, true);
    if (labelEls.length === 0) {
      labelEls = findTextElements(drawer, rowLabel, false).filter((el) => {
        return (el.innerText || "").trim().toLowerCase() === rowLabel.toLowerCase();
      });
    }

    const otherLabel = rowLabel === "Users" ? "Tags" : "Users";
    for (const lEl of labelEls) {
      const lRect = lEl.getBoundingClientRect();
      const leftDropdown = lEl.closest('.ant-select, [role="combobox"], [class*="select" i]');
      let minRight = leftDropdown ? leftDropdown.getBoundingClientRect().right - 2 : lRect.right + 10;

      let row = lEl.parentElement;
      while (row && row !== drawer) {
        const rText = row.innerText || "";
        if (rText.includes(otherLabel) || rText.includes("Filter by Custom Criteria")) break;
        const rowRect = row.getBoundingClientRect();
        if (rowRect.width > 280 && rowRect.height >= 26 && rowRect.height <= 160) {
          // Advance minRight past any middle operator dropdown (e.g., "Include All of T...")
          const opEls = findTextElements(row, "Include ", false);
          for (const opEl of opEls) {
            const opBox = opEl.closest('.ant-select, [role="combobox"], [class*="select" i]') || opEl;
            const opR = opBox.getBoundingClientRect();
            if (opR.width < 260 && opR.right > minRight && opR.right < rowRect.right - 140) {
              minRight = Math.max(minRight, opR.right - 2);
            }
          }

          // Identify the far-right trash/delete button on this row so no candidate box can include it
          const rowTrashCandidates = Array.from(row.querySelectorAll('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i], svg')).filter((el) => {
            if (!isElementVisible(el)) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 40;
            const t = (el.innerText || "").trim();
            const isExplicitTrash = el.matches?.('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i]');
            if (!isExplicitTrash && (r.right < rowRect.right - 56 || el.closest('.ant-select, [role="combobox"]'))) return false;
            return sameBand && r.left >= minRight + 100 && r.width >= 12 && r.width <= 58 && r.height >= 12 && r.height <= 58 && (!t || t.length <= 2 || /^(delete|trash|remove)$/i.test(t));
          });
          rowTrashCandidates.sort((a, b) => {
            const aExp = a.matches?.('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i]') ? 0 : 1;
            const bExp = b.matches?.('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i]') ? 0 : 1;
            if (aExp !== bExp) return aExp - bExp;
            return b.getBoundingClientRect().left - a.getBoundingClientRect().left;
          });
          const rowTrash = rowTrashCandidates[0] || null;
          const maxAllowedRight = rowTrash ? rowTrash.getBoundingClientRect().left - 2 : rowRect.right;

          const antBoxes = Array.from(row.querySelectorAll('.ant-select-selector, .ant-select, [role="combobox"]')).filter((el) => {
            if (el === leftDropdown || el.contains(lEl) || lEl.contains(el)) return false;
            if (rowTrash && (el === rowTrash || el.contains(rowTrash) || rowTrash.contains(el))) return false;
            const t = (el.innerText || "").trim();
            if (t === rowLabel || t.startsWith("Include ")) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 40;
            return sameBand && r.left >= minRight && r.right <= maxAllowedRight + 4 && r.width > 120 && r.height >= 24 && r.height <= 95 && isElementVisible(el);
          });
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

          const rightBoxes = Array.from(row.querySelectorAll("*")).filter((el) => {
            if (el === lEl || el.contains(lEl) || lEl.contains(el)) return false;
            if (rowTrash && (el === rowTrash || el.contains(rowTrash) || rowTrash.contains(el))) return false;
            const t = (el.innerText || "").trim();
            if (t === rowLabel || t.startsWith("Include ")) return false;
            const r = el.getBoundingClientRect();
            const sameBand = Math.abs((r.top + r.height / 2) - (lRect.top + lRect.height / 2)) < 40;
            return sameBand && r.left >= minRight && r.right <= maxAllowedRight + 4 && r.width > 120 && r.height >= 24 && r.height <= 95 && isElementVisible(el);
          });
          if (rightBoxes.length > 0) {
            rightBoxes.sort((a, b) => {
              const ra = a.getBoundingClientRect();
              const rb = b.getBoundingClientRect();
              if (Math.abs(rb.left - ra.left) > 40) return rb.left - ra.left;
              // Prefer elements containing an input or chip, then widest valid box safely left of rowTrash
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

    // 2. Chip hint fallback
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
  };

  const findFloatingSearchInputs = (selectBox, drawer, baselineInputs = null) => {
    const sRect = selectBox ? selectBox.getBoundingClientRect() : null;
    const isVisibleTextInp = (inp) => {
      if (!inp || inp.closest("#synch-report-overlay")) return false;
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
        if (cr.height >= 70 && cr.width >= 100 && cr.width <= 650 && (cur.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, [class*="option" i], label, li') !== null || cText.toLowerCase().includes("loading"))) {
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

    // 1. Prefer newly mounted inputs inside an option menu or newly mounted floating search inputs
    if (baselineInputs) {
      const freshInputs = filterValidDropdownInputs(allInputs.filter((inp) => !baselineInputs.has(inp)));
      if (freshInputs.length > 0) {
        const menuSearch = freshInputs.filter((inp) => isInOptionMenu(inp) && ((inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search"));
        if (menuSearch.length > 0) return [menuSearch[menuSearch.length - 1]];
        const searchLike = freshInputs.filter((inp) => (inp.getAttribute("placeholder") || "").toLowerCase().includes("search") || inp.type === "search");
        return [searchLike.length > 0 ? searchLike[searchLike.length - 1] : freshInputs[freshInputs.length - 1]];
      }
    }

    // 2. Fallback for pre-opened/stably-mounted dropdowns
    return filterValidDropdownInputs(allInputs);
  };

  // Detect ANY visible open dropdown card wrapping BOTH its search input and option list
  const findOpenDropdown = (selectBox, drawer, baselineInputs = null) => {
    const sRect = selectBox.getBoundingClientRect();
    const isNearSelect = (r) => {
      return r.bottom >= sRect.top - 50 && r.top <= sRect.bottom + 260 && Math.abs(r.left - sRect.left) < 240;
    };

    const climbFloatingCard = (startEl) => {
      let cur = startEl;
      let best = startEl;
      while (cur && cur !== document.body && cur !== drawer && cur !== selectBox && !cur.contains(selectBox)) {
        const txt = cur.innerText || "";
        if (txt.includes("Filter by Custom Criteria") || txt.includes("Apply Filter")) break;
        const r = cur.getBoundingClientRect();
        if (r.height >= 36 && r.width >= 100 && r.width <= 800 && isNearSelect(r)) {
          best = cur;
        }
        cur = cur.parentElement;
      }
      return best;
    };

    // 1. Prefer a floating/newly-mounted search input (handles body portals, in-drawer cards without ARIA roles, and wrappers)
    const floatingInputs = findFloatingSearchInputs(selectBox, drawer, baselineInputs);
    if (floatingInputs.length > 0) {
      const inp = floatingInputs[floatingInputs.length - 1];
      const card = climbFloatingCard(inp.parentElement || inp);
      if (card && card !== inp && isElementVisible(card)) return card;
      return inp.parentElement || inp;
    }

    // 2. Semantic Ant Design / ARIA popovers near selectBox; climb if [role="listbox"] only wraps inner items
    const antDrop = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden), [role="listbox"], [role="menu"]')).find((d) => {
      if (d === selectBox || d.closest("#synch-report-overlay") || d.contains(selectBox)) return false;
      const t = d.innerText || "";
      if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) return false;
      const r = d.getBoundingClientRect();
      return r.height > 40 && r.width > 120 && isElementVisible(d) && isNearSelect(r);
    });
    if (antDrop) {
      return climbFloatingCard(antDrop);
    }

    // 3. Fallback: any visible floating container near selectBox containing options/checkboxes/"loading"
    const candidates = Array.from(document.querySelectorAll("div, ul")).filter((el) => {
      if (el === document.body || el === drawer || el === selectBox || el.closest("#synch-report-overlay") || el.contains(selectBox)) return false;
      const t = el.innerText || "";
      if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.width > 650 || r.height < 36 || r.height > 600 || !isElementVisible(el)) return false;
      if (!isNearSelect(r)) return false;
      const hasOpts = el.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, [class*="option" i], label, li') !== null || t.toLowerCase().includes("loading");
      return hasOpts;
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      return climbFloatingCard(candidates[0]);
    }

    return null;
  };

  const findSearchInputInContext = (dropdownRoot, selectBox, drawer, baselineInputs = null) => {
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
  };

  const typeIntoInput = (input, text) => {
    input.focus();
    const prevValue = input.value;
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(input, text);
    } else {
      input.value = text;
    }
    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === text ? "__synch_force__" : prevValue);
    }
    try {
      input.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, data: text, inputType: text ? "insertText" : "deleteContentBackward" }));
    } catch (e) {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const lastKey = text ? text.slice(-1) : "Backspace";
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: lastKey }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: lastKey }));
  };

  const collectMatchingOptionRows = (dropdownRoot, searchInput, needle, exact = false) => {
    if (!needle || !dropdownRoot) return [];
    const lowNeedle = needle.toLowerCase();

    const rowSelectors = '.ant-select-item-option, [role="option"], .ant-select-item, .ant-checkbox-wrapper, label, li, [class*="option"], [class*="item"], div';
    const rawRows = Array.from(dropdownRoot.querySelectorAll(rowSelectors)).filter((el) => {
      if (el === dropdownRoot || el === searchInput || el.contains(searchInput)) return false;
      if (el.closest("#synch-report-overlay")) return false;
      if (!isElementVisible(el)) return false;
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
        if (!deduped.some((k) => k.contains(r) || r.contains(k))) {
          deduped.push(r);
        }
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
        if (r.height >= 20 && r.height <= 65 && r.width > 60) {
          chosen = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!wrapped.some((k) => k.contains(chosen) || chosen.contains(k))) {
        wrapped.push(chosen);
      }
    }

    return wrapped;
  };

  const findOptionRowInDropdown = (dropdownRoot, searchInput, needle, exact = false) => {
    return collectMatchingOptionRows(dropdownRoot, searchInput, needle, exact)[0] || null;
  };

  const isRowSelected = (row) => {
    if (!row) return false;
    const inp = row.querySelector('input[type="checkbox"], [role="checkbox"]');
    if (inp && (inp.checked || inp.getAttribute("aria-checked") === "true")) return true;
    const attrs = [row.getAttribute("aria-selected"), row.getAttribute("aria-checked")];
    if (attrs.includes("true")) return true;
    const cls = typeof row.className === "string" ? row.className : (row.getAttribute("class") || "");
    if (cls.includes("ant-select-item-option-selected") || cls.includes("ant-checkbox-checked")) return true;
    return row.querySelector('.ant-checkbox-checked, .ant-select-item-option-selected, [aria-checked="true"], [aria-selected="true"]') !== null;
  };

  const toggleOptionRow = (row) => {
    const chk = row.querySelector('input[type="checkbox"], [role="checkbox"], .ant-checkbox');
    simulateClick(chk || row);
  };

  // Click inline × remove buttons strictly inside unwanted chip pills (never box-clear or row-delete buttons)
  const clearNonMatchingChips = async (selectBox, primaryTarget, drawer = null, rowLabel = "") => {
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
        // Exclude far-right clear-all / dropdown-arrow / any button near right border
        if (r.left > sr.right - 40) return false;
        const aria = (el.getAttribute("aria-label") || "").toLowerCase();
        if (aria.includes("delete") || aria.includes("trash") || aria.includes("filter")) return false;
        const t = (el.innerText || "").trim();
        const matchesClose = el.matches?.('.ant-select-selection-item-remove') ||
                             aria === "close" ||
                             (aria.includes("remove") && !aria.includes("filter")) ||
                             t === "×" || t === "✕" || t === "x" || el.tagName.toLowerCase() === "svg";
        if (!matchesClose) return false;

        const pill = el.closest('.ant-select-selection-item, [class*="chip" i], [class*="tag" i], [class*="pill" i]') || el.parentElement;
        if (!pill || !activeBox.contains(pill) || pill === activeBox) return false;
        const pillRect = pill.getBoundingClientRect();
        if (pillRect.width >= sr.width - 10) return false;
        const pText = (pill.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!pText || pText.length > 80 || pText.includes(targetLow)) return false;
        if (pText.includes("tags") || pText.includes("users") || pText.includes("include")) return false;
        return true;
      });

      const toClick = closeIcons[0];
      if (!toClick) break;
      simulateClick(toClick);
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  const getSelectedChipTexts = (selectBox) => {
    const isPlaceholderText = (t) => /^(search|select(\.\.\.)?|choose|all)$/i.test(t);
    const items = Array.from(selectBox.querySelectorAll('.ant-select-selection-item, [class*="chip" i], [class*="tag" i], [class*="pill" i]'));
    if (items.length > 0) {
      return items
        .map((el) => (el.innerText || "").replace(/[×✕]/g, "").trim())
        .filter((t) => t && !isPlaceholderText(t));
    }
    const raw = (selectBox.innerText || "").replace(/[×✕]/g, "").trim();
    return raw && !isPlaceholderText(raw) ? [raw] : [];
  };

  const closeOpenDropdown = async (drawer) => {
    const header = findTextElements(drawer, "Filter by Custom Criteria", false)[0] || drawer;
    simulateClick(header);
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    await new Promise((r) => setTimeout(r, 250));
  };

  const replaceFilterRowValue = async (selectBox, drawer, rowLabel, fallbackDefaultChip, queries, primaryTarget, exactMatchOnly = false, selectAllExact = false) => {
    const targetLow = primaryTarget.toLowerCase();
    const initialChips = getSelectedChipTexts(selectBox);
    if (!selectAllExact && initialChips.length === 1 && initialChips[0].toLowerCase() === targetLow) {
      return { success: true, matchedText: initialChips[0], selectedCount: 1 };
    }

    // Clear any wrong chips cleanly via inline × first
    await clearNonMatchingChips(selectBox, primaryTarget, drawer, rowLabel);
    drawer = findDrawer() || drawer;
    if (selectBox.isConnected === false || !drawer.contains(selectBox)) {
      selectBox = findRowSelectBox(drawer, rowLabel, fallbackDefaultChip) || selectBox;
    }
    const afterClearChips = getSelectedChipTexts(selectBox);
    if (!selectAllExact && afterClearChips.length === 1 && afterClearChips[0].toLowerCase() === targetLow) {
      return { success: true, matchedText: afterClearChips[0], selectedCount: 1 };
    }

    setStatus(`Opening ${rowLabel} dropdown...`);
    const sr = selectBox.getBoundingClientRect();
    const rightSpaceHit = document.elementFromPoint(sr.left + sr.width * 0.62, sr.top + sr.height * 0.5);
    const arrowHit = document.elementFromPoint(sr.right - 8, sr.top + sr.height * 0.5);
    const clickTargets = [
      rightSpaceHit,
      selectBox.querySelector(".ant-select-selector"),
      selectBox.querySelector("input"),
      arrowHit,
      selectBox
    ].filter((el, idx, arr) => {
      if (!el || arr.indexOf(el) !== idx) return false;
      if (!selectBox.contains(el)) return false;
      if (el.closest('button[aria-label*="delete" i], button[aria-label*="trash" i], [aria-label*="remove filter" i]')) return false;
      return true;
    });

    const baselineInputs = new Set(Array.from(document.querySelectorAll("input")));
    let dropdownRoot = findOpenDropdown(selectBox, drawer, null);
    for (const target of clickTargets) {
      if (dropdownRoot || !drawer.contains(selectBox)) break;
      simulateClick(target);
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 175));
        dropdownRoot = findOpenDropdown(selectBox, drawer, baselineInputs);
        if (dropdownRoot || !drawer.contains(selectBox)) break;
      }
    }

    let searchInput = findSearchInputInContext(dropdownRoot, selectBox, drawer, baselineInputs);

    if (!dropdownRoot && !searchInput) {
      return { success: false, reason: `Could not open ${rowLabel} dropdown list.` };
    }

    // Wait up to ~5s if dropdown is still loading options ("Loading...")
    if (dropdownRoot) {
      for (let w = 0; w < 20; w++) {
        const dt = (dropdownRoot.innerText || "").toLowerCase();
        const hasOpts = dropdownRoot.querySelector('input[type="checkbox"], [role="checkbox"], [class*="checkbox" i], [role="option"], .ant-select-item-option, label') !== null;
        if (!dt.includes("loading") && (hasOpts || w > 6)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      searchInput = findSearchInputInContext(dropdownRoot, selectBox, drawer, baselineInputs) || searchInput;
    }

    // Also uncheck any stale default inside dropdown if inline × didn't clear it
    const remainingText = (selectBox.innerText || "").toLowerCase();
    const staleToUncheck = [fallbackDefaultChip, ...initialChips].filter(
      (txt) => txt && !targetLow.includes(txt.toLowerCase()) && remainingText.includes(txt.toLowerCase())
    );
    for (const stale of staleToUncheck) {
      if (searchInput) {
        typeIntoInput(searchInput, stale);
        await new Promise((r) => setTimeout(r, 350));
      }
      const staleRow = findOptionRowInDropdown(dropdownRoot || document, searchInput, stale, true) ||
                       findOptionRowInDropdown(dropdownRoot || document, searchInput, stale, false);
      if (staleRow) {
        if (isRowSelected(staleRow)) {
          toggleOptionRow(staleRow);
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }

    let matchedRows = [];
    for (const q of queries) {
      setStatus(`Searching ${rowLabel} for: "${q}"...`);
      if (searchInput) {
        typeIntoInput(searchInput, q);
      }

      for (let w = 0; w < 14; w++) {
        await new Promise((r) => setTimeout(r, 200));
        const activeDrop = findOpenDropdown(selectBox, drawer, baselineInputs) || dropdownRoot || document;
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
            await new Promise((r) => setTimeout(r, 150));
            const settleDrop = findOpenDropdown(selectBox, drawer, baselineInputs) || activeDrop;
            const settled = collectMatchingOptionRows(settleDrop, searchInput, primaryTarget, true);
            if (settled.length >= matchedRows.length) matchedRows = settled;
          }
          break;
        }
      }
      if (matchedRows.length > 0) break;
    }

    if (matchedRows.length === 0) {
      return { success: false, reason: `Could not find "${primaryTarget}" in ${rowLabel} list. Please select manually.` };
    }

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
      if (!targetRow) continue;

      if (!isRowSelected(targetRow)) {
        toggleOptionRow(targetRow);
        await new Promise((r) => setTimeout(r, 250));
        const liveDrawer = findDrawer() || drawer;
        const liveBox = liveDrawer.contains(selectBox) ? selectBox : (findRowSelectBox(liveDrawer, rowLabel, fallbackDefaultChip) || selectBox);
        const liveDrop = findOpenDropdown(liveBox, liveDrawer, baselineInputs) || dropdownRoot || document;
        const liveCandidates = collectMatchingOptionRows(liveDrop, searchInput, exactLbl, true);
        const liveMatchedRow = liveCandidates.find((c) => rowLabelOf(c) === exactLbl) ||
                               (targetRow.isConnected !== false ? targetRow : (liveCandidates[0] || targetRow));
        const hasChipAlready = getSelectedChipTexts(liveBox).includes(exactLbl) ||
                               (!selectAllExact && exactLabels.some((lbl) => (liveBox.innerText || "").toLowerCase().includes(lbl.toLowerCase())));
        if (!isRowSelected(liveMatchedRow) && !hasChipAlready) {
          simulateClick(liveMatchedRow);
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }

    return {
      success: true,
      matchedText: exactLabels.join(", "),
      selectedCount: exactLabels.length
    };
  };

  const buildQueries = (name, email) => {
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
      if (emailUser.length >= 3 && !queries.includes(emailUser)) {
        queries.push(emailUser);
      }
    }
    return queries;
  };

  const clickApply = (drawer, clientLabel) => {
    setStatus("Applying filter to report...");
    const allButtons = Array.from(drawer.querySelectorAll('button, [role="button"]'));
    const applyBtn = allButtons.find((b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter") ||
                     Array.from(document.querySelectorAll("button")).find((b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "apply filter");

    if (applyBtn) {
      simulateClick(applyBtn);
      setStatus(`Filter applied for ${clientLabel || "client"}! Refreshing report...`);
      setTimeout(() => overlay?.remove(), 3800);
    } else {
      setStatus("Could not find 'Apply Filter' button — please click Apply Filter manually.", true);
    }
  };

  // Delete a filter row (e.g., Users row for Master clients) via its right-side trash icon button
  const removeFilterRow = async (drawer, rowLabel, selectBox) => {
    if (!selectBox || !drawer.contains(selectBox)) return { success: true };

    setStatus(`Removing ${rowLabel} filter row...`);
    const sbRect = selectBox.getBoundingClientRect();
    const rowCenterY = sbRect.top + sbRect.height * 0.5;

    const hitTargets = [18, 26, 34, 42]
      .map((dx) => document.elementFromPoint(sbRect.right + dx, rowCenterY))
      .filter((el) => el && drawer.contains(el) && !selectBox.contains(el) && !el.closest("#synch-report-overlay"));

    const otherRowLabel = rowLabel === "Users" ? "Tags" : "Users";
    const semanticCandidates = Array.from(drawer.querySelectorAll('button, [role="button"], [aria-label*="delete" i], [aria-label*="remove" i], svg, span, i')).filter((el) => {
      if (selectBox.contains(el) || el.contains(selectBox) || el.closest("#synch-report-overlay")) return false;
      if (!isElementVisible(el)) return false;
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
      // Never click a trash button whose immediate parent row holds the OTHER filter label
      const pText = resolved.parentElement?.innerText || "";
      if (pText.includes(otherRowLabel) && !pText.includes(rowLabel)) continue;
      if (!clickPool.includes(resolved)) clickPool.push(resolved);
    }

    for (const target of clickPool) {
      simulateClick(target);
      for (let w = 0; w < 10; w++) {
        await new Promise((r) => setTimeout(r, 150));
        const liveDrawer = findDrawer() || drawer;
        const stillHasBox = selectBox.isConnected !== false && liveDrawer.contains(selectBox);
        if (!stillHasBox || !findRowSelectBox(liveDrawer, rowLabel, "")) {
          return { success: true };
        }
      }
    }

    return {
      success: false,
      reason: `Selected Tag, but could not click the trash icon to remove the ${rowLabel} row. Please delete ${rowLabel} and click Apply Filter.`
    };
  };

  const findAddFilterButton = (drawer) => {
    const els = Array.from(drawer.querySelectorAll('button, [role="button"], a, span, div')).filter((el) => {
      if (el.closest("#synch-report-overlay") || !isElementVisible(el)) return false;
      const t = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!t || t.includes("another") || t.includes("tag")) return false;
      return /^\+?\s*add\s+filter$/.test(t);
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
  };

  const ensureFilterRow = async (drawer, desiredLabel, valueHint) => {
    const existingBox = findRowSelectBox(drawer, desiredLabel, valueHint);
    if (existingBox) return { selectBox: existingBox, created: false };

    const addBtn = findAddFilterButton(drawer);
    if (!addBtn) {
      return {
        selectBox: null,
        reason: `Could not locate ${desiredLabel} field or "+ Add Filter" button in filter drawer. Please add manually.`
      };
    }

    setStatus(`Adding ${desiredLabel} filter row...`);
    const drawerRect = drawer.getBoundingClientRect();
    const baselineControls = new Set(Array.from(drawer.querySelectorAll('.ant-select, .ant-select-selector, [role="combobox"], select, button, [role="button"]')));

    simulateClick(addBtn);

    const excludedFieldTokens = new Set([
      "search", "listing filter", "by listing info", "by account",
      "property name", "listings", "pms", "group", "sub group",
      "sync on/off", "br size", "city", "first reservation date",
      "first sync date", "last sync date"
    ]);

    const pickNewFieldSelector = () => {
      drawer = findDrawer() || drawer;
      const liveAddBtn = findAddFilterButton(drawer);
      const liveAddRect = liveAddBtn && liveAddBtn.isConnected !== false ? liveAddBtn.getBoundingClientRect() : null;
      const maxBottom = liveAddRect && liveAddRect.height > 0 ? liveAddRect.top + 8 : Infinity;
      const otherLabel = desiredLabel === "Users" ? "tags" : "users";

      const isLeftSelectorCandidate = (el) => {
        if (!el || el === addBtn || addBtn.contains(el) || el.contains(addBtn) || el.closest("#synch-report-overlay")) return false;
        if (el.closest('.ant-select-dropdown, [role="listbox"], [role="menu"], ul')) return false;
        if (!isElementVisible(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 70 || r.width > 280 || r.height < 20 || r.height > 64) return false;
        if (r.left > drawerRect.left + drawerRect.width * 0.42) return false;
        if (r.bottom > maxBottom) return false;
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
      // PriceLabs custom "[Select]" boxes may use plain <div> wrappers without AntD/ARIA classes
      for (const sEl of findTextElements(drawer, "Select", true)) {
        let cur = sEl;
        let chosen = null;
        for (let depth = 0; depth < 5 && cur && cur !== drawer; depth++) {
          const cr = cur.getBoundingClientRect();
          if (cr.width >= 75 && cr.width <= 280 && cr.height >= 22 && cr.height <= 64 &&
              cr.left <= drawerRect.left + drawerRect.width * 0.42) {
            chosen = cur;
            if (cur.matches?.('.ant-select-selector, .ant-select, [role="combobox"], button, [role="button"]')) break;
          }
          cur = cur.parentElement;
        }
        candidateSet.add(chosen || sEl);
      }

      const sortCandidates = (list) => list.sort((a, b) => {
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

      const valid = Array.from(candidateSet).filter((el) => isLeftSelectorCandidate(el));
      if (valid.length > 0) return sortCandidates(valid)[0];
      return null;
    };

    let fieldSelector = null;
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 200));
      drawer = findDrawer() || drawer;
      const directBox = findRowSelectBox(drawer, desiredLabel, valueHint);
      if (directBox) return { selectBox: directBox, created: true };
      fieldSelector = pickNewFieldSelector();
      if (fieldSelector) break;
    }

    if (!fieldSelector) {
      return {
        selectBox: null,
        reason: `Clicked "+ Add Filter", but could not find the new filter selector for ${desiredLabel}. Please select manually.`
      };
    }

    const menuLandmarks = ["by listing info", "by account", "property name", "first reservation date", "last sync date", "sync on/off"];

    const isDisabledOption = (el) => {
      if (!el) return true;
      if (el.disabled === true || el.getAttribute("aria-disabled") === "true") return true;
      const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
      return cls.includes("disabled");
    };

    const findFieldMenuRoot = (fsEl, curDrawer, baseInputs) => {
      const fsRect = fsEl.getBoundingClientRect();
      const stdDrop = findOpenDropdown(fsEl, curDrawer, baseInputs);
      const validStdDrop = (stdDrop && stdDrop !== fsEl && !stdDrop.contains(fsEl) && !stdDrop.closest("#synch-report-overlay") &&
        !(stdDrop.innerText || "").includes("Filter by Custom Criteria") && !(stdDrop.innerText || "").includes("Apply Filter"))
        ? stdDrop
        : null;
      if (validStdDrop && validStdDrop.querySelector('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])')) {
        return validStdDrop;
      }

      const anchors = [];
      const docSearchRoot = document.body || document;
      for (const kw of [...menuLandmarks, desiredLabel.toLowerCase()]) {
        for (const el of findTextElements(docSearchRoot, kw, false)) {
          if (el.closest("#synch-report-overlay") || el === fsEl || fsEl.contains(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.top >= fsRect.top - 260 && r.top <= fsRect.bottom + 420 && Math.abs(r.left - fsRect.left) <= 260) {
            anchors.push(el);
          }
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
            const kwHits = menuLandmarks.filter((k) => lowTxt.includes(k)).length + (lowTxt.includes(desiredLabel.toLowerCase()) ? 1 : 0);
            const hasScroll = cur.scrollHeight > cur.clientHeight + 4 ? 10 : 0;
            const score = kwHits * 5 + hasScroll + cr.height / 1000;
            if (kwHits >= 2 && score > bestScore) {
              bestScore = score;
              bestCard = cur;
            }
          }
          cur = cur.parentElement;
        }
      }
      return bestCard || validStdDrop;
    };

    const findFieldOptionInMenu = (menuRoot, searchInp) => {
      if (!menuRoot) return null;
      const stdOpt = findOptionRowInDropdown(menuRoot, searchInp, desiredLabel, true);
      if (stdOpt && !isDisabledOption(stdOpt)) {
        const st = (stdOpt.innerText || "").trim().toLowerCase();
        if (st === desiredLabel.toLowerCase()) return stdOpt;
      }

      const candidates = findTextElements(menuRoot, desiredLabel, true);
      for (const tEl of candidates) {
        if (searchInp && (tEl === searchInp || searchInp.contains(tEl))) continue;
        let cur = tEl;
        let picked = isDisabledOption(tEl) ? null : tEl;
        for (let d = 0; d < 4 && cur && cur !== menuRoot; d++) {
          const cr = cur.getBoundingClientRect();
          const cTxt = (cur.innerText || "").trim().toLowerCase();
          if (cTxt.includes("by account") || cTxt.includes("by listing info") || cTxt.includes("property name")) break;
          if (cr.height >= 18 && cr.height <= 58 && cr.width >= 60 && cr.width <= 360 && !isDisabledOption(cur)) {
            picked = cur;
          }
          cur = cur.parentElement;
        }
        if (picked && isElementVisible(picked)) return picked;
      }
      return null;
    };

    const getScrollContainers = (menuRoot, fsEl) => {
      if (!menuRoot) return [];
      const nodes = [menuRoot, ...Array.from(menuRoot.querySelectorAll("*"))];
      let p = menuRoot.parentElement;
      for (let d = 0; d < 2 && p && p !== document.body && p !== fsEl && !p.contains(fsEl); d++) {
        if (p.getBoundingClientRect().width <= 420) nodes.push(p);
        p = p.parentElement;
      }
      return nodes
        .filter((el) => !el.closest("#synch-report-overlay") && el.scrollHeight > el.clientHeight + 4 && el.clientHeight >= 50)
        .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
    };

    if (fieldSelector.tagName === "SELECT") {
      const opt = Array.from(fieldSelector.options || []).find((o) => (o.text || "").trim().toLowerCase() === desiredLabel.toLowerCase()) ||
                  Array.from(fieldSelector.options || []).find((o) => (o.text || "").trim().toLowerCase().includes(desiredLabel.toLowerCase()));
      if (opt) {
        fieldSelector.value = opt.value;
        fieldSelector.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else {
      const baselineInputs = new Set(Array.from(document.querySelectorAll("input")));
      const fsRect = fieldSelector.getBoundingClientRect();

      // Clicking "+ Add Filter" in PriceLabs often auto-opens the field menu immediately — give portals a moment before clicking
      let fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs);
      for (let pre = 0; pre < 2 && !fieldMenu; pre++) {
        await new Promise((r) => setTimeout(r, 150));
        fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs);
      }
      if (!fieldMenu) {
        const centerHit = document.elementFromPoint(fsRect.left + fsRect.width * 0.45, fsRect.top + fsRect.height * 0.5);
        const clickTargets = [centerHit, fieldSelector.querySelector?.(".ant-select-selector"), fieldSelector]
          .filter((el, idx, arr) => el && arr.indexOf(el) === idx && !el.closest("#synch-report-overlay"));

        for (const trig of clickTargets) {
          if (fieldMenu) break;
          simulateClick(trig);
          for (let w = 0; w < 6; w++) {
            await new Promise((r) => setTimeout(r, 150));
            fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs);
            if (fieldMenu) break;
          }
        }
      }

      let matchedFieldOpt = null;
      if (fieldMenu) {
        const searchInp = findSearchInputInContext(fieldMenu, fieldSelector, drawer, baselineInputs);
        if (searchInp) {
          typeIntoInput(searchInp, desiredLabel);
          await new Promise((r) => setTimeout(r, 250));
          fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs) || fieldMenu;
        }

        for (let scrollStep = 0; scrollStep < 18; scrollStep++) {
          fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs) || fieldMenu;
          matchedFieldOpt = findFieldOptionInMenu(fieldMenu, searchInp);
          const activeScroller = getScrollContainers(fieldMenu, fieldSelector)[0] || null;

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
            await new Promise((r) => setTimeout(r, 80));
            if (matchedFieldOpt.isConnected === false) {
              fieldMenu = findFieldMenuRoot(fieldSelector, drawer, baselineInputs) || fieldMenu;
              matchedFieldOpt = findFieldOptionInMenu(fieldMenu, searchInp) || matchedFieldOpt;
            }
            break;
          }

          if (activeScroller && activeScroller.scrollTop + activeScroller.clientHeight < activeScroller.scrollHeight - 2) {
            const stepPx = Math.max(120, Math.floor((activeScroller.clientHeight || 220) * 0.72));
            activeScroller.scrollTop = Math.min(activeScroller.scrollHeight, activeScroller.scrollTop + stepPx);
            activeScroller.dispatchEvent(new Event("scroll", { bubbles: true }));
            try {
              activeScroller.dispatchEvent(new WheelEvent("wheel", { deltaY: stepPx, bubbles: true, cancelable: true }));
            } catch (e) {}
            setStatus(`Scrolling filter list to find ${desiredLabel}...`);
            await new Promise((r) => setTimeout(r, 160));
          } else if (scrollStep === 0) {
            await new Promise((r) => setTimeout(r, 150));
          } else {
            break;
          }
        }
      }

      if (!matchedFieldOpt) {
        const floatingMatches = findTextElements(document.body || document, desiredLabel, true).filter((el) => {
          if (fieldSelector.contains(el) || el.contains(fieldSelector) || el.closest("#synch-report-overlay") || isDisabledOption(el)) return false;
          const er = el.getBoundingClientRect();
          return er.top >= fsRect.top - 220 && er.top <= fsRect.bottom + 420 && Math.abs(er.left - fsRect.left) < 260;
        });
        if (floatingMatches.length > 0) {
          matchedFieldOpt = floatingMatches[0];
          matchedFieldOpt.scrollIntoView?.({ block: "center", inline: "nearest" });
        }
      }

      if (!matchedFieldOpt) {
        return {
          selectBox: null,
          reason: `Added a new filter row, but could not select "${desiredLabel}". Please select manually.`
        };
      }

      setStatus(`Selecting "${desiredLabel}" filter type...`);
      toggleOptionRow(matchedFieldOpt);
      await new Promise((r) => setTimeout(r, 150));
      drawer = findDrawer() || drawer;
      if (!findRowSelectBox(drawer, desiredLabel, valueHint) && matchedFieldOpt.isConnected !== false) {
        const innerLabel = findTextElements(matchedFieldOpt, desiredLabel, true)[0];
        if (innerLabel && innerLabel !== matchedFieldOpt) {
          simulateClick(innerLabel);
        }
      }
    }

    for (let w = 0; w < 14; w++) {
      await new Promise((r) => setTimeout(r, 200));
      drawer = findDrawer() || drawer;
      const newBox = findRowSelectBox(drawer, desiredLabel, valueHint);
      if (newBox) return { selectBox: newBox, created: true };
    }

    return {
      selectBox: null,
      reason: `Selected "${desiredLabel}" filter type, but could not locate its value selector. Please select manually.`
    };
  };

  const waitForRowSelectBox = async (drawer, rowLabel, defaultChipHint, maxAttempts = 4) => {
    let liveDrawer = findDrawer() || drawer;
    let box = findRowSelectBox(liveDrawer, rowLabel, defaultChipHint);
    for (let i = 0; !box && i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 200));
      liveDrawer = findDrawer() || drawer;
      box = findRowSelectBox(liveDrawer, rowLabel, defaultChipHint);
    }
    return box;
  };

  let drawerHandled = false;
  const handleDrawer = async (drawer) => {
    if (drawerHandled) return;
    drawerHandled = true;
    setStatus("Filter drawer open. Configuring filters...");

    try {
      // Wait if drawer shows Loading first
      for (let w = 0; w < 20; w++) {
        drawer = findDrawer() || drawer;
        const dt = (drawer.innerText || "").toLowerCase();
        if (!dt.includes("loading")) break;
        await new Promise((r) => setTimeout(r, 250));
      }

      // 1. Both Master & Expert require the Tags row first (Master=<client tag>, Expert="synchronest")
      const tagEnsure = await ensureFilterRow(drawer, "Tags", "synchronest");
      drawer = findDrawer() || drawer;
      if (!tagEnsure.selectBox) {
        setStatus(tagEnsure.reason || `Could not locate Tags field for "${resolvedTag}". Please select manually.`, true);
        return;
      }

      const tagParts = resolvedTag.split(/\s+/).filter((w) => w.length >= 3);
      const tagQueries = isMaster
        ? (tagParts.length > 1 ? [resolvedTag, tagParts[0]] : [resolvedTag])
        : ["synchronest"];
      const tagRes = await replaceFilterRowValue(tagEnsure.selectBox, drawer, "Tags", "", tagQueries, resolvedTag, true, !isMaster);
      drawer = findDrawer() || drawer;
      if (!tagRes.success) {
        setStatus(tagRes.reason, true);
        return;
      }
      await closeOpenDropdown(drawer);

      // When multiple Synchronest capitalization variants are checked on PriceLabs, switch "Include All" -> "Include Any" if present
      if (!isMaster && (tagRes.selectedCount || 0) > 1) {
        drawer = findDrawer() || drawer;
        const freshTagBox = findRowSelectBox(drawer, "Tags", "") || tagEnsure.selectBox;
        const tbRect = freshTagBox.getBoundingClientRect();
        const opBox = findTextElements(drawer, "Include All", false)
          .map((el) => el.closest('.ant-select, [role="combobox"], [class*="select" i], button') || el)
          .find((el) => {
            const r = el.getBoundingClientRect();
            return Math.abs((r.top + r.height * 0.5) - (tbRect.top + tbRect.height * 0.5)) < 40 && r.right <= tbRect.left + 8 && r.width < 260;
          });
        if (opBox) {
          const preAnyMatches = new Set(findTextElements(document.body || document, "Include Any", false));
          simulateClick(opBox);
          await new Promise((r) => setTimeout(r, 250));
          const obRect = opBox.getBoundingClientRect();
          const opDrop = findOpenDropdown(opBox, drawer, null);
          const allAny = findTextElements(document.body || document, "Include Any", false).filter((el) => {
            if (opBox.contains(el) || el.closest("#synch-report-overlay")) return false;
            const r = el.getBoundingClientRect();
            return r.width > 40 && r.height >= 16 && r.height <= 60 &&
                   r.top >= obRect.top - 40 && r.top <= obRect.bottom + 240 && Math.abs(r.left - obRect.left) < 140;
          });
          const anyOpt = (opDrop && findOptionRowInDropdown(opDrop, null, "Include Any", false)) ||
            allAny.find((el) => !preAnyMatches.has(el)) ||
            allAny.find((el) => !drawer.contains(el));
          if (anyOpt) {
            simulateClick(anyOpt);
            await new Promise((r) => setTimeout(r, 200));
          }
          await closeOpenDropdown(findDrawer() || drawer);
        }
      }

      if (isMaster) {
        // Master clients filter strictly by Client Tag; delete the Users row (trash icon) if present
        const currentUserBox = await waitForRowSelectBox(drawer, "Users", "Alexander Katzman");
        drawer = findDrawer() || drawer;
        if (currentUserBox) {
          const rmRes = await removeFilterRow(drawer, "Users", currentUserBox);
          drawer = findDrawer() || drawer;
          if (!rmRes.success) {
            setStatus(rmRes.reason, true);
            return;
          }
        }

        await closeOpenDropdown(drawer);
        clickApply(drawer, resolvedTag);
        return;
      }

      // 2. Expert clients require Users row (add via "+ Add Filter" if removed by an earlier Master run)
      let userBox = await waitForRowSelectBox(drawer, "Users", "Alexander Katzman");
      drawer = findDrawer() || drawer;
      if (!userBox) {
        const userEnsure = await ensureFilterRow(drawer, "Users", "Alexander Katzman");
        drawer = findDrawer() || drawer;
        if (!userEnsure.selectBox) {
          setStatus(userEnsure.reason, true);
          return;
        }
        userBox = userEnsure.selectBox;
      }

      const userQueries = buildQueries(resolvedUser, targetEmail);
      const userRes = await replaceFilterRowValue(userBox, drawer, "Users", "Alexander Katzman", userQueries, resolvedUser);
      drawer = findDrawer() || drawer;
      if (!userRes.success) {
        setStatus(userRes.reason, true);
        return;
      }

      await closeOpenDropdown(drawer);
      clickApply(drawer, userRes.matchedText);
    } catch (err) {
      console.error("[Synchronest] Filter error:", err);
      setStatus("Error configuring filter: " + err.message, true);
    }
  };

  let clickedFilterBtn = false;
  let ticks = 0;
  let drawerFirstSeenTick = null;

  const mainTimer = setInterval(() => {
    ticks++;

    const drawer = findDrawer();
    if (drawer) {
      if (drawerFirstSeenTick === null) drawerFirstSeenTick = ticks;
      const dText = drawer.innerText || "";
      const rowsReady = isMaster
        ? (dText.includes("Tags") && (dText.includes("Users") || (ticks - drawerFirstSeenTick) >= 4))
        : (dText.includes("Tags") && dText.includes("Users"));
      const fallbackReady = (dText.includes("Tags") || dText.includes("Add Filter") || dText.includes("Clear Filter")) &&
                            !dText.toLowerCase().includes("loading") &&
                            (ticks - drawerFirstSeenTick) >= 6;
      if (rowsReady || fallbackReady) {
        clearInterval(mainTimer);
        handleDrawer(drawer);
        return;
      }
    } else if (!clickedFilterBtn) {
      const buttons = Array.from(document.querySelectorAll("button"));
      const filterBtn = buttons.find((b) => (b.innerText || b.textContent || "").toLowerCase().includes("listing filter") && isElementVisible(b));
      if (filterBtn) {
        clickedFilterBtn = true;
        setStatus("Opening Listing Filter drawer...");
        simulateClick(filterBtn);
      }
    }

    if (ticks > 80) {
      clearInterval(mainTimer);
      if (drawer) {
        handleDrawer(drawer);
      } else {
        setStatus(clickedFilterBtn ? "Filter drawer did not open. Please filter manually." : "Could not find Listing Filter button.", true);
      }
    }
  }, 250);
}

// ============================================================================
// 5. Injected Script: Multi-Calendar Tag Verification (Expert & Master)
// ============================================================================

function automateMultiCalendarTagFilter(requiredTag = "Synchronest") {
  const tagName = (requiredTag || "Synchronest").trim();
  const tagLower = tagName.toLowerCase();
  console.log(`[Synchronest] Verifying Multi-Calendar tag filter: ${tagName}`);

  let overlay = document.getElementById("synch-multical-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-multical-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 24px;
      background: #0c0b0a;
      color: #f5f5f4;
      border: 1px solid rgba(74, 222, 128, 0.5);
      border-radius: 8px;
      padding: 10px 15px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 12px 28px rgba(0,0,0,0.68);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 10px;
    `;
    overlay.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#f5f5f4"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div>
        <strong style="color: #4ade80; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Multi-Calendar</strong>
        <span id="synch-multical-msg" style="font-size: 12px; color: #f5f5f4;">Checking "${tagName}" tag filter...</span>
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
    const prevValue = input.value;
    const protoSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (protoSetter) {
      protoSetter.call(input, value);
    } else {
      input.value = value;
    }
    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === value ? "__synch_force__" : prevValue);
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  let checkCount = 0;
  const pollTimer = setInterval(async () => {
    checkCount++;

    const params = new URLSearchParams(window.location.search);
    const urlTags = (params.get("tags") || "").toLowerCase();
    const hasTagInUrl = urlTags.split(",").map((t) => t.trim()).includes(tagLower);

    const filterBtn = Array.from(document.querySelectorAll("button")).find((b) => {
      const text = (b.innerText || b.textContent || "").trim();
      return text.includes("Filters") && !text.toLowerCase().includes("quick");
    });

    const isFilterBadgeActive = filterBtn && (
      filterBtn.innerText.includes("1") ||
      filterBtn.querySelector('.ant-badge, [class*="badge"]') !== null
    );

    if (hasTagInUrl && isFilterBadgeActive) {
      clearInterval(pollTimer);
      setStatus(`"${tagName}" tag filter active! Ready.`);
      setTimeout(() => overlay?.remove(), 3500);
      return;
    }

    if (hasTagInUrl && checkCount <= 12) {
      return;
    }

    if (checkCount > 12) {
      clearInterval(pollTimer);

      if (!filterBtn) {
        setStatus(hasTagInUrl ? `"${tagName}" filter loaded from URL.` : `Filters button not found. Verify "${tagName}" manually.`);
        setTimeout(() => overlay?.remove(), 4000);
        return;
      }

      const dismissPopups = () => {
        const modals = Array.from(document.querySelectorAll('.ant-modal, [role="dialog"], div')).filter((el) => {
          const t = el.innerText || "";
          if (t.includes("Filter Listings") || t.includes("Filter by Custom Criteria")) return false;
          const r = el.getBoundingClientRect();
          const looksLikeNotice = t.includes("Reconnection Required") || t.includes("Welcome Back") || el.matches('.ant-modal, [role="dialog"]');
          return looksLikeNotice && r.width > 200 && r.width < 900 && r.height > 100 && r.height < 600;
        });
        for (const m of modals) {
          const mr = m.getBoundingClientRect();
          const closeBtn = m.querySelector('.ant-modal-close, button[aria-label="Close" i], [aria-label="close" i]') ||
                           Array.from(m.querySelectorAll("button")).find((b) => {
                             const br = b.getBoundingClientRect();
                             return br.width > 0 && br.width <= 48 && br.top < mr.top + 70 && br.right > mr.right - 70;
                           });
          if (closeBtn) closeBtn.click();
        }
      };

      setStatus(`Applying "${tagName}" tag filter...`);
      dismissPopups();
      await new Promise((r) => setTimeout(r, 250));
      filterBtn.click();

      let drawerAttempts = 0;
      const drawerTimer = setInterval(async () => {
        drawerAttempts++;

        const drawer = Array.from(document.querySelectorAll(".ant-drawer, .ant-modal, div")).find((el) => {
          const text = el.innerText || el.textContent || "";
          return (text.includes("Filter Listings") || text.includes("Filter by Custom Criteria")) && el.offsetHeight > 250;
        });

        if (drawer) {
          clearInterval(drawerTimer);

          const selects = Array.from(drawer.querySelectorAll(".ant-select"));
          const tagMultiSelect = selects.find((s) => s.classList.contains("ant-select-multiple")) || selects[selects.length - 1];

          if (tagMultiSelect) {
            const alreadySelected = (tagMultiSelect.innerText || tagMultiSelect.textContent || "").toLowerCase().includes(tagLower);
            if (alreadySelected) {
              const applyBtn = Array.from(drawer.querySelectorAll("button")).find((b) => (b.innerText || "").trim().toLowerCase() === "apply filter");
              if (applyBtn) applyBtn.click();
              setStatus(`"${tagName}" tag filter active! Ready.`);
              setTimeout(() => overlay?.remove(), 3500);
              return;
            }

            const selectorBox = tagMultiSelect.querySelector(".ant-select-selector") || tagMultiSelect;
            selectorBox.click();
            await new Promise((r) => setTimeout(r, 350));

            const activeDropdown = Array.from(document.querySelectorAll(".ant-select-dropdown")).find((d) => {
              const isHidden = d.classList.contains("ant-select-dropdown-hidden") || d.style.display === "none";
              return !isHidden && d.offsetHeight > 40;
            });

            const searchInput = activeDropdown?.querySelector("input") || tagMultiSelect.querySelector("input");
            if (searchInput) {
              triggerInputChange(searchInput, tagName);
              await new Promise((r) => setTimeout(r, 450));
            }

            const options = Array.from((activeDropdown || document).querySelectorAll('.ant-select-item, .ant-checkbox-wrapper, [role="option"]'));
            const matchedOpt = options.find((el) => {
              const text = (el.innerText || el.textContent || "").trim().toLowerCase();
              return text === tagLower && el.offsetHeight > 15;
            }) || options.find((el) => {
              const text = (el.innerText || el.textContent || "").trim().toLowerCase();
              return text.includes(tagLower) && el.offsetHeight > 15;
            });

            if (matchedOpt) {
              const checkbox = matchedOpt.querySelector('input[type="checkbox"]') || matchedOpt.querySelector(".ant-checkbox") || matchedOpt;
              if (checkbox.tagName === "INPUT" && !checkbox.checked) {
                checkbox.click();
              } else {
                matchedOpt.click();
              }
              await new Promise((r) => setTimeout(r, 400));
            }

            const applyBtn = Array.from(drawer.querySelectorAll("button")).find((b) => (b.innerText || "").trim().toLowerCase() === "apply filter");
            if (applyBtn) {
              applyBtn.click();
              setStatus(`"${tagName}" tag applied! Refreshing calendar...`);
            }
            setTimeout(() => overlay?.remove(), 3500);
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

// ============================================================================
// 6. Task Launcher (Unified Switcher + Filtered Calendar/Pricing + Report Builder)
// ============================================================================

async function switchAccountAndOpenTab(client, destinationPath, tabOptions, afterRedirectInject) {
  const isExpert = client.accountType === "expert";
  const switchEmail = isExpert ? (client.email || "").trim() : MASTER_ACCOUNT_EMAIL;
  const switchName = isExpert ? client.name : MASTER_USER_LABEL;
  const filterTag = isExpert ? EXPERT_DEFAULT_TAG : (client.tag || client.name || "").trim();
  const fullDestination = `https://app.pricelabs.co/${destinationPath}?page_number=1&tags=${encodeURIComponent(filterTag)}&tags_combination_type=include_all`;

  const tab = await chrome.tabs.create({
    url: "https://app.pricelabs.co/pl_experts_dashboard",
    ...tabOptions
  });

  let switched = false;
  let injectedAfterSwitch = false;

  const listener = (tabId, changeInfo, updatedTab) => {
    if (tabId !== tab.id || changeInfo.status !== "complete") return;
    const url = updatedTab.url || "";

    if (url.includes("pl_experts_dashboard") && !switched) {
      switched = true;
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: automatePriceLabsAccountSwitch,
        args: [switchEmail, switchName, fullDestination]
      }).catch(console.error);
    } else if (url.includes(`/${destinationPath}`)) {
      const currentTagParam = new URLSearchParams(url.split("?")[1] || "").get("tags") || "";
      if (currentTagParam.toLowerCase() !== filterTag.toLowerCase()) {
        chrome.tabs.update(tab.id, { url: fullDestination });
        return;
      }
      if (afterRedirectInject && !injectedAfterSwitch) {
        injectedAfterSwitch = true;
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: afterRedirectInject,
          args: [filterTag]
        }).catch(console.error);
      }
      chrome.tabs.onUpdated.removeListener(listener);
    } else if ((url.includes("/pricing") || url.includes("/dashboard")) && !url.includes(`/${destinationPath}`)) {
      chrome.tabs.update(tab.id, { url: fullDestination });
    }
  };

  chrome.tabs.onUpdated.addListener(listener);
  setTimeout(() => chrome.tabs.onUpdated.removeListener(listener), 40000);

  return { tab, filterTag };
}

function automatePacingDeskFilter(targetName, accountType, targetTag) {
  const isMaster = accountType === "master";
  const resolvedTag = isMaster ? (targetTag || targetName || "").trim() : "synchronest";
  const resolvedAccount = isMaster ? "" : (targetName || "").trim();

  console.log(`[Synchronest] Automating Pacing Desk (mode=${accountType}, account=${isMaster ? "ALL" : resolvedAccount}, tag=${resolvedTag})...`);

  let overlay = document.getElementById("synch-desk-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-desk-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 20px;
      right: 24px;
      background: #171614;
      color: #fafaf9;
      border: 1px solid rgba(232, 180, 127, 0.55);
      border-radius: 8px;
      padding: 10px 14px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 12px 28px rgba(0,0,0,0.68);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 420px;
    `;
    overlay.innerHTML = `
      <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#fafaf9"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#141210" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div style="flex:1;min-width:0;">
        <strong style="color: #e8b47f; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Pacing Desk</strong>
        <span id="synch-desk-msg" style="font-size: 12px; color: #fafaf9;">Waiting for Pacing Desk report to load...</span>
      </div>
      <button id="synch-desk-close" type="button" title="Dismiss" style="background:transparent;border:none;color:#c7c0b7;font-size:16px;line-height:1;cursor:pointer;padding:2px 4px;display:none;">&times;</button>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector("#synch-desk-close")?.addEventListener("click", () => overlay?.remove());
  }

  const setStatus = (msg, isError = false) => {
    const el = document.getElementById("synch-desk-msg");
    if (el) {
      el.textContent = msg;
      el.style.color = isError ? "#fca5a5" : "#fafaf9";
    }
    const closeBtn = document.getElementById("synch-desk-close");
    if (closeBtn) closeBtn.style.display = isError ? "inline-block" : "none";
    overlay.style.borderColor = isError ? "rgba(248, 113, 113, 0.75)" : "rgba(232, 180, 127, 0.55)";
    console.log(`[Synchronest Desk] ${msg}`);
  };

  const isVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const st = window.getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0";
  };

  const simulateClick = (el) => {
    if (!el) return;
    el.focus?.();
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    el.click?.();
  };

  const typeIntoInput = (input, text) => {
    input.focus();
    const prevValue = input.value;
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(input, text);
    } else {
      input.value = text;
    }
    if (input._valueTracker) {
      input._valueTracker.setValue(prevValue === text ? "__synch_force__" : prevValue);
    }
    try {
      input.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, data: text, inputType: text ? "insertText" : "deleteContentBackward" }));
    } catch (e) {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const findTextElements = (root, needle, exact = false) => {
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
        if (el && !el.closest("#synch-desk-overlay") && !seen.has(el) && isVisible(el)) {
          seen.add(el);
          matches.push(el);
        }
      }
    }
    return matches;
  };

  const findPopover = () => {
    const candidates = Array.from(document.querySelectorAll('div, section, form, [role="dialog"], [role="region"]')).filter((el) => {
      if (el === document.body || el === document.documentElement || el.closest("#synch-desk-overlay")) return false;
      const t = el.innerText || el.textContent || "";
      if (!t.includes("ACCOUNT") || !t.includes("TAG") || !t.includes("Done")) return false;
      if (!t.includes("Reset to all accounts") && !t.includes("STAY DATES")) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 360 && r.height >= 120 && isVisible(el);
    });
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (ra.width * ra.height) - (rb.width * rb.height);
    });
    return candidates[0];
  };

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

  const findTriggerBelowLabel = (popover, labelText) => {
    const labels = findTextElements(popover, labelText, true);
    if (labels.length === 0) return null;
    const lblRect = labels[0].getBoundingClientRect();
    const controls = Array.from(popover.querySelectorAll('button, [role="button"], [aria-haspopup], [tabindex], div, span')).filter((el) => {
      if (el === labels[0] || el.contains(labels[0]) || labels[0].contains(el)) return false;
      if (!isVisible(el)) return false;
      const t = (el.innerText || el.textContent || "").trim();
      if (!t || t.includes("\n") && t.includes("Done")) return false;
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
      if (inp.closest("#synch-desk-overlay") || !isVisible(inp)) return false;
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
        if (r.width >= 150 && r.width <= 460 && r.height >= 70 && r.height <= 540 && isVisible(cur)) {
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

  const extractCleanRowLabel = (row) => {
    const rRect = row.getBoundingClientRect();
    const leaves = [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt || !node.parentElement || !isVisible(node.parentElement)) continue;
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
    const stripped = single.replace(/\s+\d[\d,]*$/, "").trim();
    return stripped || single;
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
      if (el.closest("#synch-desk-overlay") || !isVisible(el)) return false;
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
      if (!deduped.some((k) => k.contains(r) || r.contains(k))) {
        deduped.push(r);
      }
    }
    return deduped;
  };

  const buildQueries = (name) => {
    const queries = [];
    const clean = (name || "").trim();
    if (!clean) return queries;
    queries.push(clean);
    const parts = clean.split(/\s+/).filter((w) => w.length >= 3);
    if (parts.length > 1) {
      queries.push(parts[parts.length - 1]);
      queries.push(parts[0]);
    }
    return queries;
  };

  const selectInDeskDropdown = async (popover, columnLabel, { searchQueries, targetValue, selectAllCaseVariants = false }) => {
    const trig = findTriggerBelowLabel(popover, columnLabel);
    if (!trig) {
      return { success: false, reason: `Could not locate ${columnLabel} selector in Pacing Desk filter.` };
    }

    const trigRect = trig.getBoundingClientRect();
    setStatus(`Opening ${columnLabel} filter...`);

    let sub = findOpenSubDropdown(trigRect);
    const matchesColumnPos = (s) => s && Math.abs(s.rect.left - trigRect.left) < 140;

    if (!matchesColumnPos(sub)) {
      simulateClick(trig);
      for (let w = 0; w < 6; w++) {
        await new Promise((r) => setTimeout(r, 150));
        sub = findOpenSubDropdown(trigRect);
        if (matchesColumnPos(sub)) break;
      }
      if (!matchesColumnPos(sub)) {
        simulateClick(trig);
        for (let w = 0; w < 8; w++) {
          await new Promise((r) => setTimeout(r, 150));
          sub = findOpenSubDropdown(trigRect);
          if (matchesColumnPos(sub)) break;
        }
      }
    }

    if (!matchesColumnPos(sub)) {
      return { success: false, reason: `Could not open ${columnLabel} dropdown list on Pacing Desk.` };
    }

    const targetLow = targetValue.toLowerCase();
    let matchedRows = [];
    for (const q of searchQueries) {
      setStatus(`Searching ${columnLabel} for "${q}"...`);
      typeIntoInput(sub.input, q);
      for (let w = 0; w < 10; w++) {
        await new Promise((r) => setTimeout(r, 180));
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
          if (pref.length > 0) {
            matchedRows = [pref[0]];
            break;
          }
          if (part.length > 0) {
            matchedRows = [part[0]];
            break;
          }
        }
      }
      if (matchedRows.length > 0) break;
    }

    if (matchedRows.length === 0) {
      return { success: false, reason: `Could not find "${targetValue}" in ${columnLabel} on Pacing Desk.` };
    }

    if (selectAllCaseVariants) {
      await new Promise((r) => setTimeout(r, 150));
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
        await new Promise((r) => setTimeout(r, 160));
      }
    }

    // Dismiss sub-dropdown gently inside the popover before moving on
    const stayDatesLbl = findTextElements(popover, "STAY DATES", false)[0] || popover;
    simulateClick(stayDatesLbl);
    await new Promise((r) => setTimeout(r, 180));

    return { success: true, matchedText: chosenLabels.join(", "), selectedCount: chosenLabels.length };
  };

  let handled = false;
  const runDeskFlow = async () => {
    if (handled) return;
    handled = true;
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
        for (let w = 0; w < 15; w++) {
          await new Promise((r) => setTimeout(r, 200));
          popover = findPopover();
          if (popover) break;
        }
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
          for (let w = 0; w < 12; w++) {
            await new Promise((r) => setTimeout(r, 160));
            const curAcct = (findTriggerBelowLabel(popover, "ACCOUNT")?.innerText || "").trim().toLowerCase();
            const curTag = (findTriggerBelowLabel(popover, "TAG")?.innerText || "").trim().toLowerCase();
            if (curAcct.startsWith("all ") && curTag.startsWith("all ")) break;
          }
          await new Promise((r) => setTimeout(r, 180));
        }
      }

      if (!isMaster) {
        const acctRes = await selectInDeskDropdown(popover, "ACCOUNT", {
          searchQueries: buildQueries(resolvedAccount),
          targetValue: resolvedAccount,
          selectAllCaseVariants: false
        });
        if (!acctRes.success) {
          setStatus(acctRes.reason, true);
          return;
        }
      }

      const tagQueries = isMaster ? buildQueries(resolvedTag) : ["synchronest"];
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
        (b) => (b.innerText || b.textContent || "").trim().toLowerCase() === "done" && isVisible(b)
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

  let ticks = 0;
  const pollTimer = setInterval(() => {
    ticks++;
    if (findPopover() || findHeaderReportTrigger()) {
      clearInterval(pollTimer);
      runDeskFlow();
      return;
    }
    const bodyText = (document.body?.innerText || "").toLowerCase();
    if (ticks >= 24 && (bodyText.includes("sign in") || bodyText.includes("log in")) && !bodyText.includes("all properties")) {
      clearInterval(pollTimer);
      setStatus("Please sign in to desk.synchronest.com first, then retry.", true);
      return;
    }
    if (ticks > 80) {
      clearInterval(pollTimer);
      setStatus("Pacing Desk controls did not load in time. Please filter manually.", true);
    }
  }, 250);
}

function scheduleTabAutomation(tabId, func, args) {
  let executed = false;
  const run = () => {
    if (executed) return;
    executed = true;
    chrome.scripting.executeScript({
      target: { tabId },
      func,
      args
    }).catch(console.error);
  };

  const listener = (updatedId, changeInfo) => {
    if (updatedId === tabId && changeInfo.status === "complete") {
      run();
      chrome.tabs.onUpdated.removeListener(listener);
    }
  };

  chrome.tabs.onUpdated.addListener(listener);
  setTimeout(() => chrome.tabs.onUpdated.removeListener(listener), 35000);

  setTimeout(() => {
    chrome.tabs.get(tabId, (t) => {
      if (t && t.status === "complete" && !executed) {
        run();
      }
    });
  }, 1800);
}

async function launchClientTask(client, taskType) {
  if (!client) return { success: false, message: "No client provided" };

  if (taskType === "last_booked_date") {
    const { tab, filterTag } = await switchAccountAndOpenTab(
      client,
      "multicalendar",
      { active: true },
      automateMultiCalendarTagFilter
    );

    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, {
      title: `${client.name} — LBD`,
      color: "green"
    });

    return {
      success: true,
      message: `Switching account & opening Multi-Calendar (tag: ${filterTag}) for ${client.name}...`
    };
  }

  if (taskType === "pacing") {
    const { tab: tab1, filterTag } = await switchAccountAndOpenTab(
      client,
      "pricing",
      { active: false },
      null
    );

    const tab2 = await chrome.tabs.create({
      url: REPORT_BUILDER_URL,
      active: false,
      index: tab1.index + 1
    });

    const tab3 = await chrome.tabs.create({
      url: PACING_DESK_URL,
      active: true,
      index: tab2.index + 1
    });

    deskTabClients.set(tab3.id, client);

    scheduleTabAutomation(tab2.id, automateReportBuilderFilter, [
      client.email || "",
      client.name,
      client.accountType || "expert",
      filterTag
    ]);

    scheduleTabAutomation(tab3.id, automatePacingDeskFilter, [
      client.name,
      client.accountType || "expert",
      filterTag
    ]);

    const groupId = await chrome.tabs.group({ tabIds: [tab1.id, tab2.id, tab3.id] });
    await chrome.tabGroups.update(groupId, {
      title: `${client.name} — Pacing`,
      color: "blue"
    });

    return {
      success: true,
      message: `Setting up Pricing Dashboard, Report Builder & Pacing Desk for ${client.name}...`
    };
  }

  return { success: false, message: "Unknown task type" };
}

// ============================================================================
// 7. Automated PriceLabs Client Scanner ("Update Clients")
// ============================================================================

async function injectedScanExpertsAndSwitchMaster(masterEmail) {
  let overlay = document.getElementById("synch-sync-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-sync-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 18px;
      right: 24px;
      background: #0c0b0a;
      color: #f5f5f4;
      border: 1.5px solid #d4a373;
      border-radius: 8px;
      padding: 12px 16px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 14px 32px rgba(0,0,0,0.72);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 11px;
      max-width: 390px;
    `;
    overlay.innerHTML = `
      <svg width="24" height="24" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#f5f5f4"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div>
        <strong style="color: #d4a373; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Client Sync</strong>
        <span id="synch-sync-msg" style="font-size: 12px; color: #f5f5f4;">Step 1/4: Loading RM Partners dashboard...</span>
      </div>
    `;
    document.body.appendChild(overlay);
  }
  const setHud = (msg) => {
    const el = document.getElementById("synch-sync-msg");
    if (el) el.textContent = msg;
  };

  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

  if (window.location.href.includes("sign_in") || window.location.href.includes("login")) {
    setHud("Please log in to PriceLabs first.");
    return { needsLogin: true };
  }

  // Wait up to ~12s for partner cards to populate
  for (let i = 0; i < 40; i++) {
    const bodyText = document.body?.innerText || "";
    if (bodyText.includes("@") && (bodyText.includes("RM Partners") || document.querySelector('input[placeholder*="Search" i]'))) {
      break;
    }
    if (window.location.href.includes("sign_in") || window.location.href.includes("login")) {
      return { needsLogin: true };
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  setHud("Step 1/4: Scrolling & collecting all Expert accounts...");
  window.scrollTo(0, document.body.scrollHeight);
  await new Promise((r) => setTimeout(r, 400));
  window.scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 200));

  const seenEmails = new Map();
  let masterCard = null;
  let masterEmailEl = null;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
  let node;
  while ((node = walker.nextNode())) {
    const raw = (node.nodeValue || "").trim();
    const match = raw.match(emailRegex);
    if (!match) continue;

    const email = match[0].toLowerCase();
    let p = node.parentElement;
    if (!p || p.closest("header, nav, #synch-sync-overlay")) continue;

    let tile = null;
    let cur = p;
    while (cur && cur !== document.body) {
      const r = cur.getBoundingClientRect();
      const txt = cur.innerText || "";
      const emailCount = (txt.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []).length;
      if (emailCount > 1) break;
      if (r.width > 120 && r.width < 700 && r.height >= 35 && r.height <= 230) {
        tile = cur;
      }
      cur = cur.parentElement;
    }

    if (!tile) continue;

    const lines = (tile.innerText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.toLowerCase().includes(email) && !l.toLowerCase().startsWith("last viewed"));

    const clientName = lines[0] || email.split("@")[0];

    if (email === masterEmail.toLowerCase()) {
      masterCard = tile;
      masterEmailEl = p;
      continue;
    }

    if (!seenEmails.has(email)) {
      seenEmails.set(email, {
        name: clientName,
        email,
        accountType: "expert"
      });
    }
  }

  const experts = Array.from(seenEmails.values());
  setHud(`Step 2/4: Found ${experts.length} Experts! Switching into ${masterEmail}...`);

  if (masterCard) {
    masterCard.style.outline = "2px solid #10b981";
    const simulateFullClick = (el) => {
      if (!el) return;
      el.focus?.();
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      el.click?.();
    };
    simulateFullClick(masterCard);
    const clickableChild = masterCard.querySelector('a, button, [role="button"]');
    if (clickableChild && clickableChild !== masterCard) simulateFullClick(clickableChild);
    if (masterEmailEl && masterEmailEl !== masterCard) simulateFullClick(masterEmailEl);
    return { success: true, experts, switchedToMaster: true };
  }

  return { success: true, experts, switchedToMaster: false };
}

async function injectedScanMasterTags(masterEmail, expertCount = 0) {
  let overlay = document.getElementById("synch-sync-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "synch-sync-overlay";
    overlay.style.cssText = `
      position: fixed;
      top: 18px;
      right: 24px;
      background: #0c0b0a;
      color: #f5f5f4;
      border: 1.5px solid #d4a373;
      border-radius: 8px;
      padding: 12px 16px;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-shadow: 0 14px 32px rgba(0,0,0,0.72);
      z-index: 9999999;
      display: flex;
      align-items: center;
      gap: 11px;
      max-width: 390px;
    `;
    overlay.innerHTML = `
      <svg width="24" height="24" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#f5f5f4"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/></svg>
      <div>
        <strong style="color: #d4a373; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Client Sync</strong>
        <span id="synch-sync-msg" style="font-size: 12px; color: #f5f5f4;">Step 3/4: Loading ${masterEmail} Pricing Dashboard...</span>
      </div>
    `;
    document.body.appendChild(overlay);
  }
  const setHud = (msg, isError = false) => {
    const el = document.getElementById("synch-sync-msg");
    if (el) el.textContent = msg;
    if (isError && overlay) overlay.style.borderColor = "#ef4444";
  };

  if (window.location.href.includes("sign_in") || window.location.href.includes("login")) {
    setHud("Please log in to PriceLabs first.", true);
    return { needsLogin: true };
  }

  // Wait up to ~24s for Pricing Dashboard & account banner to load
  let bannerVerified = false;
  for (let i = 0; i < 80; i++) {
    const bodyText = (document.body?.innerText || "").toLowerCase();
    const hasFilterBtn = Array.from(document.querySelectorAll("button")).some((b) => {
      const t = (b.innerText || "").trim().toLowerCase();
      return t.includes("filters") && !t.includes("quick");
    });
    if (bodyText.includes(masterEmail.toLowerCase()) && hasFilterBtn) {
      bannerVerified = true;
      break;
    }
    if (bodyText.includes("you are currently logged into the account") && !bodyText.includes(masterEmail.toLowerCase()) && i > 12) {
      setHud(`Not switched to ${masterEmail} yet — retrying switch...`);
      return { success: false, wrongAccount: true };
    }
    if (i % 6 === 3) {
      setHud(`Step 3/4: Waiting for ${masterEmail} Pricing Dashboard... (${Math.round((i * 300) / 1000)}s)`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  if (!bannerVerified) {
    const reason = `Pricing Dashboard for ${masterEmail} did not finish loading.`;
    setHud(reason, true);
    return { success: false, reason };
  }

  const simulateClick = (el) => {
    if (!el) return;
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    el.click();
  };

  const dismissBlockingModals = () => {
    let dismissed = false;
    const modals = Array.from(document.querySelectorAll('.ant-modal, [role="dialog"], div')).filter((el) => {
      if (el.closest("#synch-sync-overlay")) return false;
      const t = el.innerText || "";
      if (t.includes("Filter Listings") || t.includes("Filter by Custom Criteria")) return false;
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const looksLikeAlertModal = t.includes("Reconnection Required") || t.includes("Welcome Back") || el.matches('.ant-modal, [role="dialog"]');
      return looksLikeAlertModal && r.width > 200 && r.width < 900 && r.height > 100 && r.height < 600;
    });

    for (const m of modals) {
      const mr = m.getBoundingClientRect();
      const closeBtn = m.querySelector('.ant-modal-close, button[aria-label="Close" i], [aria-label="close" i], [class*="close" i]') ||
                       Array.from(m.querySelectorAll("button, span, svg")).find((b) => {
                         const br = b.getBoundingClientRect();
                         const txt = (b.innerText || b.textContent || "").trim();
                         const topRight = br.width > 0 && br.width <= 48 && br.height <= 48 && br.top < mr.top + 75 && br.right > mr.right - 75;
                         return topRight && (txt === "" || txt === "×" || txt === "✕" || txt.toLowerCase() === "x");
                       });
      if (closeBtn) {
        simulateClick(closeBtn);
        dismissed = true;
      }
    }
    if (dismissed) {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    }
    return dismissed;
  };

  if (dismissBlockingModals()) {
    setHud("Step 4/4: Dismissed PriceLabs notice modal...");
    await new Promise((r) => setTimeout(r, 400));
  }

  setHud("Step 4/4: Opening Filters drawer on Pricing Dashboard...");
  const filterBtn = Array.from(document.querySelectorAll("button")).find((b) => {
    const t = (b.innerText || "").trim().toLowerCase();
    return t.includes("filters") && !t.includes("quick");
  });
  simulateClick(filterBtn);

  let drawer = null;
  for (let i = 0; i < 35; i++) {
    await new Promise((r) => setTimeout(r, 220));
    if (i > 0 && i % 6 === 0) {
      // Dismiss any delayed VRBO/warning modal and re-click Filters cleanly
      dismissBlockingModals();
      simulateClick(filterBtn);
    }
    drawer = Array.from(document.querySelectorAll("div, aside, section, .ant-drawer, .ant-drawer-content")).find((el) => {
      if (el === document.body || el.closest("#synch-sync-overlay")) return false;
      const t = el.innerText || "";
      const r = el.getBoundingClientRect();
      return (t.includes("Filter Listings") || t.includes("Filter by Custom Criteria")) &&
             (t.includes("Apply Filter") || t.includes("Clear Filter")) &&
             r.width > 200 && r.width < window.innerWidth * 0.9 && r.height > 200;
    });
    if (drawer) break;
  }

  if (!drawer) {
    const reason = "Could not open Pricing Filters drawer to scan Master tags.";
    setHud(reason, true);
    return { success: false, reason };
  }

  // Wait up to ~15s if the drawer shows "Loading..." before rendering Select / Tags rows
  for (let w = 0; w < 60; w++) {
    const dt = (drawer.innerText || "").trim();
    const isLoading = dt.toLowerCase().includes("loading");
    const hasControls = dt.includes("Select") || dt.includes("Tags") || dt.toLowerCase().includes("add filter");
    if (!isLoading && hasControls) break;
    if (w % 4 === 1) {
      setHud(`Step 4/4: Waiting for Filters drawer options to load...`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const findElementsByText = (root, needle) => {
    const low = needle.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const out = [];
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (txt && txt.toLowerCase() === low && node.parentElement && !node.parentElement.closest("#synch-sync-overlay")) {
        const r = node.parentElement.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) out.push(node.parentElement);
      }
    }
    return out;
  };

  const findTagsValueSelect = () => {
    const multi = Array.from(drawer.querySelectorAll(".ant-select-multiple")).find((s) => {
      const row = s.closest(".ant-row") || s.parentElement?.parentElement;
      return (row?.innerText || "").includes("Tags");
    });
    if (multi) return multi;

    const tagsLabels = findElementsByText(drawer, "Tags");
    for (const lbl of tagsLabels) {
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
  };

  let tagsMultiSelect = findTagsValueSelect();

  const findSelectBoxInDrawer = () => {
    const antSel = Array.from(drawer.querySelectorAll(".ant-select")).find((s) => (s.innerText || "").trim().toLowerCase().startsWith("select"));
    if (antSel) return antSel.querySelector(".ant-select-selector") || antSel;

    const selTxt = findElementsByText(drawer, "Select")[0];
    if (!selTxt) return null;
    // Prefer largest bordered select box (< 85px tall) inside drawer before "Filter by Custom Criteria"
    let best = null;
    let cur = selTxt;
    while (cur && cur !== drawer) {
      if ((cur.innerText || "").includes("Filter by Custom Criteria")) break;
      const r = cur.getBoundingClientRect();
      if (r.width >= 100 && r.width <= 450 && r.height >= 26 && r.height <= 68) {
        best = cur;
      }
      cur = cur.parentElement;
    }
    return best || selTxt.parentElement;
  };

  // Helper: find "Tags" ONLY inside an open criteria dropdown (never background <table> header!)
  const findCriteriaTagsOption = () => {
    const menus = Array.from(document.querySelectorAll('.ant-select-dropdown:not(.ant-select-dropdown-hidden), [role="listbox"], div, ul')).filter((el) => {
      if (el.closest("#synch-sync-overlay, table, thead")) return false;
      const t = el.innerText || "";
      if (!t.includes("Tags") || (!t.includes("Property Name") && !t.includes("Listings") && !t.includes("Group"))) return false;
      const r = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return r.width >= 120 && r.width <= 460 && r.height >= 80 && r.height <= 650 && style.display !== "none" && style.visibility !== "hidden";
    });

    const searchScope = menus.length > 0
      ? menus.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height))[0]
      : null;

    if (!searchScope) return null;

    const opts = Array.from(searchScope.querySelectorAll('.ant-select-item-option, [role="option"], .ant-select-item, li, div, span')).filter((opt) => {
      const t = (opt.innerText || "").trim();
      const r = opt.getBoundingClientRect();
      return t === "Tags" && r.height >= 16 && r.height <= 55 && r.width >= 60;
    });
    if (opts.length > 0) {
      opts.sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      return opts[0];
    }
    return findElementsByText(searchScope, "Tags")[0] || null;
  };

  if (!tagsMultiSelect) {
    setHud("Step 4/4: Looking for Tags filter in drawer...");
    let selectBox = findSelectBoxInDrawer();

    if (!selectBox) {
      const addFilterEl = Array.from(drawer.querySelectorAll("button, a, span, div")).find((el) => {
        const t = (el.innerText || "").trim().toLowerCase();
        const r = el.getBoundingClientRect();
        return (t === "+ add filter" || t === "add filter") && r.height > 12 && r.height < 60 && r.width < 250;
      });
      if (addFilterEl) {
        simulateClick(addFilterEl);
        await new Promise((r) => setTimeout(r, 450));
        selectBox = findSelectBoxInDrawer();
      }
    }

    if (selectBox) {
      setHud("Step 4/4: Opening filter criteria dropdown...");
      const selTxtEl = findElementsByText(selectBox, "Select")[0];
      const sr = selectBox.getBoundingClientRect();
      const arrowHit = document.elementFromPoint(sr.right - 16, sr.top + sr.height * 0.5);
      const centerHit = document.elementFromPoint(sr.left + sr.width * 0.5, sr.top + sr.height * 0.5);

      // Try standard click targets inside the [Select] box until the criteria dropdown appears
      const clickTargets = [selectBox, selTxtEl, arrowHit, centerHit].filter(Boolean);
      let tagsOpt = null;
      for (const target of clickTargets) {
        simulateClick(target);
        for (let t = 0; t < 6; t++) {
          await new Promise((r) => setTimeout(r, 150));
          tagsOpt = findCriteriaTagsOption();
          if (tagsOpt) break;
        }
        if (tagsOpt) break;
      }

      if (tagsOpt) {
        setHud("Step 4/4: Selecting 'Tags' filter criteria...");
        simulateClick(tagsOpt);
        for (let w = 0; w < 24; w++) {
          await new Promise((r) => setTimeout(r, 250));
          tagsMultiSelect = findTagsValueSelect();
          if (tagsMultiSelect) break;
        }
      }
    }
  }

  if (!tagsMultiSelect) {
    const preview = (drawer.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140);
    const reason = `Could not locate Tags selector inside admin@synchronest.com Filters drawer. Drawer text: [${preview}]`;
    setHud(reason, true);
    return { success: false, reason };
  }

  setHud("Step 4/4: Opening Master Tags dropdown...");
  simulateClick(tagsMultiSelect.querySelector(".ant-select-selector") || tagsMultiSelect);

  const findOpenDropdown = () => {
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
    if (searchInp) {
      let p = searchInp.parentElement;
      let best = null;
      while (p && p !== document.body && p !== drawer && p !== tagsMultiSelect && !p.contains(tagsMultiSelect)) {
        const t = p.innerText || "";
        if (t.includes("Filter by Custom Criteria") || t.includes("Apply Filter")) break;
        const r = p.getBoundingClientRect();
        if (r.height >= 90 && r.width >= 150 && r.width <= 800) best = p;
        p = p.parentElement;
      }
      if (best) return best;
    }
    return null;
  };

  let activeDropdown = null;
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 150));
    activeDropdown = findOpenDropdown();
    if (activeDropdown) break;
  }

  if (!activeDropdown) {
    const bRect = tagsMultiSelect.getBoundingClientRect();
    const hit = document.elementFromPoint(bRect.left + bRect.width * 0.55, bRect.top + bRect.height * 0.5);
    if (hit) simulateClick(hit);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 150));
      activeDropdown = findOpenDropdown();
      if (activeDropdown) break;
    }
  }

  if (!activeDropdown) {
    const reason = "Tags dropdown did not open inside Filters drawer.";
    setHud(reason, true);
    return { success: false, reason };
  }

  // Wait up to ~5s if the Tags dropdown shows "Loading..." before tag items populate
  for (let w = 0; w < 20; w++) {
    const dt = (activeDropdown.innerText || "").toLowerCase();
    const hasItems = activeDropdown.querySelectorAll('input[type="checkbox"], [role="option"], .ant-select-item-option, label').length > 0;
    if (!dt.includes("loading") && hasItems) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  const ignoreUiStrings = new Set(["select all", "unselect all", "clear", "search", "no data", "loading", "loading...", "tags", ""]);
  const collected = new Set();

  const collectVisibleTags = () => {
    const options = Array.from(activeDropdown.querySelectorAll('.ant-select-item-option, .ant-select-item, .ant-checkbox-wrapper, [role="option"], label, li'));
    if (options.length === 0) {
      const chks = Array.from(activeDropdown.querySelectorAll('input[type="checkbox"], [role="checkbox"]'));
      for (const c of chks) {
        if (c.parentElement?.parentElement) options.push(c.parentElement.parentElement);
      }
    }
    for (const opt of options) {
      const r = opt.getBoundingClientRect();
      if (r.height <= 0 || r.width <= 0) continue;
      const text = (opt.innerText || opt.textContent || "").trim();
      const firstLine = text.split(/\r?\n/)[0].trim();
      if (firstLine && !ignoreUiStrings.has(firstLine.toLowerCase())) {
        collected.add(firstLine);
      }
    }
  };

  const scroller = activeDropdown.querySelector(".rc-virtual-list-holder") ||
                   Array.from(activeDropdown.querySelectorAll("div, ul")).find((el) => el.scrollHeight > el.clientHeight + 20) ||
                   activeDropdown;

  collectVisibleTags();
  setHud(`Step 4/4: Scanning Master tags (${collected.size} found)...`);

  if (scroller && scroller.scrollHeight > scroller.clientHeight + 10) {
    scroller.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 150));
    let lastTop = -1;
    let unchangedCount = 0;
    for (let step = 0; step < 250; step++) {
      collectVisibleTags();
      if (step % 3 === 0) {
        setHud(`Step 4/4: Scanning Master tags (${collected.size} found)...`);
      }
      const maxTop = scroller.scrollHeight - scroller.clientHeight;
      if (scroller.scrollTop >= maxTop - 2) break;
      const delta = Math.max(140, Math.floor(scroller.clientHeight * 0.7));
      scroller.scrollTop = Math.min(maxTop, scroller.scrollTop + delta);
      await new Promise((r) => setTimeout(r, 120));
      if (scroller.scrollTop === lastTop) {
        unchangedCount++;
        if (unchangedCount >= 3) break;
      } else {
        unchangedCount = 0;
        lastTop = scroller.scrollTop;
      }
    }
    collectVisibleTags();
  }

  setHud(`Synced ${expertCount} Experts + ${collected.size} Master tags. Opening Clients tab...`);
  await new Promise((r) => setTimeout(r, 1100));
  return { success: true, tags: Array.from(collected) };
}

let syncInProgress = false;

async function setSyncProgress(state) {
  await chrome.storage.local.set({ syncProgress: state });
}

function waitForTabComplete(tabId, urlPredicate, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out waiting for PriceLabs page to load."));
    }, timeoutMs);

    const listener = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      if (!urlPredicate || urlPredicate(tab.url || "")) {
        settled = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(tab);
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, (tab) => {
      if (!settled && tab && tab.status === "complete" && (!urlPredicate || urlPredicate(tab.url || ""))) {
        settled = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(tab);
      }
    });
  });
}

/**
 * Classifies a Master account PriceLabs tag to separate real Client Names from property/PMS codes:
 * - "reject": obvious listing code, street address, unit tag, digit tag, or system word
 * - "likely": high-confidence full client name (pre-checked during candidate review)
 * - "review": ambiguous alphabetic tag (shown unchecked for quick manual check)
 */
function classifyMasterTag(rawTag) {
  const tag = (rawTag || "").trim();
  if (!tag || tag.length < 3 || tag.length > 55) return "reject";

  const lower = tag.toLowerCase();
  const blockedExact = new Set([
    "synchronest", "master", "admin", "test", "testing", "sample", "demo",
    "default", "none", "n/a", "na", "null", "undefined", "active", "inactive",
    "paused", "pending", "archived", "archive", "deleted", "copy", "old", "new",
    "pms", "airbnb", "vrbo", "booking", "direct", "guesty", "hostaway", "igms",
    "hospitable", "ownerrez", "lodgify"
  ]);
  if (blockedExact.has(lower)) return "reject";

  // Starts with non-letter (!, #, [, -, (, digit) -> e.g. !ATW1440, !MIA(CZ)..., !1750 N Bayshore...
  if (/^[^a-zA-Z\u00C0-\u024F]/.test(tag)) return "reject";

  // Contains ANY digit (unit #, street #, bed count 2B/3BR, (1), listing code)
  if (/\d/.test(tag)) return "reject";

  // Contains hashes, brackets, pipes, slashes, parentheses, or double-hyphens
  if (/[#|\[\]{}()\\\/]|--/.test(tag)) return "reject";

  // Contains spaced hyphen separation or uppercase market prefix (e.g. "AZ - 503...", "MIA-Club", "Unit B - ...")
  if (/\s-\s|^[A-Z]{2,4}-|^.{1,4}\s+-/.test(tag)) return "reject";

  // City, ST location tag without digits (e.g. "Miami, FL", "Paso Robles, CA")
  if (/,\s*[A-Z]{2}\b/.test(tag)) return "reject";

  // Unambiguous property / listing / street-type words
  const propertyWords = /\b(unit|apt|suite|ste|bldg|building|floor|room|bed|beds|br|ba|bath|villa|casa|condo|penthouse|loft|cabin|house|home|cottage|bungalow|duplex|townhome|studio|resort|club|tower|plaza|manor|estate|retreat|getaway|oasis|sanctuary|escape|haven|copy|listing|listings|property|properties|str|ltr|mtr|street|avenue|boulevard|road|drive|parkway|freeway|bayshore|broadway|downtown|beachfront|oceanfront|pool|hottub|tub|pet|pets|parking|wifi)\b/i;
  if (propertyWords.test(tag)) return "reject";

  const words = tag.split(/\s+/).filter(Boolean);
  if (words.length > 4) return "reject";

  const wordPattern = /^[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F.'-]*,?$/;
  if (!words.every((w) => wordPattern.test(w))) return "reject";

  if (words.length === 1) {
    return words[0].length < 4 ? "reject" : "review";
  }

  // Corporate entities / suffixes -> show unchecked so user can include real LLCs intentionally
  if (/\b(llc|inc|ltd|corp|co|group|holdings|properties|management|ventures|investments|partners|realty|hospitality|stays|rentals)\b/i.test(tag)) {
    return "review";
  }

  // Require capitalized first letters on at least first 2 words for pre-checked "likely" names
  const hasProperCase = words.slice(0, 2).every((w) => /^[A-Z\u00C0-\u00DE]/.test(w));
  if (!hasProperCase || words.every((w) => w.length <= 2)) return "review";

  return "likely";
}

function buildMasterClientEntry(tagClean, now) {
  return {
    id: "client_mst_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
    name: tagClean,
    accountType: "master",
    email: MASTER_ACCOUNT_EMAIL,
    tag: tagClean,
    syncStatus: "new",
    screened: true,
    createdAt: now,
    lastSeenAt: now
  };
}

async function mergeSyncedClients(scannedExperts, scannedMasterTags) {
  const stored = await chrome.storage.local.get([
    "clients",
    "ignoredMasterTags",
    "pendingMasterCandidates",
    "removedClientKeys",
    "myClientKeys"
  ]);
  let existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredSet = new Set(
    (Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags : []).map((t) => String(t).trim().toLowerCase())
  );
  const removedKeys = new Set(Array.isArray(stored.removedClientKeys) ? stored.removedClientKeys : []);
  const myClientKeys = new Set(Array.isArray(stored.myClientKeys) ? stored.myClientKeys : []);
  const existingPending = Array.isArray(stored.pendingMasterCandidates) ? stored.pendingMasterCandidates : [];
  const pendingMap = new Map();
  for (const item of existingPending) {
    if (item && item.tag) {
      pendingMap.set(item.tag.trim().toLowerCase(), item);
    }
  }

  const now = new Date().toISOString();
  const scannedEmailSet = new Set();
  const scannedByName = new Map();
  for (const exp of scannedExperts) {
    const emailKey = (exp.email || "").trim().toLowerCase();
    const nameKey = (exp.name || "").trim().toLowerCase();
    if (!emailKey) continue;
    scannedEmailSet.add(emailKey);
    removedKeys.delete("expert_email:" + emailKey);
    if (!scannedByName.has(nameKey)) scannedByName.set(nameKey, []);
    scannedByName.get(nameKey).push({ name: exp.name.trim(), email: emailKey });
  }

  const isAutoManagedExpert = (c) => {
    if (!c || c.accountType !== "expert") return false;
    return c.source === "bundled" || (c.id || "").startsWith("client_exp_") || Boolean(c.lastSeenAt);
  };

  const existingAutoExpertCount = existing.filter(isAutoManagedExpert).length;
  const canPruneStaleExperts =
    scannedExperts.length > 0 &&
    scannedExperts.length >= Math.max(5, Math.floor(existingAutoExpertCount * 0.5));

  const newNames = [];
  const updatedNames = [];
  const removedNames = [];
  let addedCount = 0;
  let updatedCount = 0;
  let removedCount = 0;
  let newCandidatesCount = 0;
  let filteredOutCount = 0;
  let ignoredSkippedCount = 0;

  // 1a. Prune or migrate stale auto-synced/bundled Expert accounts no longer present on pl_experts_dashboard
  if (canPruneStaleExperts) {
    const liveEmailsAlreadyInExisting = new Set(
      existing
        .filter((c) => c.accountType === "expert" && c.email)
        .map((c) => c.email.trim().toLowerCase())
    );
    const prunedList = [];

    for (const c of existing) {
      const em = (c.email || "").trim().toLowerCase();
      if (isAutoManagedExpert(c) && em && !scannedEmailSet.has(em)) {
        const oldKey = normalizeClientKey(c);
        const nameKey = (c.name || "").trim().toLowerCase();
        const sameNameLive = scannedByName.get(nameKey) || [];
        const unaddedLiveWithSameName = sameNameLive.filter((s) => !liveEmailsAlreadyInExisting.has(s.email));

        if (unaddedLiveWithSameName.length === 1) {
          // Email changed in PriceLabs for the same client name -> migrate in-place
          const replacement = unaddedLiveWithSameName[0];
          const newKey = "expert_email:" + replacement.email;
          if (oldKey) removedKeys.add(oldKey);
          if (oldKey && myClientKeys.has(oldKey)) {
            myClientKeys.delete(oldKey);
            myClientKeys.add(newKey);
          }
          liveEmailsAlreadyInExisting.add(replacement.email);
          prunedList.push({
            ...c,
            name: replacement.name,
            email: replacement.email,
            syncStatus: c.syncStatus === "new" ? "new" : "updated",
            updatedAt: now,
            lastSeenAt: now
          });
          updatedCount++;
          updatedNames.push(replacement.name);
        } else {
          // Stale entry (removed from RM Partners or replaced by an already-existing duplicate)
          if (oldKey) removedKeys.add(oldKey);
          if (oldKey && myClientKeys.has(oldKey)) {
            myClientKeys.delete(oldKey);
            if (sameNameLive.length === 1) {
              myClientKeys.add("expert_email:" + sameNameLive[0].email);
            }
          }
          removedCount++;
          removedNames.push(c.name);
        }
      } else {
        prunedList.push(c);
      }
    }
    existing = prunedList;
  }

  const byEmail = new Map();
  const byMasterKey = new Map();
  const byExpertName = new Map();

  existing.forEach((c, idx) => {
    if (c.accountType === "master") {
      byMasterKey.set((c.tag || c.name || "").trim().toLowerCase(), idx);
    } else {
      const em = (c.email || "").trim().toLowerCase();
      if (em) byEmail.set(em, idx);
      byExpertName.set((c.name || "").trim().toLowerCase(), idx);
    }
  });

  // 1b. Merge live Experts from pl_experts_dashboard
  for (const exp of scannedExperts) {
    const emailKey = exp.email.trim().toLowerCase();
    const nameKey = exp.name.trim().toLowerCase();
    let idx = byEmail.has(emailKey) ? byEmail.get(emailKey) : (byExpertName.has(nameKey) && !existing[byExpertName.get(nameKey)].email ? byExpertName.get(nameKey) : undefined);

    if (idx !== undefined) {
      const prev = existing[idx];
      const changed = prev.name.trim() !== exp.name.trim() || (prev.email || "").trim().toLowerCase() !== emailKey;
      if (changed) {
        existing[idx] = {
          ...prev,
          name: exp.name.trim(),
          email: emailKey,
          syncStatus: prev.syncStatus === "new" ? "new" : "updated",
          updatedAt: now,
          lastSeenAt: now
        };
        updatedCount++;
        updatedNames.push(exp.name.trim());
      } else {
        existing[idx] = { ...prev, lastSeenAt: now };
      }
    } else {
      const newEntry = {
        id: "client_exp_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
        name: exp.name.trim(),
        accountType: "expert",
        email: emailKey,
        tag: EXPERT_DEFAULT_TAG,
        syncStatus: "new",
        createdAt: now,
        lastSeenAt: now
      };
      existing.push(newEntry);
      byEmail.set(emailKey, existing.length - 1);
      addedCount++;
      newNames.push(newEntry.name);
    }
  }

  // 2. Screen Master Tags (never bloat clients with property/PMS tags; queue clean candidates for review)
  for (const rawTag of scannedMasterTags) {
    const tagClean = rawTag.trim();
    const tagKey = tagClean.toLowerCase();
    if (!tagClean) continue;

    if (byMasterKey.has(tagKey)) {
      const idx = byMasterKey.get(tagKey);
      const prev = existing[idx];
      if ((prev.tag || "").trim() !== tagClean) {
        existing[idx] = {
          ...prev,
          tag: tagClean,
          syncStatus: prev.syncStatus === "new" ? "new" : "updated",
          updatedAt: now,
          lastSeenAt: now
        };
        updatedCount++;
        updatedNames.push(prev.name);
      } else {
        existing[idx] = { ...prev, lastSeenAt: now };
      }
      pendingMap.delete(tagKey);
      continue;
    }

    if (ignoredSet.has(tagKey)) {
      ignoredSkippedCount++;
      pendingMap.delete(tagKey);
      continue;
    }

    const cls = classifyMasterTag(tagClean);
    if (cls === "reject") {
      filteredOutCount++;
      pendingMap.delete(tagKey);
      continue;
    }

    if (!pendingMap.has(tagKey)) {
      newCandidatesCount++;
    }
    pendingMap.set(tagKey, {
      tag: tagClean,
      confidence: cls,
      foundAt: now
    });
  }

  const updatedPending = Array.from(pendingMap.values()).sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "likely" ? -1 : 1;
    return a.tag.localeCompare(b.tag);
  });

  const lastSyncSummary = {
    timestamp: now,
    addedCount,
    updatedCount,
    removedCount,
    expertTotal: scannedExperts.length,
    masterTotal: scannedMasterTags.length,
    masterCandidatesCount: updatedPending.length,
    newCandidatesCount,
    filteredOutCount,
    ignoredSkippedCount,
    totalClients: existing.length,
    newNames,
    updatedNames,
    removedNames
  };

  await chrome.storage.local.set({
    clients: existing,
    pendingMasterCandidates: updatedPending,
    removedClientKeys: Array.from(removedKeys),
    myClientKeys: Array.from(myClientKeys),
    lastSyncSummary
  });
  return lastSyncSummary;
}

async function approveMasterCandidates(approvedTags = [], rejectedTags = []) {
  const stored = await chrome.storage.local.get(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredSet = new Set(
    (Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags : []).map((t) => String(t).trim().toLowerCase())
  );
  const existingMasterKeys = new Set(
    existing
      .filter((c) => c.accountType === "master")
      .map((c) => (c.tag || c.name || "").trim().toLowerCase())
  );

  const now = new Date().toISOString();
  const processedKeys = new Set();
  let addedCount = 0;

  for (const raw of approvedTags) {
    const clean = String(raw || "").trim();
    const key = clean.toLowerCase();
    if (!clean) continue;
    processedKeys.add(key);
    ignoredSet.delete(key);
    if (!existingMasterKeys.has(key)) {
      existingMasterKeys.add(key);
      existing.push(buildMasterClientEntry(clean, now));
      addedCount++;
    }
  }

  let rejectedCount = 0;
  for (const raw of rejectedTags) {
    const clean = String(raw || "").trim();
    const key = clean.toLowerCase();
    if (!clean) continue;
    processedKeys.add(key);
    if (!ignoredSet.has(key)) {
      ignoredSet.add(key);
      rejectedCount++;
    }
  }

  const remainingPending = (Array.isArray(stored.pendingMasterCandidates) ? stored.pendingMasterCandidates : [])
    .filter((item) => item && item.tag && !processedKeys.has(item.tag.trim().toLowerCase()));

  await chrome.storage.local.set({
    clients: existing,
    ignoredMasterTags: Array.from(ignoredSet),
    pendingMasterCandidates: remainingPending
  });

  return {
    success: true,
    addedCount,
    rejectedCount,
    remainingPendingCount: remainingPending.length,
    totalClients: existing.length
  };
}

async function auditMasterTags() {
  const stored = await chrome.storage.local.get(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredCount = Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags.length : 0;
  const pendingCount = Array.isArray(stored.pendingMasterCandidates) ? stored.pendingMasterCandidates.length : 0;

  let rejectCount = 0;
  let autoSyncedCount = 0;
  let reviewCount = 0;

  for (const c of existing) {
    if (c.accountType !== "master") continue;
    const cls = classifyMasterTag(c.tag || c.name);
    if (cls === "reject") rejectCount++;
    else if (cls === "review" && !c.screened) reviewCount++;
    if ((c.id || "").startsWith("client_mst_")) autoSyncedCount++;
  }

  return { rejectCount, autoSyncedCount, reviewCount, ignoredCount, pendingCount };
}

async function cleanupMasterList(mode) {
  const stored = await chrome.storage.local.get(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredSet = new Set(
    (Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags : []).map((t) => String(t).trim().toLowerCase())
  );
  const existingPending = Array.isArray(stored.pendingMasterCandidates) ? stored.pendingMasterCandidates : [];
  const pendingMap = new Map();
  for (const item of existingPending) {
    if (item && item.tag) pendingMap.set(item.tag.trim().toLowerCase(), item);
  }

  const now = new Date().toISOString();
  let kept = existing;
  let removedCount = 0;
  let movedToReviewCount = 0;

  if (mode === "strip_rejects") {
    kept = [];
    for (const c of existing) {
      if (c.accountType === "master" && classifyMasterTag(c.tag || c.name) === "reject") {
        removedCount++;
      } else {
        kept.push(c);
      }
    }
  } else if (mode === "rescreen_auto") {
    kept = [];
    for (const c of existing) {
      if (c.accountType === "master" && (c.id || "").startsWith("client_mst_")) {
        const tagClean = (c.tag || c.name || "").trim();
        const key = tagClean.toLowerCase();
        const cls = classifyMasterTag(tagClean);
        removedCount++;
        if (cls !== "reject" && !ignoredSet.has(key)) {
          pendingMap.set(key, { tag: tagClean, confidence: cls, foundAt: now });
          movedToReviewCount++;
        }
      } else {
        kept.push(c);
      }
    }
  } else if (mode === "clear_ignored") {
    await chrome.storage.local.set({ ignoredMasterTags: [] });
    return { success: true, clearedIgnoredCount: ignoredSet.size };
  }

  const updatedPending = Array.from(pendingMap.values()).sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "likely" ? -1 : 1;
    return a.tag.localeCompare(b.tag);
  });

  await chrome.storage.local.set({
    clients: kept,
    pendingMasterCandidates: updatedPending
  });

  return {
    success: true,
    removedCount,
    movedToReviewCount,
    pendingCount: updatedPending.length,
    totalClients: kept.length
  };
}

async function syncClientsFromPriceLabs() {
  if (syncInProgress) {
    return { success: false, message: "A client sync is already running..." };
  }

  syncInProgress = true;
  let extensionTab = null;
  let scanTab = null;
  let keepScanTabOpen = false;

  try {
    await setSyncProgress({ active: true, message: "Step 1/4: Opening Synchronest Sync & RM Partners..." });

    // Open (or reuse) a persistent extension tab so progress & results never disappear when the popup closes
    const extTabUrl = chrome.runtime.getURL("popup.html?mode=tab&tab=clients");
    const existingExtTabs = await chrome.tabs.query({ url: chrome.runtime.getURL("popup.html*") });
    if (existingExtTabs.length > 0) {
      extensionTab = existingExtTabs[0];
    } else {
      extensionTab = await chrome.tabs.create({ url: extTabUrl, active: false });
    }

    // Open PriceLabs scan tab actively so user sees live step-by-step progress (never stuck on old tab)
    scanTab = await chrome.tabs.create({
      url: "https://app.pricelabs.co/pl_experts_dashboard",
      active: true,
      index: extensionTab.index + 1
    });

    await waitForTabComplete(scanTab.id, (u) => u.includes("pricelabs.co"));
    const [{ result: step1Res }] = await chrome.scripting.executeScript({
      target: { tabId: scanTab.id },
      func: injectedScanExpertsAndSwitchMaster,
      args: [MASTER_ACCOUNT_EMAIL]
    });

    if (!step1Res || step1Res.needsLogin) {
      keepScanTabOpen = true;
      await chrome.tabs.update(scanTab.id, { active: true });
      throw new Error("Please log in to PriceLabs first, then click Update Clients again.");
    }

    const scannedExperts = step1Res.experts || [];
    await setSyncProgress({
      active: true,
      message: `Step 2/4: Found ${scannedExperts.length} Experts. Switching to admin@synchronest.com...`
    });

    // Wait cleanly for the switch click to leave pl_experts_dashboard before navigating to /pricing
    if (step1Res.switchedToMaster) {
      try {
        await waitForTabComplete(scanTab.id, (u) => !u.includes("pl_experts_dashboard"), 8000);
      } catch (e) {
        // Fallback if navigation stalled briefly
      }
    }

    const currentScanTab = await chrome.tabs.get(scanTab.id);
    if (!(currentScanTab.url || "").includes("/pricing")) {
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pricing" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("/pricing") || u.includes("sign_in"));
    }

    await setSyncProgress({
      active: true,
      message: `Step 3/4: Found ${scannedExperts.length} Experts. Scanning Synchronest Master tags...`
    });

    let [{ result: step2Res }] = await chrome.scripting.executeScript({
      target: { tabId: scanTab.id },
      func: injectedScanMasterTags,
      args: [MASTER_ACCOUNT_EMAIL, scannedExperts.length]
    });

    if (step2Res?.needsLogin) {
      keepScanTabOpen = true;
      await chrome.tabs.update(scanTab.id, { active: true });
      throw new Error("Please log in to PriceLabs first, then click Update Clients again.");
    }

    if (step2Res?.wrongAccount) {
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pl_experts_dashboard" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("pl_experts_dashboard"));
      await chrome.scripting.executeScript({
        target: { tabId: scanTab.id },
        func: injectedScanExpertsAndSwitchMaster,
        args: [MASTER_ACCOUNT_EMAIL]
      });
      try {
        await waitForTabComplete(scanTab.id, (u) => !u.includes("pl_experts_dashboard"), 8000);
      } catch (e) {}
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pricing" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("/pricing"));
      const retry = await chrome.scripting.executeScript({
        target: { tabId: scanTab.id },
        func: injectedScanMasterTags,
        args: [MASTER_ACCOUNT_EMAIL, scannedExperts.length]
      });
      step2Res = retry[0]?.result;
    }

    if (!step2Res || !step2Res.success) {
      keepScanTabOpen = true;
      throw new Error(step2Res?.reason || "Failed to scan Master tags from admin@synchronest.com.");
    }

    const scannedMasterTags = step2Res.tags || [];
    const summary = await mergeSyncedClients(scannedExperts, scannedMasterTags);

    const candPart = summary.masterCandidatesCount > 0
      ? ` ${summary.masterCandidatesCount} Master name candidate(s) ready to review (${summary.filteredOutCount} property/code tags auto-filtered).`
      : ` All Master tags clean (${summary.filteredOutCount} property/code tags filtered).`;
    const syncParts = [];
    if (summary.addedCount > 0) syncParts.push(`+${summary.addedCount} added`);
    if (summary.updatedCount > 0) syncParts.push(`${summary.updatedCount} updated`);
    if (summary.removedCount > 0) syncParts.push(`${summary.removedCount} stale removed`);
    const doneMessage = syncParts.length > 0
      ? `Sync complete! (${syncParts.join(", ")}).${candPart}`
      : `Sync complete (${summary.expertTotal} Experts).${candPart}`;

    await setSyncProgress({ active: false, message: "", doneMessage, finishedAt: Date.now() });

    if (extensionTab) {
      await chrome.tabs.update(extensionTab.id, { active: true }).catch(() => {});
    }
    return { success: true, summary };
  } catch (err) {
    keepScanTabOpen = true;
    await setSyncProgress({ active: false, error: err.message, finishedAt: Date.now() });
    return { success: false, message: err.message };
  } finally {
    syncInProgress = false;
    if (scanTab && !keepScanTabOpen) {
      chrome.tabs.remove(scanTab.id).catch(() => {});
    }
  }
}

// ============================================================================
// 8. Runtime Message Listener
// ============================================================================

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "ensure_seeded") {
    seedBundledClientsIfNeeded().then(sendResponse);
    return true;
  }

  if (request.action === "launch_bookmarks") {
    launchSynchronestBookmarks().then(sendResponse);
    return true;
  }

  if (request.action === "launch_task") {
    launchClientTask(request.client, request.taskType).then(sendResponse);
    return true;
  }

  if (request.action === "sync_clients") {
    syncClientsFromPriceLabs().then(sendResponse);
    return true;
  }

  if (request.action === "audit_master_tags") {
    auditMasterTags().then(sendResponse);
    return true;
  }

  if (request.action === "approve_master_candidates") {
    approveMasterCandidates(request.approvedTags, request.rejectedTags).then(sendResponse);
    return true;
  }

  if (request.action === "cleanup_master_list") {
    cleanupMasterList(request.mode).then(sendResponse);
    return true;
  }

  if (request.action === "remember_desk_context") {
    rememberDeskClickContext(request, sender.tab).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (request.action === "remember_pricelabs_tab_account") {
    if (sender.tab?.id && request.email) {
      tabExpectedAccounts.set(sender.tab.id, {
        email: String(request.email).trim().toLowerCase(),
        timestamp: Date.now()
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (request.action === "open_desk_listing") {
    handleOpenDeskListing(request, sender.tab)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, message: err.message }));
    return true;
  }
});

// ============================================================================
// 9. Pacing Desk -> PriceLabs Listing Auto-Switcher (#sn-account)
// ============================================================================

const deskTabClients = new Map();
const handledDeskListingTabs = new Set();
const recentDeskContexts = [];
const tabExpectedAccounts = new Map();

function stripSnAccountHash(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const match = (u.hash || "").match(/sn-account=([^&]+)/i);
    const snAccountId = match ? decodeURIComponent(match[1]).trim() : "";
    if (/^#?sn-account=/i.test(u.hash || "")) {
      u.hash = "";
    }
    return { cleanUrl: u.toString(), snAccountId, listingId: u.searchParams.get("listings") || "" };
  } catch (_) {
    return { cleanUrl: rawUrl, snAccountId: "", listingId: "" };
  }
}

function installPacingDeskLinkInterceptor() {
  if (window.__synchDeskInterceptorInstalled) return;
  window.__synchDeskInterceptorInstalled = true;

  const extractReportClientName = () => {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt || !/pacing window:/i.test(txt)) continue;
      let cur = node.parentElement;
      for (let depth = 0; depth < 5 && cur && cur !== document.body; depth++) {
        const full = (cur.innerText || cur.textContent || "").replace(/\s+/g, " ").trim();
        if (/pacing window:/i.test(full) && !full.includes("Reset to all accounts")) {
          const rect = cur.getBoundingClientRect();
          if (rect.top < 260 && rect.width >= 150 && rect.height >= 20 && rect.height <= 70) {
            let before = full.split(/pacing window:/i)[0] || "";
            before = before.replace(/^report\b[\s·:|–-]*/i, "").replace(/[\s·:|–-]+$/g, "").trim();
            if (!before || /^(all accounts|all properties|custom|select report|\d+\s+accounts?)$/i.test(before)) {
              return "";
            }
            return before;
          }
        }
        cur = cur.parentElement;
      }
    }
    return "";
  };

  const extractRowContext = (anchor) => {
    const rowEl = anchor.closest("tr, [role='row']") || anchor.parentElement?.parentElement || anchor.parentElement;
    if (!rowEl) return { rowListingName: "", rowSubtitle: "" };
    const cell = anchor.closest("td, th, [role='cell'], [role='gridcell']") || rowEl;
    const rawLines = (cell.innerText || cell.textContent || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^(month|revpar|revenue|occupancy)/i.test(l));
    return {
      rowListingName: rawLines[0] || "",
      rowSubtitle: rawLines[1] || ""
    };
  };

  const buildPayload = (anchor) => {
    const rawUrl = anchor.href;
    let snAccountId = "";
    let cleanUrl = rawUrl;
    let listingId = "";
    try {
      const u = new URL(rawUrl);
      const match = (u.hash || "").match(/sn-account=([^&]+)/i);
      snAccountId = match ? decodeURIComponent(match[1]).trim() : "";
      if (/^#?sn-account=/i.test(u.hash || "")) {
        u.hash = "";
      }
      cleanUrl = u.toString();
      listingId = u.searchParams.get("listings") || "";
    } catch (_) {}

    const reportClientName = extractReportClientName();
    const { rowListingName, rowSubtitle } = extractRowContext(anchor);
    return { rawUrl, cleanUrl, snAccountId, listingId, reportClientName, rowListingName, rowSubtitle };
  };

  const findPriceLabsListingAnchor = (target) => {
    const anchor = target?.closest?.('a[href*="app.pricelabs.co"]');
    if (!anchor || !anchor.href) return null;
    if (!anchor.href.includes("/pricing") && !anchor.href.includes("listings=")) return null;
    return anchor;
  };

  const onPointerActivate = (e) => {
    if (!chrome?.runtime?.id) return;
    if (e.type === "click" && e.button !== 0) return;
    if (e.type === "auxclick" && e.button !== 1) return;

    const anchor = findPriceLabsListingAnchor(e.target);
    if (!anchor) return;

    const payload = buildPayload(anchor);
    const openInBackground = e.type === "auxclick" || e.ctrlKey || e.metaKey || e.shiftKey;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();

    try {
      chrome.runtime.sendMessage({
        action: "open_desk_listing",
        ...payload,
        openInBackground
      }, (resp) => {
        if (chrome.runtime.lastError || !resp?.handled) {
          window.open(payload.rawUrl, "_blank", "noopener");
        }
      });
    } catch (_) {
      window.open(payload.rawUrl, "_blank", "noopener");
    }
  };

  const onPreContext = (e) => {
    if (!chrome?.runtime?.id) return;
    const anchor = findPriceLabsListingAnchor(e.target);
    if (!anchor) return;
    const payload = buildPayload(anchor);
    try {
      chrome.runtime.sendMessage({ action: "remember_desk_context", ...payload }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  };

  document.addEventListener("click", onPointerActivate, true);
  document.addEventListener("auxclick", onPointerActivate, true);
  document.addEventListener("contextmenu", onPreContext, true);
}

function installPriceLabsSessionTracker() {
  if (window.__synchPriceLabsTrackerInstalled) return;
  window.__synchPriceLabsTrackerInstalled = true;

  const readCurrentBannerEmail = () => {
    const bodyText = document.body?.innerText || "";
    if (/no listings to show/i.test(bodyText)) return "";
    const m = bodyText.match(/logged into the account\s*\(\s*UID\s*:\s*[^)]+\)\s*with email\s*([^\s\n]+)/i);
    if (m) return m[1].trim().toLowerCase();
    const fb = bodyText.match(/with email\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    return fb ? fb[1].trim().toLowerCase() : "";
  };

  const recordOnListingClick = (e) => {
    if (!chrome?.runtime?.id) return;
    const target = e.target;
    if (!target || !target.closest) return;
    const btn = target.closest('button, a, [role="button"]');
    if (!btn) return;
    const text = (btn.innerText || btn.textContent || "").trim().toLowerCase();
    const href = btn.getAttribute("href") || btn.href || "";
    const isListingOpen = text.includes("review prices") || href.includes("listings=");
    if (!isListingOpen) return;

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
}

async function injectPriceLabsSessionTracker(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: installPriceLabsSessionTracker
    });
  } catch (_) {}
}

async function injectDeskInterceptor(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: installPacingDeskLinkInterceptor
    });
  } catch (_) {}
}

async function injectInterceptorIntoOpenDeskTabs() {
  try {
    const deskTabs = await chrome.tabs.query({ url: "*://desk.synchronest.com/*" });
    for (const tab of deskTabs) {
      if (tab.id) await injectDeskInterceptor(tab.id);
    }
    const plTabs = await chrome.tabs.query({ url: "*://app.pricelabs.co/*" });
    for (const tab of plTabs) {
      if (tab.id && !(tab.url || "").includes("pl_experts_dashboard")) {
        await injectPriceLabsSessionTracker(tab.id);
      }
    }
  } catch (_) {}
}

async function rememberDeskClickContext(payload, senderTab) {
  recentDeskContexts.unshift({
    ...payload,
    senderTabId: senderTab?.id || null,
    timestamp: Date.now()
  });
  if (recentDeskContexts.length > 20) recentDeskContexts.length = 20;
}

function readActivePriceLabsSessionInPage() {
  const bodyText = document.body?.innerText || "";
  const emailMatch = bodyText.match(/logged into the account\s*\(\s*UID\s*:\s*([^)]+)\)\s*with email\s*([^\s\n]+)/i);
  if (emailMatch) {
    return { uid: emailMatch[1].trim(), email: emailMatch[2].trim().toLowerCase() };
  }
  const fallbackMatch = bodyText.match(/with email\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
  return { uid: "", email: fallbackMatch ? fallbackMatch[1].trim().toLowerCase() : "" };
}

let lastKnownPriceLabsEmail = "";

async function getCurrentOpenPriceLabsSession() {
  try {
    const tabs = await chrome.tabs.query({ url: "*://app.pricelabs.co/*" });
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    for (const tab of tabs) {
      const url = tab.url || "";
      if (!tab.id || url.includes("pl_experts_dashboard") || url.includes("sign_in") || url.includes("login")) continue;
      try {
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: readActivePriceLabsSessionInPage
        });
        if (result?.email) {
          lastKnownPriceLabsEmail = result.email;
          return result;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return { uid: "", email: lastKnownPriceLabsEmail };
}

async function resolveDeskClientCandidates({ snAccountId, reportClientName, rowSubtitle, senderTabId }) {
  const stored = await chrome.storage.local.get(["clients", "snAccountMap"]);
  const clients = Array.isArray(stored.clients) ? stored.clients : [];
  const snAccountMap = stored.snAccountMap && typeof stored.snAccountMap === "object" ? stored.snAccountMap : {};

  const candidates = [];
  const seenKeys = new Set();
  const pushCandidate = (item, reason) => {
    if (!item) return;
    const accountType = item.accountType === "master" ? "master" : "expert";
    const email = accountType === "master" ? MASTER_ACCOUNT_EMAIL : (item.email || "").trim().toLowerCase();
    const name = (item.name || "").trim();
    const key = email ? `${accountType}:${email}` : `${accountType}:name:${name.toLowerCase()}`;
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    candidates.push({
      name: name || (accountType === "master" ? MASTER_USER_LABEL : ""),
      email,
      accountType,
      tag: item.tag || name,
      searchByNameOnly: !email,
      reason
    });
  };

  // 1. Exact previously verified #sn-account ID mapping
  if (snAccountId && snAccountMap[snAccountId]) {
    pushCandidate(snAccountMap[snAccountId], "cached_sn_account");
  }

  const reportLow = (reportClientName || "").trim().toLowerCase();
  const subLow = (rowSubtitle || "").trim().toLowerCase();

  // 2. Client launched on this Pacing Desk tab (disambiguates duplicate names like Adam Magyar)
  const tabClient = senderTabId ? deskTabClients.get(senderTabId) : null;
  if (tabClient && (!reportLow || (tabClient.name || "").trim().toLowerCase() === reportLow)) {
    pushCandidate(tabClient, "tab_launched_client");
  }

  // 3. Exact match of the REPORT bar client name against saved clients
  if (reportLow) {
    const exactMatches = clients.filter((c) => {
      const cName = (c.name || "").trim().toLowerCase();
      const cTag = (c.tag || "").trim().toLowerCase();
      return cName === reportLow || (c.accountType === "master" && cTag === reportLow);
    });
    // Prefer Expert matches before Master, and newest/most-recently-seen entries first
    exactMatches.sort((a, b) => {
      const typeDiff = (a.accountType === "expert" ? 0 : 1) - (b.accountType === "expert" ? 0 : 1);
      if (typeDiff !== 0) return typeDiff;
      const aTime = Date.parse(a.lastSeenAt || a.updatedAt || a.createdAt || 0) || 0;
      const bTime = Date.parse(b.lastSeenAt || b.updatedAt || b.createdAt || 0) || 0;
      return bTime - aTime;
    });
    for (const c of exactMatches) {
      pushCandidate(c, "report_client_match");
    }

    // Fallback: search by name on pl_experts_dashboard if stored email(s) went stale, then Master
    pushCandidate({ name: reportClientName.trim(), email: "", accountType: "expert" }, "unsynced_expert_name");
    pushCandidate({ name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master" }, "master_fallback");
  }

  // 4. Fallback if REPORT bar was generic ("All accounts"): try row subtitle match
  if (!reportLow && subLow) {
    const subMatches = clients.filter((c) => {
      const cName = (c.name || "").trim().toLowerCase();
      const cTag = (c.tag || "").trim().toLowerCase();
      return cName === subLow || (c.accountType === "master" && cTag === subLow);
    });
    for (const c of subMatches) {
      pushCandidate(c, "row_subtitle_match");
    }
  }

  // 5. Final safety net: Master account
  pushCandidate({ name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master" }, "master_safety_net");

  return candidates;
}

async function saveSnAccountMapping(snAccountId, candidate) {
  if (!snAccountId || !candidate || (!candidate.email && !candidate.name)) return;
  try {
    const stored = await chrome.storage.local.get(["snAccountMap"]);
    const map = stored.snAccountMap && typeof stored.snAccountMap === "object" ? stored.snAccountMap : {};
    map[snAccountId] = {
      name: candidate.name,
      email: candidate.email,
      accountType: candidate.accountType,
      tag: candidate.tag || candidate.name,
      updatedAt: new Date().toISOString()
    };
    await chrome.storage.local.set({ snAccountMap: map });
  } catch (_) {}
}

function inspectPriceLabsListingStateInPage(listingId) {
  return new Promise((resolve) => {
    const readBanner = () => {
      const bodyText = document.body?.innerText || "";
      const emailMatch = bodyText.match(/logged into the account\s*\(\s*UID\s*:\s*([^)]+)\)\s*with email\s*([^\s\n]+)/i);
      if (emailMatch) {
        return { uid: emailMatch[1].trim(), email: emailMatch[2].trim().toLowerCase() };
      }
      const fallback = bodyText.match(/with email\s*([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
      return { uid: "", email: fallback ? fallback[1].trim().toLowerCase() : "" };
    };

    let ticks = 0;
    let noListingsStreak = 0;
    const maxTicks = 48; // ~12s
    const timer = setInterval(() => {
      ticks++;
      const url = window.location.href || "";
      if (url.includes("sign_in") || url.includes("login")) {
        clearInterval(timer);
        resolve({ status: "needs_login", banner: readBanner() });
        return;
      }

      const bodyLow = (document.body?.innerText || "").toLowerCase();
      const banner = readBanner();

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
}

function automatePriceLabsSwitchCandidate(targetEmail, targetName, finalDestination, fastFailMs = 2500) {
  return new Promise((resolve) => {
    console.log(`[Synchronest] Switching PriceLabs account to ${targetName || targetEmail} (${targetEmail || "by name"})...`);

    let overlay = document.getElementById("synchronest-status-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "synchronest-status-overlay";
      overlay.style.cssText = `
        position: fixed;
        top: 18px;
        right: 24px;
        background: #0c0b0a;
        color: #f5f5f4;
        border: 1px solid rgba(212, 163, 115, 0.55);
        border-radius: 8px;
        padding: 10px 15px;
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12.5px;
        box-shadow: 0 12px 28px rgba(0,0,0,0.65);
        z-index: 999999;
        display: flex;
        align-items: center;
        gap: 10px;
      `;
      overlay.innerHTML = `
        <svg width="22" height="22" viewBox="0 0 28 28" fill="none" style="flex-shrink:0"><rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="#f5f5f4"/><path d="M18.6 9.8C18.2 8.2 16.5 7.4 14.1 7.4C11.4 7.4 9.6 8.7 9.6 10.6C9.6 12.6 11.4 13.4 14.3 13.9C17.1 14.4 18.8 15.3 18.8 17.5C18.8 19.7 16.8 21 13.8 21C10.9 21 9.1 19.8 8.7 17.9" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/></svg>
        <div>
          <strong style="color: #d4a373; display: block; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase;">Synchronest · Switching</strong>
          <span id="synch-overlay-msg" style="font-size: 12px; color: #f5f5f4;">Looking up ${targetName || targetEmail}...</span>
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
      const prevValue = input.value;
      const protoSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
      if (protoSetter) protoSetter.call(input, value);
      else input.value = value;
      if (input._valueTracker) {
        input._valueTracker.setValue(prevValue === value ? "__synch_force__" : prevValue);
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter" }));
    };

    const cleanEmail = (targetEmail || "").toLowerCase().trim();
    const cleanName = (targetName || "").toLowerCase().trim();
    const searchTerm = cleanEmail || (targetName || "").trim();

    let cardsReadyAt = null;
    let attempts = 0;
    const maxAttempts = 60;

    const timer = setInterval(() => {
      attempts++;
      const url = window.location.href || "";
      if (url.includes("sign_in") || url.includes("login")) {
        clearInterval(timer);
        setStatus("Please log in to PriceLabs first.");
        resolve({ success: false, reason: "needs_login" });
        return;
      }

      const bodyText = document.body?.innerText || "";
      const cardsLoaded = bodyText.includes("@") || (cardsReadyAt !== null);
      const searchInput = document.querySelector('input[placeholder*="Search" i], input[type="search"], input[type="text"]');

      if (searchInput && (cardsLoaded || attempts > 8)) {
        if (cardsReadyAt === null && bodyText.includes("@")) {
          cardsReadyAt = Date.now();
        }
        if (searchInput.value !== searchTerm) {
          setStatus(`Searching: ${targetName || searchTerm}`);
          triggerInputChange(searchInput, searchTerm);
          if (cardsReadyAt === null) cardsReadyAt = Date.now();
        }

        const candidateCards = Array.from(document.querySelectorAll("div, a, tr, li, button"));
        const matches = candidateCards.filter((el) => {
          if (el.closest("#synchronest-status-overlay")) return false;
          const text = (el.innerText || el.textContent || "").toLowerCase();
          const matchesTerm = cleanEmail ? text.includes(cleanEmail) : (cleanName && text.includes(cleanName));
          return matchesTerm && text.length < 250 && el.offsetHeight > 20 && el.offsetWidth > 40;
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

            const simulateFullClick = (el) => {
              if (!el) return;
              el.focus?.();
              el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
              el.click?.();
            };

            simulateFullClick(cardContainer);
            const clickableChild = cardContainer.querySelector('a, button, [role="button"]');
            if (clickableChild && clickableChild !== cardContainer) simulateFullClick(clickableChild);
            if (matches[0] && matches[0] !== cardContainer) simulateFullClick(matches[0]);

            setStatus("Account selected! Opening property...");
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

        if (cardsReadyAt !== null && (Date.now() - cardsReadyAt) >= fastFailMs) {
          clearInterval(timer);
          resolve({ success: false, reason: "not_found" });
          return;
        }
      }

      if (attempts >= maxAttempts) {
        clearInterval(timer);
        setStatus(`Could not find ${searchTerm}.`);
        resolve({ success: false, reason: "timeout" });
      }
    }, 200);
  });
}

async function switchCandidateAndOpenListing(tabId, candidate, cleanUrl, listingId, { skipDashboardReload = false } = {}) {
  if (!skipDashboardReload) {
    await chrome.tabs.update(tabId, { url: "https://app.pricelabs.co/pl_experts_dashboard" });
    await waitForTabComplete(tabId, (u) => u.includes("pl_experts_dashboard") || u.includes("sign_in"), 20000);
  }

  const tabNow = await chrome.tabs.get(tabId);
  if ((tabNow.url || "").includes("sign_in") || (tabNow.url || "").includes("login")) {
    return { switched: false, reason: "needs_login" };
  }

  const fastFailMs = candidate.searchByNameOnly ? 1400 : 1600;
  const [{ result: switchRes }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: automatePriceLabsSwitchCandidate,
    args: [candidate.email || "", candidate.name || "", cleanUrl, fastFailMs]
  });

  if (!switchRes?.success) {
    return { switched: false, reason: switchRes?.reason || "not_found" };
  }

  // Ensure the tab lands on the exact property URL even if PriceLabs initially redirects to /pricing or /dashboard
  const redirected = await new Promise((resolve) => {
    let settled = false;
    let fallbackCheckTimer = null;
    let hardTimeout = null;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackCheckTimer);
      clearTimeout(hardTimeout);
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve(ok);
    };

    const isTargetUrl = (u) => {
      if (!u || u.includes("pl_experts_dashboard")) return false;
      if (listingId) return u.includes(`listings=${listingId}`);
      return u === cleanUrl || u.includes("/pricing");
    };

    const onUpd = (uId, changeInfo, uTab) => {
      if (uId !== tabId || changeInfo.status !== "complete") return;
      const u = uTab.url || "";
      if (isTargetUrl(u) || u.includes("sign_in") || u.includes("login")) {
        finish(true);
      } else if ((u.includes("/pricing") || u.includes("/dashboard")) && !u.includes("pl_experts_dashboard")) {
        chrome.tabs.update(tabId, { url: cleanUrl }).catch(() => {});
      }
    };

    chrome.tabs.onUpdated.addListener(onUpd);
    fallbackCheckTimer = setTimeout(() => {
      chrome.tabs.get(tabId, (t) => {
        if (settled) return;
        const u = t?.url || "";
        if (isTargetUrl(u)) {
          finish(true);
        } else if (!u.includes("pl_experts_dashboard")) {
          chrome.tabs.update(tabId, { url: cleanUrl }).catch(() => {});
        }
      });
    }, 3800);

    hardTimeout = setTimeout(() => finish(true), 12000);
  });

  return { switched: redirected };
}

async function verifyAndRecoverListingTab(tabId, { cleanUrl, listingId, snAccountId, candidates, initialIndex = 0, failedOnDashboard = false }) {
  try {
    let candidateIdx = initialIndex;
    let lastTriedCandidate = initialIndex > 0 ? candidates[initialIndex - 1] : null;
    const triedKeys = new Set();
    if (lastTriedCandidate) {
      triedKeys.add(`${lastTriedCandidate.accountType}:${lastTriedCandidate.email || lastTriedCandidate.name}`);
    }

    const waitForListingPage = () => waitForTabComplete(
      tabId,
      (u) => u.includes("app.pricelabs.co") && !u.includes("pl_experts_dashboard") && (
        !listingId || u.includes(`listings=${listingId}`) || u.includes("sign_in") || u.includes("login")
      ),
      20000
    );

    const tryRemainingCandidatesOnDashboard = async (bannerEmail = "", skipReloadFirst = false) => {
      let alreadyOnDashboard = skipReloadFirst;
      while (candidateIdx < candidates.length) {
        const cand = candidates[candidateIdx++];
        const key = `${cand.accountType}:${cand.email || cand.name}`;
        if (triedKeys.has(key)) continue;
        if (cand.email && bannerEmail && bannerEmail === cand.email) {
          triedKeys.add(key);
          continue;
        }
        triedKeys.add(key);
        lastTriedCandidate = cand;

        const switchAttempt = await switchCandidateAndOpenListing(tabId, cand, cleanUrl, listingId, {
          skipDashboardReload: alreadyOnDashboard
        });
        alreadyOnDashboard = true;

        if (switchAttempt.switched) {
          if (cand.email) lastKnownPriceLabsEmail = cand.email;
          return { outcome: "switched" };
        }
        if (switchAttempt.reason === "needs_login") {
          return { outcome: "needs_login" };
        }
      }
      return { outcome: "exhausted" };
    };

    if (failedOnDashboard) {
      // Pre-switch already failed while staying on pl_experts_dashboard; try remaining candidates right here
      const res = await tryRemainingCandidatesOnDashboard("", true);
      if (res.outcome !== "switched") {
        await chrome.tabs.update(tabId, { url: cleanUrl }).catch(() => {});
        return;
      }
    }

    for (let round = 0; round < candidates.length + 1; round++) {
      await waitForListingPage();

      const curTab = await chrome.tabs.get(tabId);
      const curUrl = curTab.url || "";
      if (curUrl.includes("sign_in") || curUrl.includes("login")) return;

      const [{ result: pageState }] = await chrome.scripting.executeScript({
        target: { tabId },
        func: inspectPriceLabsListingStateInPage,
        args: [listingId]
      });

      if (pageState?.banner?.email) {
        lastKnownPriceLabsEmail = pageState.banner.email;
      }

      if (pageState?.status === "loaded") {
        const bannerEmail = (pageState.banner?.email || "").toLowerCase();
        if (snAccountId && bannerEmail) {
          let winningAccount = candidates.find((c) => c.email && c.email === bannerEmail);
          if (!winningAccount) {
            if (bannerEmail === MASTER_ACCOUNT_EMAIL) {
              winningAccount = { name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master", tag: MASTER_USER_LABEL };
            } else {
              winningAccount = {
                name: lastTriedCandidate?.name || bannerEmail,
                email: bannerEmail,
                accountType: "expert",
                tag: EXPERT_DEFAULT_TAG
              };
            }
          }
          await saveSnAccountMapping(snAccountId, winningAccount);
        }
        return;
      }

      if (pageState?.status === "needs_login") return;

      const res = await tryRemainingCandidatesOnDashboard(
        pageState?.status === "no_listings" ? (pageState.banner?.email || "") : "",
        false
      );
      if (res.outcome !== "switched") return;
    }
  } catch (err) {
    console.warn("[Synchronest] Auto-switch listing check ended:", err?.message || err);
  } finally {
    handledDeskListingTabs.delete(tabId);
  }
}

async function handleOpenDeskListing(request, senderTab) {
  const { rawUrl, cleanUrl, snAccountId, listingId, reportClientName, rowSubtitle, openInBackground } = request;
  if (!cleanUrl) return { handled: false };

  const candidates = await resolveDeskClientCandidates({
    snAccountId,
    reportClientName,
    rowSubtitle,
    senderTabId: senderTab?.id
  });

  const session = await getCurrentOpenPriceLabsSession();
  const primary = candidates[0];

  const createOpts = {
    url: cleanUrl,
    active: !openInBackground
  };
  if (senderTab && typeof senderTab.index === "number") {
    createOpts.index = senderTab.index + 1;
  }

  // If we know the active PriceLabs email and it differs from our primary candidate's known email,
  // go straight to pl_experts_dashboard to avoid flashing the blank "No Listings To Show" page.
  const shouldPreSwitch = Boolean(
    primary &&
    primary.email &&
    session.email &&
    session.email !== primary.email
  );

  if (shouldPreSwitch) {
    createOpts.url = "https://app.pricelabs.co/pl_experts_dashboard";
  }

  const newTab = await chrome.tabs.create(createOpts);
  handledDeskListingTabs.add(newTab.id);

  if (senderTab?.groupId && senderTab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
    chrome.tabs.group({ tabIds: [newTab.id], groupId: senderTab.groupId }).catch(() => {});
  }

  if (shouldPreSwitch) {
    (async () => {
      const attempt = await switchCandidateAndOpenListing(newTab.id, primary, cleanUrl, listingId);
      if (attempt.switched) {
        await verifyAndRecoverListingTab(newTab.id, { cleanUrl, listingId, snAccountId, candidates, initialIndex: 1 });
      } else if (attempt.reason !== "needs_login") {
        // Stay on pl_experts_dashboard and immediately try remaining candidates
        await verifyAndRecoverListingTab(newTab.id, {
          cleanUrl,
          listingId,
          snAccountId,
          candidates: [primary, ...candidates.slice(1)],
          initialIndex: 1,
          failedOnDashboard: true
        });
      } else {
        handledDeskListingTabs.delete(newTab.id);
      }
    })();
  } else {
    verifyAndRecoverListingTab(newTab.id, { cleanUrl, listingId, snAccountId, candidates, initialIndex: 0 });
  }

  return { handled: true, tabId: newTab.id };
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = tab?.url || "";
  if (url.includes("desk.synchronest.com") && (changeInfo.status === "loading" || changeInfo.status === "complete")) {
    injectDeskInterceptor(tabId);
    return;
  }

  if (url.includes("app.pricelabs.co/pl_experts_dashboard")) {
    tabExpectedAccounts.delete(tabId);
    return;
  }

  if (url.includes("app.pricelabs.co/pricing") && (changeInfo.status === "loading" || changeInfo.status === "complete")) {
    injectPriceLabsSessionTracker(tabId);
  }

  // Fallback for right-click "Open link in new tab", pasted #sn-account= URLs,
  // or clicking "Review Prices" on an older PriceLabs tab whose shared session changed in another tab.
  if (
    (changeInfo.status === "complete" || Boolean(changeInfo.url)) &&
    url.includes("app.pricelabs.co/pricing") &&
    url.includes("listings=") &&
    !handledDeskListingTabs.has(tabId)
  ) {
    const { cleanUrl, snAccountId, listingId } = stripSnAccountHash(url);
    const matchingCtx = recentDeskContexts.find(
      (c) => (Date.now() - c.timestamp) < 20000 && ((snAccountId && c.snAccountId === snAccountId) || (listingId && c.listingId === listingId))
    );
    const expectedFromSelf = tabExpectedAccounts.get(tabId);
    const expectedFromOpener = tab?.openerTabId ? tabExpectedAccounts.get(tab.openerTabId) : null;
    const expectedTabAcc = (expectedFromSelf && (Date.now() - expectedFromSelf.timestamp) < 30000)
      ? expectedFromSelf
      : ((expectedFromOpener && (Date.now() - expectedFromOpener.timestamp) < 30000) ? expectedFromOpener : null);

    if (!snAccountId && !matchingCtx && !expectedTabAcc) return;

    if (expectedFromSelf) tabExpectedAccounts.delete(tabId);
    handledDeskListingTabs.add(tabId);
    (async () => {
      if (snAccountId || matchingCtx) {
        const candidates = await resolveDeskClientCandidates({
          snAccountId: snAccountId || matchingCtx?.snAccountId || "",
          reportClientName: matchingCtx?.reportClientName || "",
          rowSubtitle: matchingCtx?.rowSubtitle || "",
          senderTabId: matchingCtx?.senderTabId || null
        });
        await verifyAndRecoverListingTab(tabId, {
          cleanUrl,
          listingId,
          snAccountId: snAccountId || matchingCtx?.snAccountId || "",
          candidates,
          initialIndex: 0
        });
      } else if (expectedTabAcc?.email) {
        const stored = await chrome.storage.local.get(["clients"]);
        const clients = Array.isArray(stored.clients) ? stored.clients : [];
        const matchedClient = clients.find((c) => (c.email || "").trim().toLowerCase() === expectedTabAcc.email);
        const isMaster = expectedTabAcc.email === MASTER_ACCOUNT_EMAIL;
        await verifyAndRecoverListingTab(tabId, {
          cleanUrl,
          listingId,
          snAccountId: "",
          candidates: [{
            name: matchedClient?.name || (isMaster ? MASTER_USER_LABEL : expectedTabAcc.email),
            email: expectedTabAcc.email,
            accountType: isMaster ? "master" : "expert",
            tag: matchedClient?.tag || (isMaster ? MASTER_USER_LABEL : EXPERT_DEFAULT_TAG)
          }],
          initialIndex: 0
        });
      }
    })();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  deskTabClients.delete(tabId);
  handledDeskListingTabs.delete(tabId);
  tabExpectedAccounts.delete(tabId);
});

injectInterceptorIntoOpenDeskTabs();
