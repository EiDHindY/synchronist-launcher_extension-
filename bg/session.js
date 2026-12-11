/**
 * Ephemeral MV3 Service-Worker Session Store
 *
 * Because MV3 service workers unload after ~30s of inactivity, keeping session
 * state purely in module-level variables would lose active tab mappings mid-flow.
 * All reads and writes hydrate/persist against `chrome.storage.session` under a
 * single JSON object (`synchSessionState`), with short TTL guards for stale entries.
 */

const SESSION_KEY = "synchSessionState";
const SYNC_LOCK_MAX_MS = 180000;

const state = {
  deskTabClients: {},
  tabExpectedAccounts: {},
  recentDeskContexts: [],
  handledDeskListingTabs: [],
  lastKnownPriceLabsEmail: "",
  syncStartedAt: 0
};

let hydrated = false;
let hydratePromise = null;

/** Hydrates in-memory `state` once per service worker wake cycle. */
async function ensureHydrated() {
  if (hydrated) return;
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        if (chrome.storage?.session?.get) {
          const res = await chrome.storage.session.get([SESSION_KEY]);
          const saved = res?.[SESSION_KEY];
          if (saved && typeof saved === "object") {
            state.deskTabClients = saved.deskTabClients || {};
            state.tabExpectedAccounts = saved.tabExpectedAccounts || {};
            state.recentDeskContexts = Array.isArray(saved.recentDeskContexts) ? saved.recentDeskContexts : [];
            state.handledDeskListingTabs = Array.isArray(saved.handledDeskListingTabs) ? saved.handledDeskListingTabs : [];
            state.lastKnownPriceLabsEmail = saved.lastKnownPriceLabsEmail || "";
            state.syncStartedAt = saved.syncStartedAt || 0;
          }
        }
      } catch (_) {}
      hydrated = true;
    })();
  }
  return hydratePromise;
}

/** Persists updated session state back to `chrome.storage.session`. */
async function persist() {
  try {
    if (chrome.storage?.session?.set) {
      await chrome.storage.session.set({ [SESSION_KEY]: state });
    }
  } catch (_) {}
}

export async function getDeskTabClient(tabId) {
  await ensureHydrated();
  return tabId ? (state.deskTabClients[String(tabId)] || null) : null;
}

export async function setDeskTabClient(tabId, client) {
  await ensureHydrated();
  if (!tabId) return;
  state.deskTabClients[String(tabId)] = client;
  await persist();
}

export async function getExpectedTabAccount(tabId, openerTabId) {
  await ensureHydrated();
  const now = Date.now();
  const fromSelf = tabId ? state.tabExpectedAccounts[String(tabId)] : null;
  if (fromSelf && (now - fromSelf.timestamp) < 30000) {
    return { expected: fromSelf, fromSelf: true };
  }
  const fromOpener = openerTabId ? state.tabExpectedAccounts[String(openerTabId)] : null;
  if (fromOpener && (now - fromOpener.timestamp) < 30000) {
    return { expected: fromOpener, fromSelf: false };
  }
  return { expected: null, fromSelf: false };
}

export async function setExpectedTabAccount(tabId, email) {
  await ensureHydrated();
  if (!tabId || !email) return;
  state.tabExpectedAccounts[String(tabId)] = { email: String(email).trim().toLowerCase(), timestamp: Date.now() };
  await persist();
}

export async function clearExpectedTabAccount(tabId) {
  await ensureHydrated();
  if (!tabId) return;
  if (state.tabExpectedAccounts[String(tabId)]) {
    delete state.tabExpectedAccounts[String(tabId)];
    await persist();
  }
}

export async function pushDeskContext(payload, senderTabId) {
  await ensureHydrated();
  state.recentDeskContexts.unshift({
    ...payload,
    senderTabId: senderTabId || null,
    timestamp: Date.now()
  });
  if (state.recentDeskContexts.length > 20) state.recentDeskContexts.length = 20;
  await persist();
}

export async function findMatchingDeskContext({ snAccountId, listingId }) {
  await ensureHydrated();
  const now = Date.now();
  return state.recentDeskContexts.find(
    (c) => (now - c.timestamp) < 20000 && ((snAccountId && c.snAccountId === snAccountId) || (listingId && c.listingId === listingId))
  ) || null;
}

export async function isTabHandled(tabId) {
  await ensureHydrated();
  return state.handledDeskListingTabs.includes(tabId);
}

export async function markTabHandled(tabId) {
  await ensureHydrated();
  if (!state.handledDeskListingTabs.includes(tabId)) {
    state.handledDeskListingTabs.push(tabId);
    await persist();
  }
}

export async function unmarkTabHandled(tabId) {
  await ensureHydrated();
  const next = state.handledDeskListingTabs.filter((id) => id !== tabId);
  if (next.length !== state.handledDeskListingTabs.length) {
    state.handledDeskListingTabs = next;
    await persist();
  }
}

export async function getLastKnownPriceLabsEmail() {
  await ensureHydrated();
  return state.lastKnownPriceLabsEmail || "";
}

export async function setLastKnownPriceLabsEmail(email) {
  await ensureHydrated();
  if (!email) return;
  state.lastKnownPriceLabsEmail = String(email).trim().toLowerCase();
  await persist();
}

/** Acquires an exclusive client-sync lock (expires automatically after 3 minutes). */
export async function acquireSyncLock() {
  await ensureHydrated();
  const now = Date.now();
  if (state.syncStartedAt && (now - state.syncStartedAt) < SYNC_LOCK_MAX_MS) {
    return false;
  }
  state.syncStartedAt = now;
  await persist();
  return true;
}

/** Releases the client-sync lock once sync finishes or errors out. */
export async function releaseSyncLock() {
  await ensureHydrated();
  state.syncStartedAt = 0;
  await persist();
}

/** Prunes tab-scoped metadata when a tracked tab closes so session state stays bounded. */
export async function cleanupClosedTab(tabId) {
  await ensureHydrated();
  let dirty = false;
  const key = String(tabId);
  if (state.deskTabClients[key]) { delete state.deskTabClients[key]; dirty = true; }
  if (state.tabExpectedAccounts[key]) { delete state.tabExpectedAccounts[key]; dirty = true; }
  const nextHandled = state.handledDeskListingTabs.filter((id) => id !== tabId);
  if (nextHandled.length !== state.handledDeskListingTabs.length) {
    state.handledDeskListingTabs = nextHandled;
    dirty = true;
  }
  if (dirty) await persist();
}
