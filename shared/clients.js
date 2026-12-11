/**
 * Shared client model constants, deduplication helpers, Master tag classifier,
 * feature-flag storage keys, and async `chrome.storage.local` Promise wrappers.
 *
 * Imported by both the popup UI (`popup/*.js`) and the MV3 background service
 * worker modules (`background.js`, `bg/*.js`). Must remain free of DOM APIs
 * because MV3 service workers do not have `window` or `document`.
 */

export const MASTER_ACCOUNT_EMAIL = "admin@synchronest.com";
export const MASTER_USER_LABEL = "Synchronest";
export const EXPERT_DEFAULT_TAG = "Synchronest";
export const REPORT_BUILDER_URL = "https://app.pricelabs.co/report-builder/pl-expert/15045";
export const PACING_DESK_URL = "https://desk.synchronest.com/";

/**
 * Canonical `chrome.storage.local` keys for toggleable extension features shown in
 * the popup's Features tab. All features default to enabled (`!== false`).
 */
export const FEATURE_KEYS = {
  deskAutoSwitch: "deskAutoSwitchEnabled",
  neighborhoodDuplicate: "neighborhoodDuplicateEnabled"
};

/**
 * Returns the canonical deduplication key for a client record:
 * - Master accounts key off their PriceLabs filter tag (`master:<tag>`).
 * - Expert accounts key off their PriceLabs login email (`expert_email:<email>`),
 *   falling back to name only when no email is stored yet.
 *
 * @param {object|null|undefined} client
 * @returns {string}
 */
export function normalizeClientKey(client) {
  if (!client) return "";
  if (client.accountType === "master") {
    return "master:" + (client.tag || client.name || "").trim().toLowerCase();
  }
  const email = (client.email || "").trim().toLowerCase();
  if (email) return "expert_email:" + email;
  return "expert_name:" + (client.name || "").trim().toLowerCase();
}

/**
 * Removes duplicate entries from a client array using `normalizeClientKey`,
 * merging richer metadata (`name`, `email`, `tag`, `screened`) onto the
 * preserved record without clobbering `"updated"` status with `"new"`.
 *
 * @param {Array<object>} list
 * @returns {{ deduped: Array<object>, removedCount: number }}
 */
export function dedupeClientsList(list) {
  const seen = new Map();
  const result = [];
  let removedCount = 0;

  for (const c of list) {
    if (!c || !c.name) continue;
    const key = normalizeClientKey(c);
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

/**
 * Classifies a Master account PriceLabs tag to separate real Client Names from
 * property codes, addresses, PMS IDs, and internal system tags:
 * - `"reject"`: obvious listing code, street address, unit tag, digit tag, or system word
 * - `"likely"`: high-confidence full client name (pre-checked during candidate review)
 * - `"review"`: ambiguous alphabetic tag (shown unchecked for manual confirmation)
 *
 * @param {string} rawTag
 * @returns {"reject"|"likely"|"review"}
 */
export function classifyMasterTag(rawTag) {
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

  // Reject tags starting with non-letters, containing digits, code delimiters, or "City, ST" formats
  if (/^[^a-zA-Z\u00C0-\u024F]/.test(tag)) return "reject";
  if (/\d/.test(tag)) return "reject";
  if (/[#|\[\]{}()\\\/]|--/.test(tag)) return "reject";
  if (/\s-\s|^[A-Z]{2,4}-|^.{1,4}\s+-/.test(tag)) return "reject";
  if (/,\s*[A-Z]{2}\b/.test(tag)) return "reject";

  const propertyWords = /\b(unit|apt|suite|ste|bldg|building|floor|room|bed|beds|br|ba|bath|villa|casa|condo|penthouse|loft|cabin|house|home|cottage|bungalow|duplex|townhome|studio|resort|club|tower|plaza|manor|estate|retreat|getaway|oasis|sanctuary|escape|haven|copy|listing|listings|property|properties|str|ltr|mtr|street|avenue|boulevard|road|drive|parkway|freeway|bayshore|broadway|downtown|beachfront|oceanfront|pool|hottub|tub|pet|pets|parking|wifi)\b/i;
  if (propertyWords.test(tag)) return "reject";

  const words = tag.split(/\s+/).filter(Boolean);
  if (words.length > 4) return "reject";

  const wordPattern = /^[a-zA-Z\u00C0-\u024F][a-zA-Z\u00C0-\u024F.'-]*,?$/;
  if (!words.every((w) => wordPattern.test(w))) return "reject";

  // Single words and business entities require human confirmation before saving
  if (words.length === 1) {
    return words[0].length < 4 ? "reject" : "review";
  }

  if (/\b(llc|inc|ltd|corp|co|group|holdings|properties|management|ventures|investments|partners|realty|hospitality|stays|rentals)\b/i.test(tag)) {
    return "review";
  }

  const hasProperCase = words.slice(0, 2).every((w) => /^[A-Z\u00C0-\u00DE]/.test(w));
  if (!hasProperCase || words.every((w) => w.length <= 2)) return "review";

  return "likely";
}

/**
 * Constructs a newly approved Master client entry mapped to `admin@synchronest.com`.
 *
 * @param {string} tagClean - Approved PriceLabs tag name
 * @param {string} now - ISO timestamp
 * @returns {object}
 */
export function buildMasterClientEntry(tagClean, now) {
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

/**
 * Strips `#sn-account=<id>` hash routing hints appended by Pacing Desk links
 * and extracts both `snAccountId` and PriceLabs `listings` query param.
 *
 * @param {string} rawUrl
 * @returns {{ cleanUrl: string, snAccountId: string, listingId: string }}
 */
export function stripSnAccountHash(rawUrl) {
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

/** Promise wrapper for `chrome.storage.local.get`. */
export function storageGet(keys) {
  return chrome.storage.local.get(keys);
}

/** Promise wrapper for `chrome.storage.local.set`. */
export function storageSet(obj) {
  return chrome.storage.local.set(obj);
}

/** Promise wrapper for `chrome.storage.local.remove`. */
export function storageRemove(keys) {
  return chrome.storage.local.remove(keys);
}

/**
 * Reads a boolean feature flag from `chrome.storage.local`, defaulting to `true`
 * whenever unset or storage is temporarily unavailable.
 *
 * @param {string} storageKey
 * @returns {Promise<boolean>}
 */
export async function isFeatureEnabled(storageKey) {
  try {
    const res = await storageGet([storageKey]);
    return res?.[storageKey] !== false;
  } catch (_) {
    return true;
  }
}
