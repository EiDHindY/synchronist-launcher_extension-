/**
 * PriceLabs Tab Utilities — Neighborhood Data Duplicate Opener
 *
 * Handles opening PriceLabs `"Neighborhood Data"` in a new foreground tab right
 * beside the source Calendar tab while leaving the source tab untouched. If the
 * shared PriceLabs browser session switched to a different account in the
 * meantime ("No Listings To Show"), recovers the expected account via `bg/desk_router.js`.
 */

import {
  MASTER_ACCOUNT_EMAIL,
  MASTER_USER_LABEL,
  EXPERT_DEFAULT_TAG,
  FEATURE_KEYS,
  isFeatureEnabled,
  stripSnAccountHash,
  storageGet
} from "../shared/clients.js";
import { runPageScript, showTabScriptError, waitForTabComplete } from "./script_runner.js";
import { markTabHandled, unmarkTabHandled, setExpectedTabAccount } from "./session.js";
import { switchCandidateAndOpenListing } from "./desk_router.js";

const NEIGHBORHOOD_SCRIPTS = ["scripts/dom_helpers.js", "scripts/neighborhood_duplicate.js"];

/**
 * Validates and resolves the safest PriceLabs URL to open in the duplicated tab.
 * Prefers `linkHref` when it points to a distinct HTTP(S) PriceLabs URL, otherwise
 * reuses `currentUrl` (preserving listing IDs, PMS name, and calendar params).
 *
 * @param {string} linkHref
 * @param {string} currentUrl
 * @returns {string}
 */
export function resolveNeighborhoodTargetUrl(linkHref, currentUrl) {
  const candidates = [linkHref, currentUrl].filter((u) => typeof u === "string" && u.trim());
  for (const raw of candidates) {
    try {
      const parsed = new URL(raw);
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.endsWith("pricelabs.co")) {
        return parsed.toString();
      }
    } catch (_) {}
  }
  return "";
}

/**
 * Opens a new foreground PriceLabs tab beside `senderTab`, waits for it to
 * load, and automatically activates the `"Neighborhood Data"` tab inside it.
 *
 * @param {object} request - Message payload (`currentUrl`, `linkHref`, `accountEmail`)
 * @param {chrome.tabs.Tab|undefined} senderTab - Source Calendar tab
 * @returns {Promise<{ handled: boolean, tabId?: number }>}
 */
export async function handleDuplicateNeighborhoodData(request, senderTab) {
  if (!(await isFeatureEnabled(FEATURE_KEYS.neighborhoodDuplicate))) {
    return { handled: false };
  }

  const targetUrl = resolveNeighborhoodTargetUrl(request.linkHref, request.currentUrl || senderTab?.url || "");
  if (!targetUrl) return { handled: false };

  const expectedEmail = (request.accountEmail || "").trim().toLowerCase();
  const createOpts = {
    url: targetUrl,
    active: true
  };
  if (senderTab && typeof senderTab.index === "number") createOpts.index = senderTab.index + 1;
  if (senderTab && typeof senderTab.windowId === "number") createOpts.windowId = senderTab.windowId;

  const newTab = await chrome.tabs.create(createOpts);
  await markTabHandled(newTab.id);
  if (expectedEmail) {
    await setExpectedTabAccount(newTab.id, expectedEmail);
  }

  // Keep the new Neighborhood Data tab inside the same client tab group if Calendar is grouped
  if (senderTab?.groupId && chrome.tabGroups?.TAB_GROUP_ID_NONE !== undefined && senderTab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
    chrome.tabs.group({ tabIds: [newTab.id], groupId: senderTab.groupId }).catch(() => {});
  }

  (async () => {
    try {
      await waitForTabComplete(newTab.id, (u) => u.includes("app.pricelabs.co") || u.includes("sign_in"), 25000);
      let result = await runPageScript(newTab.id, NEIGHBORHOOD_SCRIPTS, "activateNeighborhoodDataTab", []);

      // If another tab changed PriceLabs' active client cookie in between, switch back to expectedEmail
      if (result?.status === "no_listings" && expectedEmail) {
        const stored = await storageGet(["clients"]);
        const clients = Array.isArray(stored?.clients) ? stored.clients : [];
        const matched = clients.find((c) => (c.email || "").trim().toLowerCase() === expectedEmail);
        const isMaster = expectedEmail === MASTER_ACCOUNT_EMAIL;
        const { cleanUrl, listingId } = stripSnAccountHash(targetUrl);
        const switchAttempt = await switchCandidateAndOpenListing(newTab.id, {
          name: matched?.name || (isMaster ? MASTER_USER_LABEL : expectedEmail),
          email: expectedEmail,
          accountType: isMaster ? "master" : "expert",
          tag: matched?.tag || (isMaster ? MASTER_USER_LABEL : EXPERT_DEFAULT_TAG)
        }, cleanUrl, listingId);

        if (switchAttempt?.switched) {
          await waitForTabComplete(newTab.id, (u) => u.includes("app.pricelabs.co") && !u.includes("pl_experts_dashboard"), 20000);
          result = await runPageScript(newTab.id, NEIGHBORHOOD_SCRIPTS, "activateNeighborhoodDataTab", []);
        }
      }
    } catch (err) {
      console.error("[Synchronest] Neighborhood duplicate failed:", err);
      await showTabScriptError(
        newTab.id,
        NEIGHBORHOOD_SCRIPTS,
        "activateNeighborhoodDataTab",
        [],
        `Could not open Neighborhood Data automatically: ${err?.message || "Unexpected error"}.`
      );
    } finally {
      await unmarkTabHandled(newTab.id);
    }
  })();

  return { handled: true, tabId: newTab.id };
}
