/**
 * Pacing Desk Link Auto-Switcher & PriceLabs Tab Session Recovery
 *
 * Intercepts outbound PriceLabs links from `desk.synchronest.com` (and fallback
 * `"Review Prices"` tabs opened from an Expert Pricing Dashboard). Resolves the
 * highest-confidence client account across 5 priority tiers, pre-switches PriceLabs
 * via `pl_experts_dashboard` before opening when possible, and automatically
 * recovers from shared-session mismatches ("No Listings To Show") by probing
 * remaining candidate accounts and caching confirmed `sn-account -> client` pairs.
 */

import {
  MASTER_ACCOUNT_EMAIL,
  MASTER_USER_LABEL,
  EXPERT_DEFAULT_TAG,
  FEATURE_KEYS,
  isFeatureEnabled,
  stripSnAccountHash,
  storageGet,
  storageSet
} from "../shared/clients.js";
import { runPageScript, waitForTabComplete } from "./script_runner.js";
import {
  getDeskTabClient,
  getExpectedTabAccount,
  clearExpectedTabAccount,
  findMatchingDeskContext,
  isTabHandled,
  markTabHandled,
  unmarkTabHandled,
  getLastKnownPriceLabsEmail,
  setLastKnownPriceLabsEmail
} from "./session.js";

const SWITCH_SCRIPTS = ["scripts/dom_helpers.js", "scripts/pl_switch.js"];

/** Checks whether the Desk Auto-Switch feature toggle is active. */
export async function isDeskAutoSwitchEnabled() {
  return isFeatureEnabled(FEATURE_KEYS.deskAutoSwitch);
}

/**
 * Resolves ordered client candidates to test against a PriceLabs listing URL:
 *   1. Confirmed `snAccountMap[snAccountId]` cache from earlier openings
 *   2. Client that originally launched the active Pacing Desk tab
 *   3. Exact match from the Desk Report header pill (+ unsynced name fallback + Master fallback)
 *   4. Row subtitle client name (only when Report header had no client filter)
 *   5. Master account (`admin@synchronest.com`) final safety net
 */
export async function resolveDeskClientCandidates({ snAccountId, reportClientName, rowSubtitle, senderTabId }) {
  const stored = await storageGet(["clients", "snAccountMap"]);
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

  if (snAccountId && snAccountMap[snAccountId]) {
    pushCandidate(snAccountMap[snAccountId], "cached_sn_account");
  }

  const reportLow = (reportClientName || "").trim().toLowerCase();
  const subLow = (rowSubtitle || "").trim().toLowerCase();

  const tabClient = await getDeskTabClient(senderTabId);
  if (tabClient && (!reportLow || (tabClient.name || "").trim().toLowerCase() === reportLow)) {
    pushCandidate(tabClient, "tab_launched_client");
  }

  if (reportLow) {
    const exactMatches = clients.filter((c) => {
      const cName = (c.name || "").trim().toLowerCase();
      const cTag = (c.tag || "").trim().toLowerCase();
      return cName === reportLow || (c.accountType === "master" && cTag === reportLow);
    });
    exactMatches.sort((a, b) => {
      const typeDiff = (a.accountType === "expert" ? 0 : 1) - (b.accountType === "expert" ? 0 : 1);
      if (typeDiff !== 0) return typeDiff;
      const aTime = Date.parse(a.lastSeenAt || a.updatedAt || a.createdAt || 0) || 0;
      const bTime = Date.parse(b.lastSeenAt || b.updatedAt || b.createdAt || 0) || 0;
      return bTime - aTime;
    });
    for (const c of exactMatches) pushCandidate(c, "report_client_match");

    pushCandidate({ name: reportClientName.trim(), email: "", accountType: "expert" }, "unsynced_expert_name");
    pushCandidate({ name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master" }, "master_fallback");
  }

  if (!reportLow && subLow) {
    const subMatches = clients.filter((c) => {
      const cName = (c.name || "").trim().toLowerCase();
      const cTag = (c.tag || "").trim().toLowerCase();
      return cName === subLow || (c.accountType === "master" && cTag === subLow);
    });
    for (const c of subMatches) pushCandidate(c, "row_subtitle_match");
  }

  pushCandidate({ name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master" }, "master_safety_net");
  return candidates;
}

/** Persists a verified `sn-account -> client` mapping to skip switching probes next time. */
export async function saveSnAccountMapping(snAccountId, candidate) {
  if (!snAccountId || !candidate || (!candidate.email && !candidate.name)) return;
  try {
    const stored = await storageGet(["snAccountMap"]);
    const map = stored.snAccountMap && typeof stored.snAccountMap === "object" ? stored.snAccountMap : {};
    map[snAccountId] = {
      name: candidate.name,
      email: candidate.email,
      accountType: candidate.accountType,
      tag: candidate.tag || candidate.name,
      updatedAt: new Date().toISOString()
    };
    await storageSet({ snAccountMap: map });
  } catch (_) {}
}

/** Inspects the most recently accessed open PriceLabs tab to determine the active login email. */
async function getCurrentOpenPriceLabsSession() {
  try {
    const tabs = await chrome.tabs.query({ url: "*://app.pricelabs.co/*" });
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    for (const tab of tabs) {
      const url = tab.url || "";
      if (!tab.id || url.includes("pl_experts_dashboard") || url.includes("sign_in") || url.includes("login")) continue;
      try {
        const result = await runPageScript(tab.id, SWITCH_SCRIPTS, "readPriceLabsSession");
        if (result?.email) {
          await setLastKnownPriceLabsEmail(result.email);
          return result;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return { uid: "", email: await getLastKnownPriceLabsEmail() };
}

/**
 * Navigates `tabId` to `/pl_experts_dashboard`, switches to `candidate`, and
 * awaits landing on `cleanUrl` (or falls back to updating `tabId.url` if needed).
 * Shared by both Pacing Desk routing and Neighborhood Data account recovery.
 */
export async function switchCandidateAndOpenListing(tabId, candidate, cleanUrl, listingId, { skipDashboardReload = false } = {}) {
  if (!skipDashboardReload) {
    await chrome.tabs.update(tabId, { url: "https://app.pricelabs.co/pl_experts_dashboard" });
    await waitForTabComplete(tabId, (u) => u.includes("pl_experts_dashboard") || u.includes("sign_in"), 20000);
  }

  const tabNow = await chrome.tabs.get(tabId);
  if ((tabNow.url || "").includes("sign_in") || (tabNow.url || "").includes("login")) {
    return { switched: false, reason: "needs_login" };
  }

  const fastFailMs = candidate.searchByNameOnly ? 1400 : 1600;
  const switchRes = await runPageScript(tabId, SWITCH_SCRIPTS, "runPriceLabsSwitch", [
    candidate.email || "",
    candidate.name || "",
    cleanUrl,
    { fastFailMs }
  ]);

  if (!switchRes?.success) {
    return { switched: false, reason: switchRes?.reason || "not_found" };
  }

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
      if (isTargetUrl(u) || u.includes("sign_in") || u.includes("login")) finish(true);
      else if ((u.includes("/pricing") || u.includes("/dashboard")) && !u.includes("pl_experts_dashboard")) {
        chrome.tabs.update(tabId, { url: cleanUrl }).catch(() => {});
      }
    };

    chrome.tabs.onUpdated.addListener(onUpd);
    fallbackCheckTimer = setTimeout(() => {
      chrome.tabs.get(tabId, (t) => {
        if (chrome.runtime.lastError || !t || settled) return;
        const u = t.url || "";
        if (isTargetUrl(u)) finish(true);
        else chrome.tabs.update(tabId, { url: cleanUrl }).catch(() => {});
      });
    }, 3800);

    hardTimeout = setTimeout(() => finish(true), 12000);
  });

  return { switched: redirected };
}

/**
 * Inspects a newly opened listing tab and, if `"No Listings To Show"` appears or
 * login is missing, iteratively probes remaining candidate accounts until the listing loads.
 */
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
          if (cand.email) await setLastKnownPriceLabsEmail(cand.email);
          return { outcome: "switched" };
        }
        if (switchAttempt.reason === "needs_login") return { outcome: "needs_login" };
      }
      return { outcome: "exhausted" };
    };

    if (failedOnDashboard) {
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

      const pageState = await runPageScript(tabId, SWITCH_SCRIPTS, "inspectPriceLabsListingState", [listingId]);

      if (pageState?.banner?.email) {
        await setLastKnownPriceLabsEmail(pageState.banner.email);
      }

      if (pageState?.status === "loaded") {
        const bannerEmail = (pageState.banner?.email || "").toLowerCase();
        if (snAccountId && bannerEmail) {
          let winningAccount = candidates.find((c) => c.email && c.email === bannerEmail);
          if (!winningAccount) {
            winningAccount = bannerEmail === MASTER_ACCOUNT_EMAIL
              ? { name: MASTER_USER_LABEL, email: MASTER_ACCOUNT_EMAIL, accountType: "master", tag: MASTER_USER_LABEL }
              : { name: lastTriedCandidate?.name || bannerEmail, email: bannerEmail, accountType: "expert", tag: EXPERT_DEFAULT_TAG };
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
    await unmarkTabHandled(tabId);
  }
}

/** Entrypoint for intercepted Pacing Desk clicks: opens the tab and auto-switches PriceLabs if needed. */
export async function handleOpenDeskListing(request, senderTab) {
  if (!(await isDeskAutoSwitchEnabled())) return { handled: false };
  const { cleanUrl, snAccountId, listingId, reportClientName, rowSubtitle, openInBackground } = request;
  if (!cleanUrl) return { handled: false };

  const candidates = await resolveDeskClientCandidates({
    snAccountId,
    reportClientName,
    rowSubtitle,
    senderTabId: senderTab?.id
  });

  const session = await getCurrentOpenPriceLabsSession();
  const primary = candidates[0];
  const shouldPreSwitch = Boolean(primary?.email && session.email && session.email !== primary.email);

  const createOpts = {
    url: shouldPreSwitch ? "https://app.pricelabs.co/pl_experts_dashboard" : cleanUrl,
    active: !openInBackground
  };
  if (senderTab && typeof senderTab.index === "number") createOpts.index = senderTab.index + 1;

  const newTab = await chrome.tabs.create(createOpts);
  await markTabHandled(newTab.id);

  if (senderTab?.groupId && senderTab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
    chrome.tabs.group({ tabIds: [newTab.id], groupId: senderTab.groupId }).catch(() => {});
  }

  if (shouldPreSwitch) {
    (async () => {
      const attempt = await switchCandidateAndOpenListing(newTab.id, primary, cleanUrl, listingId);
      if (attempt.switched) {
        await verifyAndRecoverListingTab(newTab.id, { cleanUrl, listingId, snAccountId, candidates, initialIndex: 1 });
      } else if (attempt.reason !== "needs_login") {
        await verifyAndRecoverListingTab(newTab.id, {
          cleanUrl,
          listingId,
          snAccountId,
          candidates: [primary, ...candidates.slice(1)],
          initialIndex: 1,
          failedOnDashboard: true
        });
      } else {
        await unmarkTabHandled(newTab.id);
      }
    })();
  } else {
    verifyAndRecoverListingTab(newTab.id, { cleanUrl, listingId, snAccountId, candidates, initialIndex: 0 });
  }

  return { handled: true, tabId: newTab.id };
}

/** Fallback handler for plain navigations (e.g., Ctrl+Click / "Review Prices" links). */
export async function handlePriceLabsListingFallback(tabId, url, openerTabId) {
  if (!(await isDeskAutoSwitchEnabled())) return;
  if (await isTabHandled(tabId)) return;

  const { cleanUrl, snAccountId, listingId } = stripSnAccountHash(url);
  const matchingCtx = await findMatchingDeskContext({ snAccountId, listingId });
  const { expected: expectedTabAcc, fromSelf } = await getExpectedTabAccount(tabId, openerTabId);

  if (!snAccountId && !matchingCtx && !expectedTabAcc) return;
  if (fromSelf) await clearExpectedTabAccount(tabId);
  await markTabHandled(tabId);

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
    const stored = await storageGet(["clients"]);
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
}
