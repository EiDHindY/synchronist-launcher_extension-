// Synchronest Launcher & Operations Popup Script (v2.1)

// Apply saved color-scheme override immediately before DOM ready
(function initSavedTheme() {
  try {
    const saved = localStorage.getItem("color-scheme");
    if (saved === "light" || saved === "dark") {
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.content = saved;
    }
  } catch (_) {}
})();

document.addEventListener("DOMContentLoaded", () => {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("mode") === "tab" || window.innerWidth > 540) {
    document.body.classList.add("tab-mode");
  }

  // Theme Elements
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  const themeToggleBtn = document.getElementById("theme-toggle-btn");
  const darkMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

  // Navigation & Header Elements
  const btnLaunchBookmarks = document.getElementById("btn-launch-bookmarks");
  const syncResultBadges = document.getElementById("sync-result-badges");
  const badgeNewCount = document.getElementById("badge-new-count");
  const badgeUpdCount = document.getElementById("badge-upd-count");
  const tabTasksBtn = document.getElementById("tab-tasks-btn");
  const tabClientsBtn = document.getElementById("tab-clients-btn");
  const viewTasks = document.getElementById("view-tasks");
  const viewClients = document.getElementById("view-clients");
  const statusBanner = document.getElementById("status-banner");

  // Tasks View Elements
  const myClientsSection = document.getElementById("my-clients-section");
  const myClientsCount = document.getElementById("my-clients-count");
  const myClientsSearch = document.getElementById("my-clients-search");
  const myClientsList = document.getElementById("my-clients-list");
  const myClientsNoMatch = document.getElementById("my-clients-no-match");
  const myClientsEmpty = document.getElementById("my-clients-empty");
  const btnBrowseAllClients = document.getElementById("btn-browse-all-clients");
  const clientPickerBtn = document.getElementById("client-picker-btn");
  const clientPickerLabel = document.getElementById("client-picker-label");
  const clientPickerPopover = document.getElementById("client-picker-popover");
  const btnQuickAddClient = document.getElementById("btn-quick-add-client");
  const pickerDefaultLabel = "All";
  const selectedClientCard = document.getElementById("selected-client-card");
  const btnToggleSelectedMyClient = document.getElementById("btn-toggle-selected-my-client");
  const infoClientName = document.getElementById("info-client-name");
  const infoClientSyncBadge = document.getElementById("info-client-sync-badge");
  const infoClientType = document.getElementById("info-client-type");
  const infoClientEmail = document.getElementById("info-client-email");
  const infoClientTag = document.getElementById("info-client-tag");
  const btnTaskLbd = document.getElementById("btn-task-lbd");
  const btnTaskPacing = document.getElementById("btn-task-pacing");

  // Clients View Elements
  const btnSyncClients = document.getElementById("btn-sync-clients");
  const btnSyncInfo = document.getElementById("btn-sync-info");
  const syncInfoPopover = document.getElementById("sync-info-popover");
  const btnExportClients = document.getElementById("btn-export-clients");
  const btnShowAddForm = document.getElementById("btn-show-add-form");
  const syncSummaryTitle = document.getElementById("sync-summary-title");
  const syncSummaryStats = document.getElementById("sync-summary-stats");
  const syncSummaryDetails = document.getElementById("sync-summary-details");
  const syncSummaryDetailsLabel = document.getElementById("sync-summary-details-label");
  const syncSummaryChips = document.getElementById("sync-summary-chips");
  const btnClearSyncBadges = document.getElementById("btn-clear-sync-badges");
  const masterCleanupBanner = document.getElementById("master-cleanup-banner");
  const masterCleanupText = document.getElementById("master-cleanup-text");
  const btnStripRejectTags = document.getElementById("btn-strip-reject-tags");
  const btnRescreenAutoTags = document.getElementById("btn-rescreen-auto-tags");
  const masterReviewCard = document.getElementById("master-review-card");
  const masterReviewCount = document.getElementById("master-review-count");
  const reviewSelectedBadge = document.getElementById("review-selected-badge");
  const candidateSearch = document.getElementById("candidate-search");
  const btnCandLikely = document.getElementById("btn-cand-likely");
  const btnCandAll = document.getElementById("btn-cand-all");
  const btnCandNone = document.getElementById("btn-cand-none");
  const candidatesGrid = document.getElementById("candidates-grid");
  const btnCommitCandidates = document.getElementById("btn-commit-candidates");
  const btnIgnoreAllCandidates = document.getElementById("btn-ignore-all-candidates");
  const clientsSearch = document.getElementById("clients-search");
  const selectPageSize = document.getElementById("select-page-size");
  const pillAllCount = document.getElementById("pill-all-count");
  const pillMyCount = document.getElementById("pill-my-count");
  const pillChangedCount = document.getElementById("pill-changed-count");
  const pillExpertCount = document.getElementById("pill-expert-count");
  const pillMasterCount = document.getElementById("pill-master-count");
  const filterPills = Array.from(document.querySelectorAll(".filter-pill"));
  const clientsListContainer = document.getElementById("clients-list-container");
  const clientsTable = document.getElementById("clients-table");
  const clientsTableBody = document.getElementById("clients-table-body");
  const clientsEmptyState = document.getElementById("clients-empty-state");
  const clientsPagination = document.getElementById("clients-pagination");
  const paginationInfo = document.getElementById("pagination-info");
  const btnPrevPage = document.getElementById("btn-prev-page");
  const btnNextPage = document.getElementById("btn-next-page");

  // Form Elements
  const clientForm = document.getElementById("client-form");
  const formTitle = document.getElementById("form-title");
  const draftIndicator = document.getElementById("draft-indicator");
  const formClientId = document.getElementById("form-client-id");
  const inputClientName = document.getElementById("input-client-name");
  const inputClientEmail = document.getElementById("input-client-email");
  const btnCancelForm = document.getElementById("btn-cancel-form");
  const btnCancelForm2 = document.getElementById("btn-cancel-form-2");

  let clients = [];
  let myClientKeys = new Set();
  let pendingCandidates = [];
  let selectedCandidateKeys = new Set();
  let knownCandidateKeys = new Set();
  let selectedClientId = null;
  let lastSyncSummary = null;
  let activeClientsFilter = "all";
  let currentPage = 1;
  let pageSize = 50;
  let statusTimeoutId = null;

  // --- Shared SVG Icons ---
  const ICONS = {
    info: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
    success: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
    error: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
    refresh: `<svg class="btn-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
    edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
    users: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
  };

  // --- Two-State System-Aware Theme Switcher ---
  function applyStoredSchemeToMeta() {
    let saved = null;
    try {
      saved = localStorage.getItem("color-scheme");
    } catch (_) {}
    if (colorSchemeMeta) {
      colorSchemeMeta.content = (saved === "light" || saved === "dark") ? saved : "light dark";
    }
  }

  themeToggleBtn.addEventListener("click", () => {
    const systemScheme = darkMediaQuery.matches ? "dark" : "light";
    let stored = null;
    try {
      stored = localStorage.getItem("color-scheme");
    } catch (_) {}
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
    if (e.key === "color-scheme") {
      applyStoredSchemeToMeta();
    }
  });

  darkMediaQuery.addEventListener("change", () => {
    applyStoredSchemeToMeta();
  });

  // --- Accessible [interestfor] / popover="hint" Tooltip & Toggletip Wiring ---
  (function initHeaderTooltips() {
    const supportsInterestFor = "interestForElement" in HTMLButtonElement.prototype;
    const probe = document.createElement("div");
    probe.popover = "hint";
    const supportsHint = probe.popover === "hint";
    const ownedToggletips = new Map();

    // If hint is unsupported, convert toggletips cleanly to auto in beforetoggle so light dismiss works
    if (!supportsHint) {
      document.addEventListener("beforetoggle", (e) => {
        const target = e.target;
        const hasInvoker = target && target.id && document.querySelector(`[popovertarget="${CSS.escape(target.id)}"]`);
        if (e.newState === "open" && target.getAttribute("popover") === "hint" && hasInvoker) {
          target.popover = "auto";
        }
      }, true);
    }

    // Sync aria-expanded from capture-phase toggle events for toggletips (popovertarget)
    document.addEventListener("toggle", (e) => {
      const id = e.target && e.target.id;
      if (!id || !ownedToggletips.has(id)) return;
      const isOpen = e.newState === "open";
      ownedToggletips.get(id).forEach((trig) => {
        trig.setAttribute("aria-expanded", String(isOpen));
      });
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
            try {
              tip.showPopover({ source: trigger });
            } catch (_) {
              try { tip.showPopover(); } catch (_) {}
            }
          }, 160);
        };

        const hideTipSoon = () => {
          clearTimeout(showTimer);
          clearTimeout(hideTimer);
          hideTimer = setTimeout(() => {
            try {
              if (tip.matches(":popover-open")) tip.hidePopover();
            } catch (_) {}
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
  })();

  function setSyncButtonState(isSyncing) {
    btnSyncClients.disabled = isSyncing;
    btnSyncClients.innerHTML = `${ICONS.refresh}<span>${isSyncing ? "Syncing..." : "Update Clients"}</span>`;
  }

  function escapeHtml(str) {
    if (!str) return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function showStatus(message, type = "info", durationMs = 4500) {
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
  }

  function formatRelativeDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function triggerClientTask(client, taskType) {
    if (!client) return;
    const msg = taskType === "last_booked_date"
      ? `Switching PriceLabs account & opening Multi-Calendar for ${client.name}...`
      : `Opening Pacing Dashboard & Report Builder for ${client.name}...`;
    showStatus(msg, "info", 6000);
    chrome.runtime.sendMessage({
      action: "launch_task",
      client,
      taskType
    }, (response) => {
      if (chrome.runtime.lastError) {
        showStatus("Error: " + chrome.runtime.lastError.message, "error", 6000);
        return;
      }
      if (response && response.success) {
        showStatus(response.message, "success", 6000);
      } else {
        showStatus(response?.message || "Could not open task tabs", "error");
      }
    });
  }

  // --- Real-Time Form Draft Auto-Saving ---
  function saveDraftNow() {
    const isFormOpen = !clientForm.classList.contains("hidden");
    const activeTab = tabClientsBtn.classList.contains("active") ? "clients" : "tasks";

    const draft = {
      isFormOpen,
      activeTab,
      clientId: formClientId.value || "",
      name: inputClientName.value || "",
      accountType: document.querySelector('input[name="accountType"]:checked')?.value || "expert",
      email: inputClientEmail.value || ""
    };

    chrome.storage.local.set({ formDraft: draft }, () => {
      if (isFormOpen && (draft.name || draft.email)) {
        draftIndicator.textContent = "Draft Saved";
        draftIndicator.classList.remove("hidden");
      }
    });
  }

  function clearDraft() {
    chrome.storage.local.remove(["formDraft"], () => {
      draftIndicator.classList.add("hidden");
    });
  }

  [inputClientName, inputClientEmail].forEach((el) => el.addEventListener("input", saveDraftNow));
  document.querySelectorAll('input[name="accountType"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const isMaster = radio.value === "master" && radio.checked;
      if (isMaster && !inputClientEmail.value.trim()) {
        inputClientEmail.value = "admin@synchronest.com";
      }
      saveDraftNow();
    });
  });

  function focusDefaultSearchInput() {
    if (clientForm && !clientForm.classList.contains("hidden")) return;
    const targetInput = viewClients.classList.contains("active") ? clientsSearch : myClientsSearch;
    if (targetInput && typeof targetInput.focus === "function") {
      try {
        targetInput.focus({ preventScroll: true });
      } catch (_) {
        targetInput.focus();
      }
    }
  }

  // --- Tab Navigation ---
  function switchTab(target) {
    if (target === "clients") {
      tabClientsBtn.classList.add("active");
      tabTasksBtn.classList.remove("active");
      viewClients.classList.add("active");
      viewTasks.classList.remove("active");
    } else {
      tabTasksBtn.classList.add("active");
      tabClientsBtn.classList.remove("active");
      viewTasks.classList.add("active");
      viewClients.classList.remove("active");
    }
    saveDraftNow();
  }

  tabTasksBtn.addEventListener("click", () => {
    switchTab("tasks");
    focusDefaultSearchInput();
  });
  tabClientsBtn.addEventListener("click", () => {
    switchTab("clients");
    focusDefaultSearchInput();
  });

  // --- Storage & Rendering ---
  function saveClientsToStorage(callback) {
    chrome.storage.local.set({ clients }, () => {
      updateAllViews();
      if (callback) callback();
    });
  }

  function updateChangedBadgesUI() {
    const changed = clients.filter((c) => c.syncStatus === "new" || c.syncStatus === "updated");
    const newCount = clients.filter((c) => c.syncStatus === "new").length;
    const updCount = clients.filter((c) => c.syncStatus === "updated").length;
    const expertCount = clients.filter((c) => c.accountType === "expert").length;
    const masterCount = clients.filter((c) => c.accountType === "master").length;
    const myCount = clients.filter((c) => isMyClient(c)).length;

    pillAllCount.textContent = clients.length;
    pillMyCount.textContent = myCount;
    myClientsCount.textContent = myCount;
    pillChangedCount.textContent = changed.length;
    pillExpertCount.textContent = expertCount;
    pillMasterCount.textContent = masterCount;

    if (changed.length > 0) {
      if (newCount > 0) {
        badgeNewCount.textContent = `${newCount} NEW`;
        badgeNewCount.classList.remove("hidden");
      } else {
        badgeNewCount.classList.add("hidden");
      }

      if (updCount > 0) {
        badgeUpdCount.textContent = `${updCount} UPD`;
        badgeUpdCount.classList.remove("hidden");
      } else {
        badgeUpdCount.classList.add("hidden");
      }

      syncResultBadges.classList.remove("hidden");
    } else {
      badgeNewCount.classList.add("hidden");
      badgeUpdCount.classList.add("hidden");
      syncResultBadges.classList.add("hidden");
    }

    if ((activeClientsFilter === "new" && newCount === 0) || (activeClientsFilter === "updated" && updCount === 0)) {
      activeClientsFilter = "all";
    }
    syncFilterControlsUI();

    btnSyncInfo.classList.toggle("has-changes", changed.length > 0);
    if (lastSyncSummary || changed.length > 0) {
      const timeLabel = lastSyncSummary?.timestamp ? ` (${formatRelativeDate(lastSyncSummary.timestamp)})` : "";
      syncSummaryTitle.textContent = `Team Client Roster${timeLabel}`;

      const statsParts = [];
      if (lastSyncSummary) {
        statsParts.push(`Scanned ${lastSyncSummary.expertTotal} Experts + ${lastSyncSummary.masterTotal} Master tags`);
        if (lastSyncSummary.removedCount > 0) {
          statsParts.push(`${lastSyncSummary.removedCount} stale removed`);
        }
        if (lastSyncSummary.filteredOutCount > 0) {
          statsParts.push(`${lastSyncSummary.filteredOutCount} property/code tags skipped`);
        }
      }
      if (pendingCandidates.length > 0) {
        statsParts.push(`${pendingCandidates.length} Master names awaiting review`);
      } else if (changed.length > 0) {
        statsParts.push(`${newCount} newly added, ${updCount} updated`);
      } else if (lastSyncSummary) {
        statsParts.push("All clients up to date");
      }
      syncSummaryStats.textContent = statsParts.join(" — ");

      if (changed.length > 0) {
        syncSummaryDetails.classList.remove("hidden");
        const previewCount = Math.min(changed.length, 25);
        syncSummaryDetailsLabel.textContent = changed.length > 25
          ? `Preview recent changes (first ${previewCount} of ${changed.length})`
          : `Show recent changes (${changed.length})`;
        syncSummaryChips.innerHTML = "";
        changed.slice(0, 25).forEach((c) => {
          const chip = document.createElement("span");
          chip.className = `sync-chip ${c.syncStatus === "updated" ? "is-updated" : ""}`;
          const tagText = c.syncStatus === "new" ? "NEW" : "UPD";
          chip.innerHTML = `<span class="chip-tag">${tagText}</span><span>${escapeHtml(c.name)}</span>`;
          syncSummaryChips.appendChild(chip);
        });
        if (changed.length > 25) {
          const more = document.createElement("span");
          more.className = "sync-chip";
          more.textContent = `+${changed.length - 25} more`;
          syncSummaryChips.appendChild(more);
        }
      } else {
        syncSummaryDetails.classList.add("hidden");
        syncSummaryDetails.open = false;
      }

      btnClearSyncBadges.classList.toggle("hidden", changed.length === 0);
    } else {
      syncSummaryTitle.textContent = "Team Client Roster";
      syncSummaryStats.textContent = "No scan run yet — click Update Clients to sync from PriceLabs.";
      syncSummaryDetails.classList.add("hidden");
      syncSummaryDetails.open = false;
      btnClearSyncBadges.classList.add("hidden");
    }
  }

  // --- Option 2: Master Candidate Review & Existing Bloat Cleanup ---
  function syncCandidateSelectionState() {
    const activeKeys = new Set(pendingCandidates.map((c) => c.tag.trim().toLowerCase()));
    // Drop removed keys
    for (const k of Array.from(selectedCandidateKeys)) {
      if (!activeKeys.has(k)) selectedCandidateKeys.delete(k);
    }
    for (const k of Array.from(knownCandidateKeys)) {
      if (!activeKeys.has(k)) knownCandidateKeys.delete(k);
    }
    // Pre-check newly discovered "likely" client full names; keep "review" unchecked
    for (const item of pendingCandidates) {
      const k = item.tag.trim().toLowerCase();
      if (!knownCandidateKeys.has(k)) {
        knownCandidateKeys.add(k);
        if (item.confidence === "likely") {
          selectedCandidateKeys.add(k);
        }
      }
    }
  }

  function updateCandidateSelectedCounts() {
    const count = selectedCandidateKeys.size;
    reviewSelectedBadge.textContent = `${count} SELECTED`;
    btnCommitCandidates.textContent = `Save Checked Clients (${count}) & Ignore Rest`;
    btnCommitCandidates.disabled = count === 0;
  }

  function renderMasterCandidates() {
    syncCandidateSelectionState();
    if (pendingCandidates.length === 0) {
      masterReviewCard.classList.add("hidden");
      candidatesGrid.innerHTML = "";
      return;
    }

    masterReviewCard.classList.remove("hidden");
    masterReviewCount.textContent = pendingCandidates.length;

    const query = (candidateSearch.value || "").trim().toLowerCase();
    const visible = query
      ? pendingCandidates.filter((c) => c.tag.toLowerCase().includes(query))
      : pendingCandidates;

    const frag = document.createDocumentFragment();
    visible.forEach((item) => {
      const key = item.tag.trim().toLowerCase();
      const label = document.createElement("label");
      label.className = "cand-item";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "cand-checkbox";
      checkbox.checked = selectedCandidateKeys.has(key);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedCandidateKeys.add(key);
        else selectedCandidateKeys.delete(key);
        updateCandidateSelectedCounts();
      });

      const body = document.createElement("span");
      body.className = "cand-label-body";
      const badgeClass = item.confidence === "likely" ? "is-likely" : "is-review";
      const badgeLabel = item.confidence === "likely" ? "Likely" : "Check";
      body.innerHTML = `<span class="cand-name">${escapeHtml(item.tag)}</span><span class="cand-badge ${badgeClass}">${badgeLabel}</span>`;

      label.appendChild(checkbox);
      label.appendChild(body);
      frag.appendChild(label);
    });

    candidatesGrid.innerHTML = "";
    if (visible.length === 0) {
      const emptyNote = document.createElement("p");
      emptyNote.className = "help-text";
      emptyNote.textContent = "No candidate tags match that filter.";
      candidatesGrid.appendChild(emptyNote);
    } else {
      candidatesGrid.appendChild(frag);
    }
    updateCandidateSelectedCounts();
  }

  function refreshMasterCleanupBanner() {
    chrome.runtime.sendMessage({ action: "audit_master_tags" }, (audit) => {
      if (chrome.runtime.lastError || !audit) {
        masterCleanupBanner.classList.add("hidden");
        return;
      }
      if (audit.rejectCount > 0 || audit.reviewCount > 10) {
        masterCleanupBanner.classList.remove("hidden");
        masterCleanupText.textContent = `Detected ${audit.rejectCount} property/code tags (and ${audit.reviewCount} unverified tags) across ${audit.autoSyncedCount} synced Master rows from an earlier scan. Clean them in one click without touching Expert or manually added clients.`;
        btnStripRejectTags.textContent = `Remove ${audit.rejectCount} Property/Code Tags`;
        btnStripRejectTags.classList.toggle("hidden", audit.rejectCount === 0);
        btnRescreenAutoTags.textContent = `Re-Screen All ${audit.autoSyncedCount} Auto-Synced Master Tags`;
        btnRescreenAutoTags.classList.toggle("hidden", audit.autoSyncedCount === 0);
      } else {
        masterCleanupBanner.classList.add("hidden");
      }
    });
  }

  candidateSearch.addEventListener("input", renderMasterCandidates);

  btnCandLikely.addEventListener("click", () => {
    selectedCandidateKeys.clear();
    pendingCandidates.forEach((c) => {
      if (c.confidence === "likely") selectedCandidateKeys.add(c.tag.trim().toLowerCase());
    });
    renderMasterCandidates();
  });

  btnCandAll.addEventListener("click", () => {
    pendingCandidates.forEach((c) => selectedCandidateKeys.add(c.tag.trim().toLowerCase()));
    renderMasterCandidates();
  });

  btnCandNone.addEventListener("click", () => {
    selectedCandidateKeys.clear();
    renderMasterCandidates();
  });

  btnCommitCandidates.addEventListener("click", () => {
    const approvedTags = [];
    const rejectedTags = [];
    pendingCandidates.forEach((c) => {
      const k = c.tag.trim().toLowerCase();
      if (selectedCandidateKeys.has(k)) approvedTags.push(c.tag);
      else rejectedTags.push(c.tag);
    });
    btnCommitCandidates.disabled = true;
    btnIgnoreAllCandidates.disabled = true;
    chrome.runtime.sendMessage({ action: "approve_master_candidates", approvedTags, rejectedTags }, (res) => {
      btnCommitCandidates.disabled = false;
      btnIgnoreAllCandidates.disabled = false;
      if (chrome.runtime.lastError || !res?.success) {
        showStatus("Error saving Master clients: " + (chrome.runtime.lastError?.message || "Unknown error"), "error");
        return;
      }
      candidateSearch.value = "";
      if (res.addedCount > 0) currentPage = 1;
      showStatus(`Added ${res.addedCount} Master client(s); permanently ignored ${res.rejectedCount} non-client tag(s).`, "success", 7000);
      loadClientsAndDraft();
    });
  });

  btnIgnoreAllCandidates.addEventListener("click", () => {
    const rejectedTags = pendingCandidates.map((c) => c.tag);
    if (rejectedTags.length === 0) return;
    chrome.runtime.sendMessage({ action: "approve_master_candidates", approvedTags: [], rejectedTags }, (res) => {
      if (res?.success) {
        candidateSearch.value = "";
        showStatus(`Ignored ${res.rejectedCount} candidate tag(s).`, "info", 5000);
        loadClientsAndDraft();
      }
    });
  });

  btnStripRejectTags.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "cleanup_master_list", mode: "strip_rejects" }, (res) => {
      if (res?.success) {
        showStatus(`Removed ${res.removedCount} property/code tag(s). Your real clients remain safe.`, "success", 7000);
        loadClientsAndDraft();
      }
    });
  });

  btnRescreenAutoTags.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "cleanup_master_list", mode: "rescreen_auto" }, (res) => {
      if (res?.success) {
        knownCandidateKeys.clear();
        selectedCandidateKeys.clear();
        showStatus(`Moved ${res.movedToReviewCount} name candidate(s) to Review above and removed property/code tags.`, "info", 8000);
        loadClientsAndDraft();
      }
    });
  });

  function getClientKey(client) {
    if (!client) return "";
    if (client.accountType === "master") {
      return "master:" + (client.tag || client.name || "").trim().toLowerCase();
    }
    const email = (client.email || "").trim().toLowerCase();
    if (email) return "expert_email:" + email;
    return "expert_name:" + (client.name || "").trim().toLowerCase();
  }

  function isMyClient(client) {
    const k = getClientKey(client);
    return Boolean(k && myClientKeys.has(k));
  }

  function saveMyClientKeys(callback) {
    chrome.storage.local.set({ myClientKeys: Array.from(myClientKeys) }, () => {
      updateAllViews(selectedClientId);
      if (callback) callback();
    });
  }

  function toggleMyClient(client) {
    const k = getClientKey(client);
    if (!k) return;
    const adding = !myClientKeys.has(k);
    if (adding) {
      myClientKeys.add(k);
      showStatus(`Added "${client.name}" to My Clients.`, "success", 3200);
    } else {
      myClientKeys.delete(k);
      showStatus(`Removed "${client.name}" from My Clients.`, "info", 3200);
    }
    saveMyClientKeys();
  }

  function dedupeClientsList(list) {
    const seen = new Map();
    const result = [];
    let removedCount = 0;

    for (const c of list) {
      if (!c || !c.name) continue;
      const key = getClientKey(c);
      if (!key) {
        result.push(c);
        continue;
      }
      if (!seen.has(key)) {
        seen.set(key, result.length);
        result.push(c);
      } else {
        removedCount++;
        const idx = seen.get(key);
        const prev = result[idx];
        // Prefer keeping the canonical synced/older record; preserve helpful fields if missing
        result[idx] = {
          ...prev,
          name: prev.name || c.name,
          email: prev.email || c.email,
          tag: prev.tag || c.tag,
          screened: prev.screened || c.screened,
          syncStatus: prev.syncStatus === "new" && c.syncStatus !== "new" ? c.syncStatus : prev.syncStatus
        };
      }
    }
    return { deduped: result, removedCount };
  }

  function updateAllViews(preselectId = null) {
    updateChangedBadgesUI();
    renderMasterCandidates();
    refreshMasterCleanupBanner();
    renderMyClientsSection();
    renderClientDropdown(preselectId);
    renderClientsList();
  }

  function loadClientsAndDraft(preselectId = null) {
    chrome.storage.local.get(["clients", "myClientKeys", "formDraft", "lastSyncSummary", "syncProgress", "pendingMasterCandidates"], (result) => {
      const rawClients = Array.isArray(result.clients) ? result.clients : [];
      const { deduped, removedCount } = dedupeClientsList(rawClients);
      clients = deduped;
      if (removedCount > 0) {
        chrome.storage.local.set({ clients: deduped });
      }
      myClientKeys = new Set(Array.isArray(result.myClientKeys) ? result.myClientKeys : []);
      pendingCandidates = Array.isArray(result.pendingMasterCandidates) ? result.pendingMasterCandidates : [];
      lastSyncSummary = result.lastSyncSummary || null;

      if (result.syncProgress?.active) {
        setSyncButtonState(true);
        showStatus(result.syncProgress.message || "Syncing clients from PriceLabs...", "info", 0);
      } else if (result.syncProgress?.finishedAt && (Date.now() - result.syncProgress.finishedAt) < 30000) {
        if (result.syncProgress.error) {
          showStatus(result.syncProgress.error, "error", 9000);
        } else if (result.syncProgress.doneMessage) {
          showStatus(result.syncProgress.doneMessage, "success", 7000);
        }
      }

      updateAllViews(preselectId);

      if (urlParams.get("tab") === "clients") {
        switchTab("clients");
      } else if (result.formDraft) {
        const draft = result.formDraft;
        if (draft.activeTab === "clients") {
          switchTab("clients");
        }
        if (draft.isFormOpen) {
          clientForm.classList.remove("hidden");
          formTitle.textContent = draft.clientId ? "Edit Client" : "Add New Client";
          formClientId.value = draft.clientId || "";
          inputClientName.value = draft.name || "";
          inputClientEmail.value = draft.email || "";

          const typeRadio = document.querySelector(`input[name="accountType"][value="${draft.accountType}"]`);
          if (typeRadio) typeRadio.checked = true;

          if (draft.name || draft.email) {
            draftIndicator.textContent = "Draft Restored";
            draftIndicator.classList.remove("hidden");
          }
        }
      }

      requestAnimationFrame(() => focusDefaultSearchInput());
    });
  }

  // --- Quick Tasks: My Clients Group, Search Matches & Branded Selector ---
  btnBrowseAllClients.addEventListener("click", () => {
    switchTab("clients");
    clientsSearch.focus();
  });

  btnToggleSelectedMyClient.addEventListener("click", () => {
    const client = clients.find((c) => c.id === selectedClientId);
    if (client) toggleMyClient(client);
  });

  function getSortedClientsForDisplay(list) {
    const rank = (c) => (c.syncStatus === "new" ? 0 : c.syncStatus === "updated" ? 1 : 2);
    return [...list].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return (a.name || "").localeCompare(b.name || "");
    });
  }

  function selectClientById(id) {
    onClientSelected(id);
  }

  function clientMatchesQuery(client, query) {
    if (!query) return true;
    const hay = `${client.name || ""} ${client.email || ""} ${client.tag || ""} ${client.accountType || ""}`.toLowerCase();
    return hay.includes(query);
  }

  function getUnifiedMySearchState() {
    const rawQuery = (myClientsSearch?.value || "").trim();
    const query = rawQuery.toLowerCase();
    const myList = clients
      .filter((c) => isMyClient(c))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

    if (!query) {
      return { myList, pinnedMatches: myList, otherMatches: [], rawQuery: "", query: "" };
    }

    const pinnedMatches = myList.filter((c) => clientMatchesQuery(c, query));
    const otherMatches = clients
      .filter((c) => !isMyClient(c) && clientMatchesQuery(c, query))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return { myList, pinnedMatches, otherMatches, rawQuery, query };
  }

  function createMyClientTile(client, pinned) {
    const tile = document.createElement("div");
    tile.className = `my-client-tile${client.id === selectedClientId ? " is-selected" : ""}`;
    tile.dataset.clientId = client.id;

    const isExpert = client.accountType === "expert";
    const badgeClass = isExpert ? "badge-expert" : "badge-master";
    const badgeText = isExpert ? "Expert" : "Master";
    const subtitle = isExpert
      ? escapeHtml(client.email || "No email set")
      : `Tag: ${escapeHtml(client.tag || client.name)}`;
    const pinActionHtml = pinned
      ? `<button type="button" class="btn-unpin-tile" aria-label="Remove ${escapeHtml(client.name)} from My Clients" title="Remove from My Clients">&times;</button>`
      : `<button type="button" class="btn-pin-client" aria-pressed="false" title="Save ${escapeHtml(client.name)} to My Clients">+ My Client</button>`;

    tile.innerHTML = `
      <button type="button" class="my-tile-select-btn" aria-label="Select ${escapeHtml(client.name)}">
        <div class="my-tile-top">
          <span class="my-tile-name">${escapeHtml(client.name)}</span>
          <span class="badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="my-tile-meta">${subtitle}</div>
      </button>
      <div class="my-tile-actions">
        <div class="my-tile-launchers">
          <button type="button" class="btn-row-task btn-my-lbd" title="Open Multi-Calendar (LBD) for ${escapeHtml(client.name)}">
            <svg class="btn-task-icon" width="13" height="13" aria-hidden="true"><use href="#icon-lbd"/></svg>
            <span>LBD</span>
          </button>
          <button type="button" class="btn-row-task btn-my-pacing" title="Open Pacing Report for ${escapeHtml(client.name)}">
            <svg class="btn-task-icon" width="13" height="13" aria-hidden="true"><use href="#icon-pacing"/></svg>
            <span>Pacing</span>
          </button>
        </div>
        ${pinActionHtml}
      </div>
    `;

    tile.querySelector(".my-tile-select-btn").addEventListener("click", () => selectClientById(client.id));
    tile.querySelector(".btn-my-lbd").addEventListener("click", () => triggerClientTask(client, "last_booked_date"));
    tile.querySelector(".btn-my-pacing").addEventListener("click", () => triggerClientTask(client, "pacing"));
    const pinBtn = tile.querySelector(pinned ? ".btn-unpin-tile" : ".btn-pin-client");
    pinBtn.addEventListener("click", () => toggleMyClient(client));
    return tile;
  }

  function appendMyClientsGroup(frag, headingText, list, pinned) {
    const hdr = document.createElement("div");
    hdr.className = "my-clients-subhead";
    hdr.textContent = headingText;
    frag.appendChild(hdr);
    list.forEach((client) => frag.appendChild(createMyClientTile(client, pinned)));
  }

  function renderMyClientsSection() {
    const { myList, pinnedMatches, otherMatches, rawQuery, query } = getUnifiedMySearchState();

    myClientsList.innerHTML = "";
    myClientsCount.textContent = String(myList.length);

    if (!query) {
      myClientsNoMatch?.classList.add("hidden");
      if (myList.length === 0) {
        myClientsList.classList.add("hidden");
        myClientsEmpty.classList.remove("hidden");
        return;
      }
      myClientsEmpty.classList.add("hidden");
      myClientsList.classList.remove("hidden");

      const frag = document.createDocumentFragment();
      myList.forEach((client) => frag.appendChild(createMyClientTile(client, true)));
      myClientsList.appendChild(frag);
      return;
    }

    myClientsEmpty.classList.add("hidden");
    const totalMatches = pinnedMatches.length + otherMatches.length;
    if (totalMatches === 0) {
      myClientsList.classList.add("hidden");
      if (myClientsNoMatch) {
        myClientsNoMatch.textContent = `No clients match "${rawQuery}".`;
        myClientsNoMatch.classList.remove("hidden");
      }
      return;
    }

    myClientsNoMatch?.classList.add("hidden");
    myClientsList.classList.remove("hidden");

    const frag = document.createDocumentFragment();
    if (pinnedMatches.length > 0) {
      appendMyClientsGroup(frag, `My Clients (${pinnedMatches.length})`, pinnedMatches, true);
    }
    if (otherMatches.length > 0) {
      const shownOther = otherMatches.slice(0, 25);
      appendMyClientsGroup(frag, `All Other Clients (${otherMatches.length})`, shownOther, false);
      if (otherMatches.length > 25) {
        const more = document.createElement("p");
        more.className = "help-text";
        more.textContent = `Showing top 25 of ${otherMatches.length} other matches — narrow your search for more.`;
        frag.appendChild(more);
      }
    }

    myClientsList.appendChild(frag);
  }

  function updateClientPickerDisplay(client) {
    if (client) {
      const isExpert = client.accountType === "expert";
      clientPickerLabel.innerHTML = `
        <span class="client-picker-label-name">${escapeHtml(client.name)}</span>
        <span class="badge ${isExpert ? "badge-expert" : "badge-master"}">${isExpert ? "E" : "M"}</span>
      `;
    } else {
      clientPickerLabel.textContent = pickerDefaultLabel;
    }

    const opts = clientPickerPopover.querySelectorAll(".picker-option");
    opts.forEach((btn) => {
      const match = (btn.dataset.clientId || "") === (selectedClientId || "");
      btn.setAttribute("aria-selected", match ? "true" : "false");
    });
  }

  function renderClientDropdown(preselectId = null) {
    const filtered = [...clients].sort((a, b) => (a.name || "").localeCompare(b.name || ""));

    const nameCounts = {};
    filtered.forEach((c) => {
      const k = (c.name || "").trim().toLowerCase();
      nameCounts[k] = (nameCounts[k] || 0) + 1;
    });

    let optCounter = 0;
    const buildOptionBtn = (client, isDefault = false) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `picker-opt-${optCounter++}`;
      btn.className = "picker-option";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", "false");

      if (isDefault) {
        btn.dataset.clientId = "";
        btn.dataset.searchText = "";
        btn.innerHTML = `
          <span class="picker-opt-main">
            <svg class="picker-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
            <span class="picker-opt-name">${escapeHtml(pickerDefaultLabel)}</span>
          </span>
        `;
        return btn;
      }

      btn.dataset.clientId = client.id;
      btn.dataset.searchText = (client.name || "").toLowerCase();
      const isExpert = client.accountType === "expert";
      const isDup = nameCounts[(client.name || "").trim().toLowerCase()] > 1;
      const disambig = isDup && client.email ? `<span class="picker-opt-email">· ${escapeHtml(client.email)}</span>` : "";
      const syncDot = client.syncStatus === "new"
        ? `<span class="badge badge-new">NEW</span>`
        : client.syncStatus === "updated"
          ? `<span class="badge badge-updated">UPD</span>`
          : "";

      btn.innerHTML = `
        <span class="picker-opt-main">
          <svg class="picker-opt-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
          <span class="picker-opt-name">${escapeHtml(client.name)}</span>
          ${disambig}
        </span>
        <span class="picker-opt-badges">
          ${syncDot}
          <span class="badge ${isExpert ? "badge-expert" : "badge-master"}">${isExpert ? "Expert" : "Master"}</span>
        </span>
      `;
      return btn;
    };

    const appendGroup = (container, labelText, list) => {
      const hdr = document.createElement("div");
      hdr.className = "picker-group-label";
      hdr.setAttribute("role", "presentation");
      hdr.textContent = labelText;
      container.appendChild(hdr);
      list.forEach((c) => container.appendChild(buildOptionBtn(c)));
    };

    const frag = document.createDocumentFragment();
    frag.appendChild(buildOptionBtn(null, true));

    const myGroupItems = filtered.filter((c) => isMyClient(c));
    const otherItems = filtered.filter((c) => !isMyClient(c));

    if (myGroupItems.length > 0) {
      appendGroup(frag, `My Clients (${myGroupItems.length})`, myGroupItems);
      if (otherItems.length > 0) {
        appendGroup(frag, `All Other Clients (${otherItems.length})`, otherItems);
      }
    } else {
      filtered.forEach((c) => frag.appendChild(buildOptionBtn(c)));
    }

    clientPickerPopover.innerHTML = "";
    clientPickerPopover.appendChild(frag);

    const selectedStillExists = Boolean(selectedClientId && clients.some((c) => c.id === selectedClientId));
    if (preselectId !== null) {
      const validPreselect = preselectId && filtered.some((c) => c.id === preselectId) ? preselectId : "";
      onClientSelected(validPreselect);
    } else if (selectedStillExists) {
      onClientSelected(selectedClientId);
    } else {
      onClientSelected("");
    }
  }

  myClientsSearch.addEventListener("input", () => {
    renderMyClientsSection();
    myClientsList.scrollTop = 0;
  });

  myClientsSearch.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && myClientsSearch.value) {
      e.preventDefault();
      e.stopPropagation();
      myClientsSearch.value = "";
      renderMyClientsSection();
      myClientsList.scrollTop = 0;
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const { pinnedMatches, otherMatches } = getUnifiedMySearchState();
      const allMatches = [...pinnedMatches, ...otherMatches];
      if (allMatches.length === 1) {
        selectClientById(allMatches[0].id);
      }
    }
  });

  function onClientSelected(id) {
    selectedClientId = id || null;
    const client = clients.find((c) => c.id === id);

    updateClientPickerDisplay(client);

    // Sync selected highlight on My Clients cards
    Array.from(myClientsList.querySelectorAll(".my-client-tile")).forEach((tile) => {
      tile.classList.toggle("is-selected", tile.dataset.clientId === selectedClientId);
    });

    if (client) {
      selectedClientCard.classList.remove("hidden");
      infoClientName.textContent = client.name;

      const pinned = isMyClient(client);
      btnToggleSelectedMyClient.setAttribute("aria-pressed", pinned ? "true" : "false");
      btnToggleSelectedMyClient.innerHTML = pinned ? "My Client &#10003;" : "+ My Client";
      btnToggleSelectedMyClient.title = pinned ? "Remove from My Clients" : "Save to My Clients for quick access";

      const isExpert = client.accountType === "expert";
      infoClientType.className = `badge ${isExpert ? "badge-expert" : "badge-master"}`;
      infoClientType.textContent = isExpert ? "Expert Linked" : "Master Account";

      if (client.syncStatus === "new") {
        infoClientSyncBadge.className = "badge badge-new";
        infoClientSyncBadge.textContent = "NEW";
        infoClientSyncBadge.classList.remove("hidden");
      } else if (client.syncStatus === "updated") {
        infoClientSyncBadge.className = "badge badge-updated";
        infoClientSyncBadge.textContent = "UPDATED";
        infoClientSyncBadge.classList.remove("hidden");
      } else {
        infoClientSyncBadge.classList.add("hidden");
      }

      infoClientEmail.textContent = isExpert ? (client.email || "(not set)") : "admin@synchronest.com (Master)";
      infoClientTag.textContent = isExpert ? "Synchronest" : (client.tag || client.name);

      btnTaskLbd.disabled = false;
      btnTaskPacing.disabled = false;
    } else {
      selectedClientCard.classList.add("hidden");
      btnTaskLbd.disabled = true;
      btnTaskPacing.disabled = true;
    }
  }

  // Branded Popover Listbox interactions + keyboard navigation
  function positionPickerFallback() {
    if (typeof CSS !== "undefined" && CSS.supports("position-area: block-end")) return;
    const anchorEl = clientPickerBtn.closest(".quick-client-toolbar") || clientPickerBtn;
    const rect = anchorEl.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 10);
    const spaceAbove = Math.max(0, rect.top - 10);
    clientPickerPopover.style.left = `${rect.left}px`;
    clientPickerPopover.style.right = "auto";
    clientPickerPopover.style.width = `${rect.width}px`;
    if (spaceBelow >= 190 || spaceBelow >= spaceAbove) {
      clientPickerPopover.style.top = `${rect.bottom + 5}px`;
      clientPickerPopover.style.bottom = "auto";
      clientPickerPopover.style.maxHeight = `${Math.min(260, Math.max(120, spaceBelow))}px`;
    } else {
      clientPickerPopover.style.top = "auto";
      clientPickerPopover.style.bottom = `${window.innerHeight - rect.top + 5}px`;
      clientPickerPopover.style.maxHeight = `${Math.min(260, Math.max(120, spaceAbove))}px`;
    }
  }

  function setPickerActiveOption(targetBtn) {
    const opts = Array.from(clientPickerPopover.querySelectorAll(".picker-option"));
    opts.forEach((o) => o.classList.remove("is-active"));
    if (targetBtn) {
      targetBtn.classList.add("is-active");
      clientPickerBtn.setAttribute("aria-activedescendant", targetBtn.id);
      targetBtn.scrollIntoView({ block: "nearest" });
    } else {
      clientPickerBtn.removeAttribute("aria-activedescendant");
    }
  }

  clientPickerPopover.addEventListener("click", (e) => {
    const optBtn = e.target.closest(".picker-option");
    if (!optBtn) return;
    selectClientById(optBtn.dataset.clientId || "");
    clientPickerPopover.hidePopover?.();
    clientPickerBtn.focus();
  });

  clientPickerPopover.addEventListener("toggle", (e) => {
    const isOpen = e.newState === "open";
    clientPickerBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (isOpen) {
      positionPickerFallback();
      const selectedOpt = clientPickerPopover.querySelector('.picker-option[aria-selected="true"]') ||
                          clientPickerPopover.querySelector(".picker-option");
      setPickerActiveOption(selectedOpt);
    } else {
      setPickerActiveOption(null);
    }
  });

  clientPickerBtn.addEventListener("keydown", (e) => {
    const isOpen = clientPickerPopover.matches?.(":popover-open");
    const opts = Array.from(clientPickerPopover.querySelectorAll(".picker-option"));
    if (opts.length === 0) return;

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        clientPickerPopover.showPopover?.();
        return;
      }
      const curIdx = opts.findIndex((o) => o.classList.contains("is-active"));
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const nextIdx = curIdx === -1 ? (delta > 0 ? 0 : opts.length - 1) : (curIdx + delta + opts.length) % opts.length;
      setPickerActiveOption(opts[nextIdx]);
    } else if (e.key === "Home" && isOpen) {
      e.preventDefault();
      setPickerActiveOption(opts[0]);
    } else if (e.key === "End" && isOpen) {
      e.preventDefault();
      setPickerActiveOption(opts[opts.length - 1]);
    } else if ((e.key === "Enter" || e.key === " ") && isOpen) {
      const activeOpt = clientPickerPopover.querySelector(".picker-option.is-active");
      if (activeOpt) {
        e.preventDefault();
        selectClientById(activeOpt.dataset.clientId || "");
        clientPickerPopover.hidePopover?.();
      }
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ch = e.key.toLowerCase();
      if (!isOpen) clientPickerPopover.showPopover?.();
      const allOpts = Array.from(clientPickerPopover.querySelectorAll(".picker-option"));
      const curIdx = allOpts.findIndex((o) => o.classList.contains("is-active"));
      const ordered = curIdx >= 0 ? [...allOpts.slice(curIdx + 1), ...allOpts.slice(0, curIdx + 1)] : allOpts;
      const match = ordered.find((o) => (o.dataset.searchText || "").startsWith(ch));
      if (match) setPickerActiveOption(match);
    }
  });

  // --- Clients Directory Table, Search, Filter & Pagination ---
  function syncFilterControlsUI() {
    filterPills.forEach((p) => {
      p.classList.toggle("active", p.dataset.filter === activeClientsFilter);
    });
    badgeNewCount.setAttribute("aria-pressed", activeClientsFilter === "new" ? "true" : "false");
    badgeUpdCount.setAttribute("aria-pressed", activeClientsFilter === "updated" ? "true" : "false");
  }

  function setClientsFilter(filterName) {
    activeClientsFilter = filterName;
    syncFilterControlsUI();
    currentPage = 1;
    renderClientsList();
  }

  filterPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      setClientsFilter(pill.dataset.filter);
    });
  });

  badgeNewCount.addEventListener("click", () => {
    setClientsFilter(activeClientsFilter === "new" ? "all" : "new");
  });

  badgeUpdCount.addEventListener("click", () => {
    setClientsFilter(activeClientsFilter === "updated" ? "all" : "updated");
  });

  clientsSearch.addEventListener("input", () => {
    currentPage = 1;
    renderClientsList();
  });

  selectPageSize.addEventListener("change", () => {
    const val = selectPageSize.value;
    pageSize = val === "all" ? Infinity : parseInt(val, 10) || 50;
    currentPage = 1;
    renderClientsList();
  });

  btnPrevPage.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      renderClientsList();
      clientsListContainer.scrollTop = 0;
    }
  });

  btnNextPage.addEventListener("click", () => {
    currentPage++;
    renderClientsList();
    clientsListContainer.scrollTop = 0;
  });

  function renderClientsList() {
    clientsTableBody.innerHTML = "";

    const query = (clientsSearch.value || "").trim().toLowerCase();
    const sorted = getSortedClientsForDisplay(clients);
    const filtered = sorted.filter((c) => {
      if (activeClientsFilter === "my" && !isMyClient(c)) return false;
      if (activeClientsFilter === "changed" && c.syncStatus !== "new" && c.syncStatus !== "updated") return false;
      if (activeClientsFilter === "new" && c.syncStatus !== "new") return false;
      if (activeClientsFilter === "updated" && c.syncStatus !== "updated") return false;
      if (activeClientsFilter === "expert" && c.accountType !== "expert") return false;
      if (activeClientsFilter === "master" && c.accountType !== "master") return false;
      if (query) {
        const hay = `${c.name || ""} ${c.email || ""} ${c.tag || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      clientsTable.classList.add("hidden");
      clientsEmptyState.classList.remove("hidden");
      clientsPagination.classList.add("hidden");
      const msg = clients.length === 0
        ? `No clients saved yet.<br>Click <strong>"Update Clients"</strong> above to pull all clients from PriceLabs.`
        : activeClientsFilter === "my"
          ? `No clients saved in <strong>My Clients</strong> yet.<br>Switch to <strong>All</strong> and click <strong>"+ My Client"</strong> on any client you manage regularly.`
          : `No matching clients in this filter.`;
      clientsEmptyState.innerHTML = `${ICONS.users}<p>${msg}</p>`;
      return;
    }

    clientsTable.classList.remove("hidden");
    clientsEmptyState.classList.add("hidden");

    const effectiveSize = pageSize === Infinity ? filtered.length : pageSize;
    const totalPages = Math.max(1, Math.ceil(filtered.length / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * effectiveSize;
    const endIdx = Math.min(filtered.length, startIdx + effectiveSize);
    const pageRows = filtered.slice(startIdx, endIdx);

    const frag = document.createDocumentFragment();

    pageRows.forEach((client) => {
      const tr = document.createElement("tr");
      const isExpert = client.accountType === "expert";
      tr.classList.add(isExpert ? "is-expert-row" : "is-master-row");
      if (client.syncStatus === "new") tr.classList.add("is-new");
      else if (client.syncStatus === "updated") tr.classList.add("is-updated");

      const badgeClass = isExpert ? "badge-expert" : "badge-master";
      const badgeText = isExpert ? "Expert" : "Master";
      const syncBadgeHtml = client.syncStatus === "new"
        ? `<span class="badge badge-new">NEW</span>`
        : client.syncStatus === "updated"
          ? `<span class="badge badge-updated">UPDATED</span>`
          : "";
      const pinned = isMyClient(client);

      const accountText = escapeHtml(isExpert ? (client.email || "No email set") : "admin@synchronest.com");
      const filterTagText = escapeHtml(isExpert ? "Synchronest" : (client.tag || client.name));

      tr.innerHTML = `
        <th scope="row" class="cell-name">
          <div class="cell-name-inner">
            <span class="client-name-text">${escapeHtml(client.name)}</span>
            ${syncBadgeHtml}
          </div>
        </th>
        <td class="cell-type"><span class="badge ${badgeClass}">${badgeText}</span></td>
        <td class="cell-account">${accountText}</td>
        <td class="cell-tag"><span class="tag-chip">${filterTagText}</span></td>
        <td class="cell-actions">
          <div class="row-actions">
            <button type="button" class="btn-pin-client btn-row-pin" aria-pressed="${pinned ? "true" : "false"}" title="${pinned ? "Remove from My Clients" : "Save to My Clients"}">${pinned ? "My Client &#10003;" : "+ My Client"}</button>
            <button type="button" class="btn-icon-action btn-edit" aria-label="Edit ${escapeHtml(client.name)}" title="Edit Client">${ICONS.edit}</button>
            <button type="button" class="btn-icon-action btn-delete" aria-label="Delete ${escapeHtml(client.name)}" title="Delete Client">${ICONS.trash}</button>
          </div>
        </td>
      `;

      tr.querySelector(".btn-row-pin").addEventListener("click", () => toggleMyClient(client));
      tr.querySelector(".btn-edit").addEventListener("click", () => openEditClientForm(client.id));
      tr.querySelector(".btn-delete").addEventListener("click", () => {
        if (confirm(`Are you sure you want to delete client "${client.name}"?`)) {
          deleteClient(client.id);
        }
      });

      frag.appendChild(tr);
    });

    clientsTableBody.appendChild(frag);

    if (filtered.length > effectiveSize || totalPages > 1) {
      clientsPagination.classList.remove("hidden");
      paginationInfo.textContent = `Showing ${startIdx + 1}–${endIdx} of ${filtered.length} clients (Page ${currentPage} of ${totalPages})`;
      btnPrevPage.disabled = currentPage <= 1;
      btnNextPage.disabled = currentPage >= totalPages;
    } else {
      clientsPagination.classList.remove("hidden");
      paginationInfo.textContent = `Showing all ${filtered.length} matching clients`;
      btnPrevPage.disabled = true;
      btnNextPage.disabled = true;
    }
  }

  // --- Sync Clients ("Update Clients") ---
  btnSyncClients.addEventListener("click", () => {
    setSyncButtonState(true);
    showStatus("Opening Synchronest Sync & PriceLabs...", "info", 0);

    chrome.runtime.sendMessage({ action: "sync_clients" }, (response) => {
      setSyncButtonState(false);

      if (chrome.runtime.lastError) {
        showStatus("Sync error: " + chrome.runtime.lastError.message, "error", 8000);
        return;
      }

      if (response && response.success) {
        const s = response.summary;
        const candNote = s.masterCandidatesCount > 0
          ? ` ${s.masterCandidatesCount} Master name(s) awaiting review.`
          : "";
        const syncParts = [];
        if (s.addedCount > 0) syncParts.push(`+${s.addedCount} added`);
        if (s.updatedCount > 0) syncParts.push(`${s.updatedCount} updated`);
        if (s.removedCount > 0) syncParts.push(`${s.removedCount} stale removed`);
        const msg = syncParts.length > 0
          ? `Sync complete: ${syncParts.join(", ")}.${candNote}`
          : `Sync complete (${s.totalClients} saved clients).${candNote}`;
        if (s.addedCount > 0 || s.updatedCount > 0) currentPage = 1;
        showStatus(msg, "success", 7500);
        loadClientsAndDraft();
      } else {
        showStatus(response?.message || "Sync failed. Ensure you are logged into PriceLabs.", "error", 9000);
      }
    });
  });

  btnClearSyncBadges.addEventListener("click", () => {
    clients = clients.map((c) => {
      if (!c.syncStatus) return c;
      const copy = { ...c };
      delete copy.syncStatus;
      return copy;
    });
    if (activeClientsFilter === "changed" || activeClientsFilter === "new" || activeClientsFilter === "updated") {
      activeClientsFilter = "all";
    }
    saveClientsToStorage(() => {
      showStatus("Cleared New/Updated highlights.", "info", 2500);
    });
  });

  // --- Export Clients as default_clients.json ---
  btnExportClients.addEventListener("click", () => {
    if (clients.length === 0) {
      showStatus("No clients to export yet. Run 'Update Clients' first.", "error");
      return;
    }

    const cleanRoster = clients.map((c) => ({
      id: c.id,
      name: c.name,
      accountType: c.accountType,
      email: c.accountType === "master" ? "admin@synchronest.com" : (c.email || ""),
      tag: c.accountType === "master" ? (c.tag || c.name) : "Synchronest",
      createdAt: c.createdAt || new Date().toISOString()
    }));

    const blob = new Blob([JSON.stringify(cleanRoster, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "default_clients.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showStatus(`Exported ${cleanRoster.length} clients to default_clients.json! Drop it into the extension folder to pre-load for your team.`, "success", 7000);
  });

  // Live listener if syncProgress, clients, or candidates change while popup/tab is open
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.syncProgress) {
      const p = changes.syncProgress.newValue;
      if (p?.active && p.message) {
        setSyncButtonState(true);
        showStatus(p.message, "info", 0);
      } else if (p && !p.active) {
        setSyncButtonState(false);
        if (p.error) {
          showStatus(p.error, "error", 9000);
        } else if (p.doneMessage) {
          showStatus(p.doneMessage, "success", 7000);
        }
      }
    }
    if (changes.clients || changes.lastSyncSummary || changes.pendingMasterCandidates || changes.myClientKeys) {
      chrome.storage.local.get(["clients", "lastSyncSummary", "pendingMasterCandidates", "myClientKeys"], (res) => {
        clients = Array.isArray(res.clients) ? res.clients : [];
        myClientKeys = new Set(Array.isArray(res.myClientKeys) ? res.myClientKeys : []);
        pendingCandidates = Array.isArray(res.pendingMasterCandidates) ? res.pendingMasterCandidates : [];
        lastSyncSummary = res.lastSyncSummary || null;
        updateAllViews();
      });
    }
  });

  // --- Form Controls (Add / Edit) ---
  function openAddClientForm() {
    formTitle.textContent = "Add New Client";
    formClientId.value = "";
    clientForm.reset();
    const expertRadio = document.querySelector('input[name="accountType"][value="expert"]');
    if (expertRadio) expertRadio.checked = true;
    draftIndicator.classList.add("hidden");
    clientForm.classList.remove("hidden");
    saveDraftNow();
    clientForm.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    (expertRadio || inputClientName).focus();
  }

  btnShowAddForm.addEventListener("click", openAddClientForm);
  btnQuickAddClient.addEventListener("click", openAddClientForm);

  const closeForm = () => {
    clientForm.classList.add("hidden");
    clientForm.reset();
    formClientId.value = "";
    clearDraft();
  };

  btnCancelForm.addEventListener("click", closeForm);
  btnCancelForm2.addEventListener("click", closeForm);

  function openEditClientForm(id) {
    const client = clients.find((c) => c.id === id);
    if (!client) return;

    formTitle.textContent = "Edit Client";
    formClientId.value = client.id;
    inputClientName.value = client.name;
    inputClientEmail.value = client.email || "";

    const typeRadio = document.querySelector(`input[name="accountType"][value="${client.accountType}"]`);
    if (typeRadio) typeRadio.checked = true;

    draftIndicator.classList.add("hidden");
    clientForm.classList.remove("hidden");
    saveDraftNow();
    inputClientName.focus();
  }

  clientForm.addEventListener("submit", (e) => {
    e.preventDefault();

    const name = inputClientName.value.trim();
    if (!name) {
      showStatus("Client name is required", "error");
      return;
    }

    const accountType = document.querySelector('input[name="accountType"]:checked').value;
    const rawEmail = inputClientEmail.value.trim();
    const email = accountType === "master" ? "admin@synchronest.com" : rawEmail;
    const tag = accountType === "master" ? name : "Synchronest";
    const existingId = formClientId.value;
    let targetExistingDupId = null;
    const now = new Date().toISOString();

    if (existingId) {
      const index = clients.findIndex((c) => c.id === existingId);
      if (index !== -1) {
        const oldKey = getClientKey(clients[index]);
        clients[index] = {
          ...clients[index],
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master" ? true : clients[index].screened,
          syncStatus: clients[index].syncStatus === "new" ? "new" : "updated",
          updatedAt: now
        };
        const newKey = getClientKey(clients[index]);
        if (oldKey && newKey && oldKey !== newKey && myClientKeys.has(oldKey)) {
          myClientKeys.delete(oldKey);
          myClientKeys.add(newKey);
          chrome.storage.local.set({ myClientKeys: Array.from(myClientKeys) });
        }
        showStatus(`Updated client: ${name}`, "success");
      }
    } else {
      const candidate = { name, accountType, email, tag };
      const candKey = getClientKey(candidate);
      const dupIdx = candKey ? clients.findIndex((c) => getClientKey(c) === candKey) : -1;
      if (dupIdx !== -1) {
        clients[dupIdx] = {
          ...clients[dupIdx],
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master" ? true : clients[dupIdx].screened,
          updatedAt: now
        };
        targetExistingDupId = clients[dupIdx].id;
        showStatus(`Client "${name}" already exists — updated existing entry.`, "info", 4500);
      } else {
        const newClient = {
          id: "client_" + Date.now(),
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master",
          syncStatus: "new",
          createdAt: now
        };
        clients.push(newClient);
        showStatus(`Added client: ${name}`, "success");
      }
      if (candKey) {
        chrome.storage.local.get(["removedClientKeys"], (res) => {
          const list = Array.isArray(res.removedClientKeys) ? res.removedClientKeys.filter((k) => k !== candKey) : [];
          chrome.storage.local.set({ removedClientKeys: list });
        });
      }
    }

    saveClientsToStorage(() => {
      clearDraft();
      clientForm.classList.add("hidden");
      clientForm.reset();
      formClientId.value = "";
      const targetId = existingId || targetExistingDupId || clients[clients.length - 1].id;
      loadClientsAndDraft(targetId);
    });
  });

  function deleteClient(id) {
    const target = clients.find((c) => c.id === id);
    const oldKey = target ? getClientKey(target) : "";
    clients = clients.filter((c) => c.id !== id);
    if (oldKey && myClientKeys.has(oldKey)) {
      myClientKeys.delete(oldKey);
      chrome.storage.local.set({ myClientKeys: Array.from(myClientKeys) });
    }
    if (oldKey) {
      chrome.storage.local.get(["removedClientKeys"], (res) => {
        const set = new Set(Array.isArray(res.removedClientKeys) ? res.removedClientKeys : []);
        set.add(oldKey);
        chrome.storage.local.set({ removedClientKeys: Array.from(set) });
      });
    }

    saveClientsToStorage(() => {
      showStatus(`Deleted client: ${target?.name || ""}`, "info");
      if (selectedClientId === id) {
        selectedClientId = null;
      }
      loadClientsAndDraft();
    });
  }

  // --- Bookmark Launcher (Preserved Feature) ---
  btnLaunchBookmarks.addEventListener("click", () => {
    showStatus("Launching Synchronest bookmark groups...", "info");
    btnLaunchBookmarks.disabled = true;

    chrome.runtime.sendMessage({ action: "launch_bookmarks" }, (response) => {
      btnLaunchBookmarks.disabled = false;
      if (chrome.runtime.lastError) {
        showStatus("Error: " + chrome.runtime.lastError.message, "error");
        return;
      }
      if (response && response.success) {
        showStatus("Launched Synchronest bookmarks successfully!", "success");
      } else {
        showStatus(response?.message || "Could not launch bookmarks.", "error", 9000);
      }
    });
  });

  // --- Task Launchers ---
  btnTaskLbd.addEventListener("click", () => {
    const client = clients.find((c) => c.id === selectedClientId);
    triggerClientTask(client, "last_booked_date");
  });

  btnTaskPacing.addEventListener("click", () => {
    const client = clients.find((c) => c.id === selectedClientId);
    triggerClientTask(client, "pacing");
  });

  requestAnimationFrame(() => focusDefaultSearchInput());

  // Ensure bundled default clients are seeded, then load UI
  chrome.runtime.sendMessage({ action: "ensure_seeded" }, () => {
    loadClientsAndDraft();
  });
});
