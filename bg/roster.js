/**
 * Client Roster Seeding, Smart Sync Merging, Stale Pruning & Master Tag Screening
 *
 * Manages Synchronest's persistent `clients`, `myClientKeys`, `removedClientKeys`,
 * `ignoredMasterTags`, and `pendingMasterCandidates` keys in `chrome.storage.local`:
 *   - First-run seeding from packaged `default_clients.json` (respecting user deletions)
 *   - Two-phase PriceLabs sync (`pl_experts_dashboard` Experts + Master `/pricing` tags)
 *   - Safety-guarded pruning of stale Experts (>=50% scan threshold) with email/pin migration
 *   - Heuristic Master tag filtering (`classifyMasterTag`) separating real names from PMS codes
 */

import {
  MASTER_ACCOUNT_EMAIL,
  EXPERT_DEFAULT_TAG,
  normalizeClientKey,
  classifyMasterTag,
  buildMasterClientEntry,
  storageGet,
  storageSet
} from "../shared/clients.js";
import { runPageScript, waitForTabComplete } from "./script_runner.js";
import { acquireSyncLock, releaseSyncLock } from "./session.js";

const SYNC_SCRIPTS = ["scripts/dom_helpers.js", "scripts/pricelabs_sync.js"];

/** Identifies bundled/synced Expert rows eligible for automatic stale pruning. */
function isAutoManagedExpert(client) {
  return Boolean(
    client &&
    client.accountType === "expert" &&
    (client.source === "bundled" || (client.id || "").startsWith("client_exp_") || client.lastSeenAt)
  );
}

/** Sorts pending Master candidates with high-confidence `"likely"` names first, then A–Z. */
function sortPendingCandidates(pendingMap) {
  return Array.from(pendingMap.values()).sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === "likely" ? -1 : 1;
    return a.tag.localeCompare(b.tag);
  });
}

/** Builds a case-insensitive lookup map of Master candidates keyed by tag. */
function buildPendingMap(list) {
  const map = new Map();
  for (const item of (Array.isArray(list) ? list : [])) {
    if (item?.tag) map.set(item.tag.trim().toLowerCase(), item);
  }
  return map;
}

/** Indexes freshly scanned Expert emails and resurrects re-added Expert keys if previously deleted. */
function buildScannedExpertLookup(scannedExperts, removedKeys) {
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
  return { scannedEmailSet, scannedByName };
}

/**
 * Removes Expert entries no longer seen in RM Partners (while preserving manual
 * additions and skipping pruning altogether if the scan returned suspiciously few Experts).
 * When an auto-managed client changes email under the exact same name, migrates their
 * pinned `myClientKeys` entry cleanly rather than losing their pin.
 */
function pruneStaleAutoExperts(existing, { scannedExperts, scannedEmailSet, scannedByName, removedKeys, myClientKeys, now }) {
  const existingAutoExpertCount = existing.filter(isAutoManagedExpert).length;
  const canPrune =
    scannedExperts.length > 0 &&
    scannedExperts.length >= Math.max(5, Math.floor(existingAutoExpertCount * 0.5));

  if (!canPrune) {
    return { clients: existing, updatedCount: 0, updatedNames: [], removedCount: 0, removedNames: [] };
  }

  const liveEmailsAlreadyInExisting = new Set(
    existing.filter((c) => c.accountType === "expert" && c.email).map((c) => c.email.trim().toLowerCase())
  );
  const prunedList = [];
  const updatedNames = [];
  const removedNames = [];
  let updatedCount = 0;
  let removedCount = 0;

  for (const c of existing) {
    const em = (c.email || "").trim().toLowerCase();
    if (!isAutoManagedExpert(c) || !em || scannedEmailSet.has(em)) {
      prunedList.push(c);
      continue;
    }

    const oldKey = normalizeClientKey(c);
    const nameKey = (c.name || "").trim().toLowerCase();
    const sameNameLive = scannedByName.get(nameKey) || [];
    const unaddedLiveWithSameName = sameNameLive.filter((s) => !liveEmailsAlreadyInExisting.has(s.email));

    if (unaddedLiveWithSameName.length === 1) {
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
      continue;
    }

    if (oldKey) removedKeys.add(oldKey);
    if (oldKey && myClientKeys.has(oldKey)) {
      myClientKeys.delete(oldKey);
      if (sameNameLive.length === 1) myClientKeys.add("expert_email:" + sameNameLive[0].email);
    }
    removedCount++;
    removedNames.push(c.name);
  }

  return { clients: prunedList, updatedCount, updatedNames, removedCount, removedNames };
}

/** Builds email, Master-tag, and Expert-name indices into `clients` for O(1) reconciliation. */
function indexClientsForSync(clients) {
  const byEmail = new Map();
  const byMasterKey = new Map();
  const byExpertName = new Map();
  clients.forEach((c, idx) => {
    if (c.accountType === "master") {
      byMasterKey.set((c.tag || c.name || "").trim().toLowerCase(), idx);
    } else {
      const em = (c.email || "").trim().toLowerCase();
      if (em) byEmail.set(em, idx);
      byExpertName.set((c.name || "").trim().toLowerCase(), idx);
    }
  });
  return { byEmail, byMasterKey, byExpertName };
}

/** Adds newly discovered Experts and updates renamed/re-addressed Expert rows in place. */
function reconcileExpertEntries(existing, scannedExperts, { byEmail, byExpertName }, now) {
  let addedCount = 0;
  let updatedCount = 0;
  const newNames = [];
  const updatedNames = [];

  for (const exp of scannedExperts) {
    const emailKey = exp.email.trim().toLowerCase();
    const nameKey = exp.name.trim().toLowerCase();
    const idx = byEmail.has(emailKey)
      ? byEmail.get(emailKey)
      : (byExpertName.has(nameKey) && !existing[byExpertName.get(nameKey)].email ? byExpertName.get(nameKey) : undefined);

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
      continue;
    }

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

  return { addedCount, updatedCount, newNames, updatedNames };
}

/** Updates existing Master tags and queues newly discovered non-property tags for user review. */
function reconcileMasterTagEntries(existing, scannedMasterTags, { byMasterKey }, { ignoredSet, pendingMap, now }) {
  let updatedCount = 0;
  let newCandidatesCount = 0;
  let filteredOutCount = 0;
  let ignoredSkippedCount = 0;
  const updatedNames = [];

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

    if (!pendingMap.has(tagKey)) newCandidatesCount++;
    pendingMap.set(tagKey, { tag: tagClean, confidence: cls, foundAt: now });
  }

  return { updatedCount, updatedNames, newCandidatesCount, filteredOutCount, ignoredSkippedCount };
}

/** Reads `default_clients.json` packaged with the extension, returning `[]` if absent. */
export async function readBundledDefaultClients() {
  try {
    const url = chrome.runtime.getURL("default_clients.json");
    const resp = await fetch(url);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

/** Seeds missing bundled clients on install/startup while respecting user-deleted keys. */
export async function seedBundledClientsIfNeeded() {
  const bundled = await readBundledDefaultClients();
  if (bundled.length === 0) return { seededCount: 0 };

  const stored = await storageGet(["clients", "removedClientKeys"]);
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
    await storageSet({ clients: existing });
  }
  return { seededCount, total: existing.length };
}

/** Merges scanned PriceLabs Experts & Master tags into storage with safety pruning guards. */
export async function mergeSyncedClients(scannedExperts, scannedMasterTags) {
  const stored = await storageGet([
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
  const pendingMap = buildPendingMap(stored.pendingMasterCandidates);
  const now = new Date().toISOString();

  const { scannedEmailSet, scannedByName } = buildScannedExpertLookup(scannedExperts, removedKeys);
  const pruneRes = pruneStaleAutoExperts(existing, {
    scannedExperts,
    scannedEmailSet,
    scannedByName,
    removedKeys,
    myClientKeys,
    now
  });
  existing = pruneRes.clients;

  const index = indexClientsForSync(existing);
  const expertRes = reconcileExpertEntries(existing, scannedExperts, index, now);
  const masterRes = reconcileMasterTagEntries(existing, scannedMasterTags, index, { ignoredSet, pendingMap, now });
  const updatedPending = sortPendingCandidates(pendingMap);

  const lastSyncSummary = {
    timestamp: now,
    addedCount: expertRes.addedCount,
    updatedCount: pruneRes.updatedCount + expertRes.updatedCount + masterRes.updatedCount,
    removedCount: pruneRes.removedCount,
    expertTotal: scannedExperts.length,
    masterTotal: scannedMasterTags.length,
    masterCandidatesCount: updatedPending.length,
    newCandidatesCount: masterRes.newCandidatesCount,
    filteredOutCount: masterRes.filteredOutCount,
    ignoredSkippedCount: masterRes.ignoredSkippedCount,
    totalClients: existing.length,
    newNames: expertRes.newNames,
    updatedNames: [...pruneRes.updatedNames, ...expertRes.updatedNames, ...masterRes.updatedNames],
    removedNames: pruneRes.removedNames
  };

  await storageSet({
    clients: existing,
    pendingMasterCandidates: updatedPending,
    removedClientKeys: Array.from(removedKeys),
    myClientKeys: Array.from(myClientKeys),
    lastSyncSummary
  });

  return lastSyncSummary;
}

/** Moves approved candidate tags into the Master client list and ignores rejected tags. */
export async function approveMasterCandidates(approvedTags = [], rejectedTags = []) {
  const stored = await storageGet(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredSet = new Set(
    (Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags : []).map((t) => String(t).trim().toLowerCase())
  );
  const existingMasterKeys = new Set(
    existing.filter((c) => c.accountType === "master").map((c) => (c.tag || c.name || "").trim().toLowerCase())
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
    .filter((item) => item?.tag && !processedKeys.has(item.tag.trim().toLowerCase()));

  await storageSet({
    clients: existing,
    ignoredMasterTags: Array.from(ignoredSet),
    pendingMasterCandidates: remainingPending
  });

  return { success: true, addedCount, rejectedCount, remainingPendingCount: remainingPending.length, totalClients: existing.length };
}

/** Audits current Master entries for reject-classified property codes or unscreened candidates. */
export async function auditMasterTags() {
  const stored = await storageGet(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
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

/** Cleans up Master roster entries according to `mode` (`strip_rejects`, `rescreen_auto`, `clear_ignored`). */
export async function cleanupMasterList(mode) {
  const stored = await storageGet(["clients", "ignoredMasterTags", "pendingMasterCandidates"]);
  const existing = Array.isArray(stored.clients) ? stored.clients : [];
  const ignoredSet = new Set(
    (Array.isArray(stored.ignoredMasterTags) ? stored.ignoredMasterTags : []).map((t) => String(t).trim().toLowerCase())
  );
  const pendingMap = buildPendingMap(stored.pendingMasterCandidates);

  const now = new Date().toISOString();
  let kept = existing;
  let removedCount = 0;
  let movedToReviewCount = 0;

  if (mode === "strip_rejects") {
    kept = [];
    for (const c of existing) {
      if (c.accountType === "master" && classifyMasterTag(c.tag || c.name) === "reject") removedCount++;
      else kept.push(c);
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
    await storageSet({ ignoredMasterTags: [] });
    return { success: true, clearedIgnoredCount: ignoredSet.size };
  }

  const updatedPending = sortPendingCandidates(pendingMap);
  await storageSet({ clients: kept, pendingMasterCandidates: updatedPending });
  return { success: true, removedCount, movedToReviewCount, pendingCount: updatedPending.length, totalClients: kept.length };
}

/** Formats the concise post-sync toast banner shown in the popup header. */
function buildSyncDoneMessage(summary) {
  const candPart = summary.masterCandidatesCount > 0
    ? ` ${summary.masterCandidatesCount} Master name candidate(s) ready to review (${summary.filteredOutCount} property/code tags auto-filtered).`
    : ` All Master tags clean (${summary.filteredOutCount} property/code tags filtered).`;
  const syncParts = [];
  if (summary.addedCount > 0) syncParts.push(`+${summary.addedCount} added`);
  if (summary.updatedCount > 0) syncParts.push(`${summary.updatedCount} updated`);
  if (summary.removedCount > 0) syncParts.push(`${summary.removedCount} stale removed`);
  return syncParts.length > 0
    ? `Sync complete! (${syncParts.join(", ")}).${candPart}`
    : `Sync complete (${summary.expertTotal} Experts).${candPart}`;
}

/** Runs full PriceLabs client sync (RM Partners Experts + Master Dashboard Tags). */
export async function syncClientsFromPriceLabs() {
  if (!(await acquireSyncLock())) {
    return { success: false, message: "A client sync is already running..." };
  }

  let extensionTab = null;
  let scanTab = null;
  let keepScanTabOpen = false;

  try {
    await storageSet({ syncProgress: { active: true, message: "Step 1/4: Opening Synchronest Sync & RM Partners..." } });

    const extTabUrl = chrome.runtime.getURL("popup.html?mode=tab&tab=clients");
    const existingExtTabs = await chrome.tabs.query({ url: chrome.runtime.getURL("popup.html*") });
    extensionTab = existingExtTabs.length > 0
      ? existingExtTabs[0]
      : await chrome.tabs.create({ url: extTabUrl, active: false });

    scanTab = await chrome.tabs.create({
      url: "https://app.pricelabs.co/pl_experts_dashboard",
      active: true,
      index: extensionTab.index + 1
    });

    await waitForTabComplete(scanTab.id, (u) => u.includes("pricelabs.co"));
    const step1Res = await runPageScript(scanTab.id, SYNC_SCRIPTS, "scanExpertsAndSwitchMaster", [MASTER_ACCOUNT_EMAIL]);

    if (!step1Res || step1Res.needsLogin) {
      keepScanTabOpen = true;
      await chrome.tabs.update(scanTab.id, { active: true });
      throw new Error("Please log in to PriceLabs first, then click Update Clients again.");
    }

    const scannedExperts = step1Res.experts || [];
    await storageSet({
      syncProgress: { active: true, message: `Step 2/4: Found ${scannedExperts.length} Experts. Switching to ${MASTER_ACCOUNT_EMAIL}...` }
    });

    if (step1Res.switchedToMaster) {
      try {
        await waitForTabComplete(scanTab.id, (u) => !u.includes("pl_experts_dashboard"), 8000);
      } catch (_) {}
    }

    const currentScanTab = await chrome.tabs.get(scanTab.id);
    if (!(currentScanTab.url || "").includes("/pricing")) {
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pricing" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("/pricing") || u.includes("sign_in"));
    }

    await storageSet({
      syncProgress: { active: true, message: `Step 3/4: Found ${scannedExperts.length} Experts. Scanning Synchronest Master tags...` }
    });

    let step2Res = await runPageScript(scanTab.id, SYNC_SCRIPTS, "scanMasterTags", [MASTER_ACCOUNT_EMAIL, scannedExperts.length]);

    if (step2Res?.needsLogin) {
      keepScanTabOpen = true;
      await chrome.tabs.update(scanTab.id, { active: true });
      throw new Error("Please log in to PriceLabs first, then click Update Clients again.");
    }

    if (step2Res?.wrongAccount) {
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pl_experts_dashboard" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("pl_experts_dashboard"));
      await runPageScript(scanTab.id, SYNC_SCRIPTS, "scanExpertsAndSwitchMaster", [MASTER_ACCOUNT_EMAIL]);
      try {
        await waitForTabComplete(scanTab.id, (u) => !u.includes("pl_experts_dashboard"), 8000);
      } catch (_) {}
      await chrome.tabs.update(scanTab.id, { url: "https://app.pricelabs.co/pricing" });
      await waitForTabComplete(scanTab.id, (u) => u.includes("/pricing"));
      step2Res = await runPageScript(scanTab.id, SYNC_SCRIPTS, "scanMasterTags", [MASTER_ACCOUNT_EMAIL, scannedExperts.length]);
    }

    if (!step2Res || !step2Res.success) {
      keepScanTabOpen = true;
      throw new Error(step2Res?.reason || `Failed to scan Master tags from ${MASTER_ACCOUNT_EMAIL}.`);
    }

    const summary = await mergeSyncedClients(scannedExperts, step2Res.tags || []);
    const doneMessage = buildSyncDoneMessage(summary);

    await storageSet({ syncProgress: { active: false, message: "", doneMessage, finishedAt: Date.now() } });
    if (extensionTab) await chrome.tabs.update(extensionTab.id, { active: true }).catch(() => {});
    return { success: true, summary };
  } catch (err) {
    keepScanTabOpen = true;
    await storageSet({ syncProgress: { active: false, error: err.message, finishedAt: Date.now() } });
    return { success: false, message: err.message };
  } finally {
    await releaseSyncLock();
    if (scanTab && !keepScanTabOpen) chrome.tabs.remove(scanTab.id).catch(() => {});
  }
}
