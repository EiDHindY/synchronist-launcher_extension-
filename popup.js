/**
 * Synchronest Operations Popup Coordinator
 *
 * Orchestrates top-level extension popup & full-tab workspace state:
 *   - Restores explicit theme preference cleanly before first paint
 *   - Coordinates 3 ARIA navigation tabs (`Quick Tasks`, `Features`, `Clients`)
 *   - Loads/syncs persistent client rosters, pinned `My Clients`, and form drafts
 *   - Binds toggleable automation feature flags (`FEATURE_TOGGLES`) uniformly to `chrome.storage.local`
 *   - Listens to `chrome.storage.onChanged` for live cross-tab background sync updates
 */

import { FEATURE_KEYS, normalizeClientKey, dedupeClientsList, storageGet, storageSet } from "./shared/clients.js";
import { createStatusManager, initThemeSwitcher, initHeaderTooltips } from "./popup/dom.js";
import { createTasksView } from "./popup/tasks_view.js";
import { createClientsView } from "./popup/clients_view.js";
import { createMasterReview } from "./popup/master_review.js";

/** Applies user-chosen theme before DOMContentLoaded avoids a light/dark flash on popup open. */
(function initSavedTheme() {
  try {
    const saved = localStorage.getItem("color-scheme");
    if (saved === "light" || saved === "dark") {
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.content = saved;
    }
  } catch (_) {}
})();

/** Promisified `chrome.runtime.sendMessage` wrapper propagating `runtime.lastError`. */
function sendBgMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const urlParams = new URLSearchParams(window.location.search);
  const syncLayoutMode = () => {
    document.body.classList.toggle("tab-mode", urlParams.get("mode") === "tab" || window.innerWidth > 540);
  };
  syncLayoutMode();
  window.addEventListener("resize", syncLayoutMode);

  const themeToggleBtn = document.getElementById("theme-toggle-btn");
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  const btnLaunchBookmarks = document.getElementById("btn-launch-bookmarks");
  const tabTasksBtn = document.getElementById("tab-tasks-btn");
  const tabFeaturesBtn = document.getElementById("tab-features-btn");
  const tabClientsBtn = document.getElementById("tab-clients-btn");
  const viewTasks = document.getElementById("view-tasks");
  const viewFeatures = document.getElementById("view-features");
  const viewClients = document.getElementById("view-clients");
  const statusBanner = document.getElementById("status-banner");

  const tabs = {
    tasks: { btn: tabTasksBtn, panel: viewTasks },
    features: { btn: tabFeaturesBtn, panel: viewFeatures },
    clients: { btn: tabClientsBtn, panel: viewClients }
  };

  initThemeSwitcher(themeToggleBtn, colorSchemeMeta);
  initHeaderTooltips();
  const showStatus = createStatusManager(statusBanner);

  let clients = [];
  let myClientKeys = new Set();
  let pendingCandidates = [];
  let selectedClientId = null;
  let lastSyncSummary = null;

  const isMyClient = (client) => {
    const k = normalizeClientKey(client);
    return Boolean(k && myClientKeys.has(k));
  };

  function focusDefaultSearchInput() {
    if (clientsView.clientForm && !clientsView.clientForm.classList.contains("hidden")) return;
    if (viewFeatures.classList.contains("active")) return;
    const targetInput = viewClients.classList.contains("active") ? clientsView.clientsSearch : tasksView.myClientsSearch;
    if (targetInput && typeof targetInput.focus === "function") {
      try { targetInput.focus({ preventScroll: true }); } catch (_) { targetInput.focus(); }
    }
  }

  function switchTab(target) {
    const activeKey = tabs[target] ? target : "tasks";
    Object.entries(tabs).forEach(([key, { btn, panel }]) => {
      const isActive = key === activeKey;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      panel.classList.toggle("active", isActive);
    });
    clientsView.saveDraftNow();
  }

  function updateAllViews() {
    clientsView.updateChangedBadgesUI();
    masterReview.renderMasterCandidates();
    masterReview.refreshMasterCleanupBanner();
    tasksView.renderMyClientsSection();
    clientsView.renderClientsList();
  }

  async function triggerClientTask(client, taskType) {
    if (!client) return;
    const msg = taskType === "last_booked_date"
      ? `Switching PriceLabs account & opening Multi-Calendar for ${client.name}...`
      : `Opening Pacing Dashboard & Report Builder for ${client.name}...`;
    showStatus(msg, "info", 6000);
    try {
      const response = await sendBgMessage({ action: "launch_task", client, taskType });
      if (response?.success) showStatus(response.message, "success", 6000);
      else showStatus(response?.message || "Could not open task tabs", "error");
    } catch (err) {
      showStatus("Error: " + err.message, "error", 6000);
    }
  }

  async function toggleMyClient(client) {
    const k = normalizeClientKey(client);
    if (!k) return;
    const added = !myClientKeys.has(k);
    if (added) myClientKeys.add(k);
    else myClientKeys.delete(k);

    try {
      await storageSet({ myClientKeys: Array.from(myClientKeys) });
      showStatus(
        added ? `Added "${client.name}" to My Clients.` : `Removed "${client.name}" from My Clients.`,
        added ? "success" : "info",
        3200
      );
      updateAllViews();
    } catch (err) {
      if (added) myClientKeys.delete(k);
      else myClientKeys.add(k);
      showStatus("Could not save Quick Access change: " + err.message, "error");
    }
  }

  async function deleteClient(id) {
    const target = clients.find((c) => c.id === id);
    const oldKey = target ? normalizeClientKey(target) : "";
    const nextClients = clients.filter((c) => c.id !== id);
    const patch = { clients: nextClients };

    try {
      if (oldKey && myClientKeys.has(oldKey)) {
        myClientKeys.delete(oldKey);
        patch.myClientKeys = Array.from(myClientKeys);
      }
      if (oldKey) {
        const res = await storageGet(["removedClientKeys"]);
        const set = new Set(Array.isArray(res?.removedClientKeys) ? res.removedClientKeys : []);
        set.add(oldKey);
        patch.removedClientKeys = Array.from(set);
      }
      await storageSet(patch);
      clients = nextClients;
      showStatus(`Deleted client: ${target?.name || ""}`, "info");
      if (selectedClientId === id) selectedClientId = null;
      await loadClientsAndDraft();
    } catch (err) {
      showStatus("Failed to delete client: " + err.message, "error");
    }
  }

  async function loadClientsAndDraft(preselectId = null) {
    try {
      const result = await storageGet([
        "clients", "myClientKeys", "formDraft", "lastSyncSummary", "syncProgress", "pendingMasterCandidates"
      ]);
      const rawClients = Array.isArray(result?.clients) ? result.clients : [];
      const { deduped, removedCount } = dedupeClientsList(rawClients);
      clients = deduped;
      if (removedCount > 0) await storageSet({ clients: deduped });

      myClientKeys = new Set(Array.isArray(result?.myClientKeys) ? result.myClientKeys : []);
      pendingCandidates = Array.isArray(result?.pendingMasterCandidates) ? result.pendingMasterCandidates : [];
      lastSyncSummary = result?.lastSyncSummary || null;

      if (result?.syncProgress?.active) {
        clientsView.setSyncButtonState(true);
        showStatus(result.syncProgress.message || "Syncing clients from PriceLabs...", "info", 0);
      } else if (result?.syncProgress?.finishedAt && (Date.now() - result.syncProgress.finishedAt) < 30000) {
        if (result.syncProgress.error) showStatus(result.syncProgress.error, "error", 9000);
        else if (result.syncProgress.doneMessage) showStatus(result.syncProgress.doneMessage, "success", 7000);
      }

      if (preselectId) selectedClientId = preselectId;
      updateAllViews();

      const requestedTab = urlParams.get("tab");
      if (requestedTab === "clients" || requestedTab === "features") {
        switchTab(requestedTab);
      } else if (result?.formDraft) {
        if (result.formDraft.activeTab === "clients" || result.formDraft.activeTab === "features") {
          switchTab(result.formDraft.activeTab);
        }
        clientsView.restoreFormDraft(result.formDraft);
      }
      requestAnimationFrame(focusDefaultSearchInput);
    } catch (err) {
      showStatus("Could not load clients: " + err.message, "error");
    }
  }

  const sharedCtx = {
    getClients: () => clients,
    getClientKey: normalizeClientKey,
    isMyClient,
    getSelectedClientId: () => selectedClientId,
    setSelectedClientId: (id) => { selectedClientId = id; },
    getLastSyncSummary: () => lastSyncSummary,
    getPendingCandidates: () => pendingCandidates,
    getActiveTab: () => (
      tabClientsBtn.classList.contains("active")
        ? "clients"
        : tabFeaturesBtn.classList.contains("active") ? "features" : "tasks"
    ),
    toggleMyClient,
    triggerClientTask,
    deleteClient,
    showStatus,
    reload: loadClientsAndDraft,
    resetClientsPage: () => clientsView.resetPage(),
    migrateMyClientKey: async (oldKey, newKey) => {
      if (oldKey && newKey && oldKey !== newKey && myClientKeys.has(oldKey)) {
        myClientKeys.delete(oldKey);
        myClientKeys.add(newKey);
        try {
          await storageSet({ myClientKeys: Array.from(myClientKeys) });
        } catch (err) {
          showStatus("Failed to update pinned client key: " + err.message, "error");
        }
      }
    },
    setClientsAndSave: async (nextClients, cb) => {
      try {
        await storageSet({ clients: nextClients });
        clients = nextClients;
        updateAllViews();
        if (cb) cb();
      } catch (err) {
        showStatus("Failed to save clients: " + err.message, "error");
      }
    }
  };

  const tasksView = createTasksView(sharedCtx);
  const clientsView = createClientsView(sharedCtx);
  const masterReview = createMasterReview(sharedCtx);

  const tabEntries = [
    ["tasks", tabTasksBtn],
    ["features", tabFeaturesBtn],
    ["clients", tabClientsBtn]
  ];
  tabEntries.forEach(([key, tabEl], idx) => {
    tabEl.addEventListener("click", () => {
      switchTab(key);
      focusDefaultSearchInput();
    });
    tabEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const [nextKey, nextEl] = tabEntries[(idx + (e.key === "ArrowRight" ? 1 : tabEntries.length - 1)) % tabEntries.length];
      switchTab(nextKey);
      nextEl.focus();
    });
  });

  btnLaunchBookmarks.addEventListener("click", async () => {
    showStatus("Launching Synchronest bookmark groups...", "info");
    btnLaunchBookmarks.disabled = true;
    try {
      const response = await sendBgMessage({ action: "launch_bookmarks" });
      if (response?.success) showStatus("Launched Synchronest bookmarks successfully!", "success");
      else showStatus(response?.message || "Could not launch bookmarks.", "error", 9000);
    } catch (err) {
      showStatus("Error: " + err.message, "error");
    } finally {
      btnLaunchBookmarks.disabled = false;
    }
  });

  // Data-driven binding for all Features-tab switches stored in chrome.storage.local
  const FEATURE_TOGGLES = [
    {
      el: document.getElementById("toggle-desk-autoswitch"),
      storageKey: FEATURE_KEYS.deskAutoSwitch,
      label: "Desk Auto-Switch",
      onMsg: "Desk Auto-Switch enabled — listing arrows will auto-switch PriceLabs accounts.",
      offMsg: "Desk Auto-Switch paused — listing arrows will open natively."
    },
    {
      el: document.getElementById("toggle-neighborhood-duplicate"),
      storageKey: FEATURE_KEYS.neighborhoodDuplicate,
      label: "Neighborhood Data Duplicate",
      onMsg: "Neighborhood Data Duplicate enabled — hover Neighborhood Data for a Duplicate button.",
      offMsg: "Neighborhood Data Duplicate paused — hover button hidden on PriceLabs."
    }
  ].filter((t) => Boolean(t.el));

  if (FEATURE_TOGGLES.length > 0) {
    storageGet(FEATURE_TOGGLES.map((t) => t.storageKey)).then((res) => {
      FEATURE_TOGGLES.forEach(({ el, storageKey }) => {
        el.checked = res?.[storageKey] !== false;
      });
    }).catch(() => {});

    FEATURE_TOGGLES.forEach(({ el, storageKey, label, onMsg, offMsg }) => {
      el.addEventListener("change", async () => {
        const enabled = el.checked;
        try {
          await storageSet({ [storageKey]: enabled });
          showStatus(enabled ? onMsg : offMsg, enabled ? "success" : "info", 3600);
        } catch (err) {
          el.checked = !enabled;
          showStatus(`Could not save ${label} setting: ${err.message}`, "error");
        }
      });
    });
  }

  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.syncProgress) {
      const p = changes.syncProgress.newValue;
      if (p?.active && p.message) {
        clientsView.setSyncButtonState(true);
        showStatus(p.message, "info", 0);
      } else if (p && !p.active) {
        clientsView.setSyncButtonState(false);
        if (p.error) showStatus(p.error, "error", 9000);
        else if (p.doneMessage) showStatus(p.doneMessage, "success", 7000);
      }
    }
    FEATURE_TOGGLES.forEach(({ el, storageKey }) => {
      if (changes[storageKey]) el.checked = changes[storageKey].newValue !== false;
    });
    if (changes.clients || changes.lastSyncSummary || changes.pendingMasterCandidates || changes.myClientKeys) {
      try {
        const res = await storageGet(["clients", "lastSyncSummary", "pendingMasterCandidates", "myClientKeys"]);
        clients = Array.isArray(res?.clients) ? res.clients : [];
        myClientKeys = new Set(Array.isArray(res?.myClientKeys) ? res.myClientKeys : []);
        pendingCandidates = Array.isArray(res?.pendingMasterCandidates) ? res.pendingMasterCandidates : [];
        lastSyncSummary = res?.lastSyncSummary || null;
        updateAllViews();
      } catch (_) {}
    }
  });

  requestAnimationFrame(focusDefaultSearchInput);
  sendBgMessage({ action: "ensure_seeded" }).catch(() => {}).finally(() => loadClientsAndDraft());
});
