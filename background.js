/**
 * Synchronest Operations MV3 Background Service Worker
 *
 * Central message router and tab lifecycle coordinator:
 *   - Bookmark group launcher (`Launch Tabs`)
 *   - Multi-Calendar (`LBD`) and 3-tab `Pacing` workflow tab-group automation
 *   - Client roster sync & Master tag screening (`bg/roster.js`)
 *   - Pacing Desk click interception & session recovery (`bg/desk_router.js`)
 *   - PriceLabs Neighborhood Data new-tab duplicator (`bg/pricelabs_tabs.js`)
 */

import {
  MASTER_ACCOUNT_EMAIL,
  MASTER_USER_LABEL,
  EXPERT_DEFAULT_TAG,
  REPORT_BUILDER_URL,
  PACING_DESK_URL,
  storageRemove
} from "./shared/clients.js";
import { injectFiles, runPageScript, scheduleTabScript, showTabScriptError } from "./bg/script_runner.js";
import {
  setDeskTabClient,
  setExpectedTabAccount,
  clearExpectedTabAccount,
  pushDeskContext,
  cleanupClosedTab
} from "./bg/session.js";
import {
  seedBundledClientsIfNeeded,
  approveMasterCandidates,
  auditMasterTags,
  cleanupMasterList,
  syncClientsFromPriceLabs
} from "./bg/roster.js";
import { handleOpenDeskListing, handlePriceLabsListingFallback } from "./bg/desk_router.js";
import { handleDuplicateNeighborhoodData } from "./bg/pricelabs_tabs.js";

/** Opens all tabs inside Chrome's "Synchronest" bookmark folder into color-coded tab groups. */
async function launchSynchronestBookmarks() {
  const missingFolderMsg = "Create a Synchronest folder in your Chrome bookmarks first and add tabs to it in order to use the Launch Tabs button.";
  const emptyFolderMsg = "Your Synchronest bookmark folder is empty. Add tabs to it in order to use the Launch Tabs button.";

  const searchResults = await chrome.bookmarks.search({ title: "Synchronest" });
  const synchronestFolder = Array.isArray(searchResults)
    ? searchResults.find((node) => !node.url && node.title.trim().toLowerCase() === "synchronest") ||
      searchResults.find((node) => !node.url)
    : null;

  if (!synchronestFolder) return { success: false, message: missingFolderMsg };

  const subTree = await chrome.bookmarks.getSubTree(synchronestFolder.id);
  const items = subTree[0]?.children;
  if (!items || items.length === 0) return { success: false, message: emptyFolderMsg };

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
      await chrome.tabGroups.update(groupId, { title, color: colors[colorIndex % colors.length] });
      colorIndex++;
      openedGroups++;
    }
  };

  const directBookmarks = items.filter((item) => item.url);
  if (directBookmarks.length > 0) await openBookmarkGroup(directBookmarks, synchronestFolder.title || "Synchronest");

  const subFolders = items.filter((item) => !item.url && item.children && item.children.length > 0);
  for (const folder of subFolders) {
    const folderBookmarks = folder.children.filter((child) => child.url);
    if (folderBookmarks.length > 0) await openBookmarkGroup(folderBookmarks, folder.title);
  }

  return openedGroups === 0 ? { success: false, message: emptyFolderMsg } : { success: true };
}

/**
 * Opens PriceLabs RM Partners, switches into the client's Expert or Master account,
 * verifies/reapplies the query `?tags=` parameter on `destinationPath`, and runs
 * optional post-redirect page automation (`afterRedirectFn`).
 */
async function switchAccountAndOpenTab(client, destinationPath, tabOptions, afterRedirectFiles, afterRedirectFn) {
  const isExpert = client.accountType === "expert";
  const switchEmail = isExpert ? (client.email || "").trim() : MASTER_ACCOUNT_EMAIL;
  const switchName = isExpert ? client.name : MASTER_USER_LABEL;
  const filterTag = isExpert ? EXPERT_DEFAULT_TAG : (client.tag || client.name || "").trim();
  const fullDestination = `https://app.pricelabs.co/${destinationPath}?page_number=1&tags=${encodeURIComponent(filterTag)}&tags_combination_type=include_all`;

  const tab = await chrome.tabs.create({ url: "https://app.pricelabs.co/pl_experts_dashboard", ...tabOptions });

  let switched = false;
  let injectedAfterSwitch = false;
  let timeoutTimer = null;

  const stopListening = () => {
    chrome.tabs.onUpdated.removeListener(listener);
    clearTimeout(timeoutTimer);
  };

  const listener = (tabId, changeInfo, updatedTab) => {
    if (tabId !== tab.id || changeInfo.status !== "complete") return;
    const url = updatedTab.url || "";

    if (url.includes("pl_experts_dashboard") && !switched) {
      switched = true;
      runPageScript(tab.id, ["scripts/dom_helpers.js", "scripts/pl_switch.js"], "runPriceLabsSwitch", [
        switchEmail,
        switchName,
        fullDestination
      ]).catch((err) => {
        console.error("[Synchronest] Account switch injection failed:", err);
      });
    } else if (url.includes(`/${destinationPath}`)) {
      const currentTagParam = new URLSearchParams(url.split("?")[1] || "").get("tags") || "";
      if (currentTagParam.toLowerCase() !== filterTag.toLowerCase()) {
        chrome.tabs.update(tab.id, { url: fullDestination });
        return;
      }
      if (afterRedirectFn && !injectedAfterSwitch) {
        injectedAfterSwitch = true;
        runPageScript(tab.id, afterRedirectFiles, afterRedirectFn, [filterTag]).catch((err) => {
          console.error(`[Synchronest] ${afterRedirectFn} failed:`, err);
          showTabScriptError(tab.id, afterRedirectFiles, afterRedirectFn, [filterTag], `Automation failed: ${err?.message || "Error"}`);
        });
      }
      stopListening();
    } else if ((url.includes("/pricing") || url.includes("/dashboard")) && !url.includes(`/${destinationPath}`)) {
      chrome.tabs.update(tab.id, { url: fullDestination });
    }
  };

  chrome.tabs.onUpdated.addListener(listener);
  timeoutTimer = setTimeout(() => {
    stopListening();
    if (!injectedAfterSwitch && afterRedirectFn) {
      showTabScriptError(tab.id, afterRedirectFiles, afterRedirectFn, [filterTag], "PriceLabs took too long to finish loading. Click Retry once ready.");
    }
  }, 40000);
  timeoutTimer?.unref?.();
  return { tab, filterTag };
}

/** Launches a client's green `LBD` Multi-Calendar tab or 3-tab blue `Pacing` group. */
async function launchClientTask(client, taskType) {
  if (!client) return { success: false, message: "No client provided" };

  if (taskType === "last_booked_date") {
    const { tab, filterTag } = await switchAccountAndOpenTab(
      client,
      "multicalendar",
      { active: true },
      ["scripts/dom_helpers.js", "scripts/multi_calendar.js"],
      "runMultiCalendarTagFilter"
    );
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, { title: `${client.name} — LBD`, color: "green" });
    return { success: true, message: `Switching account & opening Multi-Calendar (tag: ${filterTag}) for ${client.name}...` };
  }

  if (taskType === "pacing") {
    const { tab: tab1, filterTag } = await switchAccountAndOpenTab(client, "pricing", { active: false }, null, null);
    const tab2 = await chrome.tabs.create({ url: REPORT_BUILDER_URL, active: false, index: tab1.index + 1 });
    const tab3 = await chrome.tabs.create({ url: PACING_DESK_URL, active: true, index: tab2.index + 1 });

    await setDeskTabClient(tab3.id, client);

    scheduleTabScript(tab2.id, ["scripts/dom_helpers.js", "scripts/report_dom.js", "scripts/report_builder.js"], "runReportBuilderFilter", [
      client.email || "",
      client.name,
      client.accountType || "expert",
      filterTag
    ]);

    scheduleTabScript(tab3.id, ["scripts/dom_helpers.js", "scripts/pacing_desk.js"], "runPacingDeskFilter", [
      client.name,
      client.accountType || "expert",
      filterTag
    ]);

    const groupId = await chrome.tabs.group({ tabIds: [tab1.id, tab2.id, tab3.id] });
    await chrome.tabGroups.update(groupId, { title: `${client.name} — Pacing`, color: "blue" });
    return { success: true, message: `Setting up Pricing Dashboard, Report Builder & Pacing Desk for ${client.name}...` };
  }

  return { success: false, message: "Unknown task type" };
}

/** Injects content scripts into already-open Desk and PriceLabs tabs after install/update. */
async function injectInterceptorIntoOpenTabs() {
  try {
    const deskTabs = await chrome.tabs.query({ url: "*://desk.synchronest.com/*" });
    for (const tab of deskTabs) {
      if (tab.id) injectFiles(tab.id, ["scripts/desk_interceptor.js"]).catch(() => {});
    }
    const plTabs = await chrome.tabs.query({ url: "*://app.pricelabs.co/*" });
    for (const tab of plTabs) {
      if (!tab.id || (tab.url || "").includes("pl_experts_dashboard")) continue;
      const files = (tab.url || "").includes("/pricing")
        ? ["scripts/dom_helpers.js", "scripts/pricelabs_tracker.js", "scripts/neighborhood_duplicate.js"]
        : ["scripts/dom_helpers.js", "scripts/pricelabs_tracker.js"];
      injectFiles(tab.id, files).catch(() => {});
    }
  } catch (_) {}
}

chrome.runtime.onInstalled.addListener(() => {
  storageRemove(["syncProgress"]).catch(() => {});
  seedBundledClientsIfNeeded().catch(console.error);
  injectInterceptorIntoOpenTabs().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  storageRemove(["syncProgress"]).catch(() => {});
  seedBundledClientsIfNeeded().catch(console.error);
  injectInterceptorIntoOpenTabs().catch(console.error);
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "ensure_seeded") { seedBundledClientsIfNeeded().then(sendResponse); return true; }
  if (request.action === "launch_bookmarks") { launchSynchronestBookmarks().then(sendResponse); return true; }
  if (request.action === "launch_task") { launchClientTask(request.client, request.taskType).then(sendResponse); return true; }
  if (request.action === "sync_clients") { syncClientsFromPriceLabs().then(sendResponse); return true; }
  if (request.action === "audit_master_tags") { auditMasterTags().then(sendResponse); return true; }
  if (request.action === "approve_master_candidates") { approveMasterCandidates(request.approvedTags, request.rejectedTags).then(sendResponse); return true; }
  if (request.action === "cleanup_master_list") { cleanupMasterList(request.mode).then(sendResponse); return true; }
  if (request.action === "remember_desk_context") { pushDeskContext(request, sender.tab?.id).then(() => sendResponse({ ok: true })); return true; }
  if (request.action === "remember_pricelabs_tab_account") {
    setExpectedTabAccount(sender.tab?.id, request.email).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (request.action === "open_desk_listing") {
    handleOpenDeskListing(request, sender.tab)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ success: false, message: err.message }));
    return true;
  }
  if (request.action === "duplicate_neighborhood_data") {
    handleDuplicateNeighborhoodData(request, sender.tab)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ handled: false, message: err.message }));
    return true;
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const url = tab?.url || "";
  if (url.includes("app.pricelabs.co/pl_experts_dashboard")) {
    clearExpectedTabAccount(tabId).catch(() => {});
    return;
  }
  if ((changeInfo.status === "complete" || Boolean(changeInfo.url)) && url.includes("app.pricelabs.co/pricing") && url.includes("listings=")) {
    handlePriceLabsListingFallback(tabId, url, tab?.openerTabId).catch(console.error);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  cleanupClosedTab(tabId).catch(() => {});
});

injectInterceptorIntoOpenTabs();
