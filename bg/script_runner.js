/**
 * Chrome Tab Navigation, Script Injection & Timeout Retry Utilities
 *
 * Used by background workers (`background.js`, `bg/desk_router.js`,
 * `bg/pricelabs_tabs.js`, `bg/roster.js`) to inject helper scripts into tabs,
 * invoke entrypoints on `globalThis.__synch`, wait for navigations cleanly via
 * `tabs.onUpdated`, and present a dismissible Retry overlay if loading stalls.
 */

/** Injects one or more extension script files into `tabId`. */
export async function injectFiles(tabId, files) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files
  });
}

/** Injects `files` and invokes `globalThis.__synch[fnName](...args)` inside `tabId`. */
export async function runPageScript(tabId, files, fnName, args = []) {
  await injectFiles(tabId, files);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (name, callArgs) => {
      const fn = globalThis.__synch?.[name];
      if (typeof fn !== "function") {
        throw new Error(`Missing page script entry: ${name}`);
      }
      return fn(...callArgs);
    },
    args: [fnName, args]
  });
  return result;
}

/** Displays a dismissible Retry error banner on `tabId` if automated loading failed or timed out. */
export async function showTabScriptError(tabId, files, fnName, args, message) {
  try {
    await injectFiles(tabId, files);
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (name, callArgs, errMsg) => {
        const ns = (globalThis.__synch = globalThis.__synch || {});
        const createOverlay = ns.dom?.createOverlay;
        const fn = ns[name];
        if (typeof createOverlay !== "function") return;
        const { setStatus } = createOverlay({
          id: "synch-timeout-overlay",
          title: "Synchronest · Attention",
          initialMsg: errMsg,
          dismissible: true,
          onRetry: typeof fn === "function" ? () => fn(...callArgs) : null
        });
        setStatus(errMsg, true);
      },
      args: [fnName, args, message]
    });
  } catch (_) {}
}

/** Resolves once `tabId` completes navigation and matches `urlPredicate`. */
export function waitForTabComplete(tabId, urlPredicate, timeoutMs = 25000) {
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
      if (chrome.runtime.lastError || !tab) return;
      if (!settled && tab.status === "complete" && (!urlPredicate || urlPredicate(tab.url || ""))) {
        settled = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(tab);
      }
    });
  });
}

/** Schedules `fnName` execution when `tabId` finishes loading, surfacing Retry on timeout/error. */
export function scheduleTabScript(tabId, files, fnName, args = []) {
  let executed = false;
  let expireTimer = null;
  let fallbackTimer = null;

  const cleanup = () => {
    chrome.tabs.onUpdated.removeListener(listener);
    clearTimeout(expireTimer);
    clearTimeout(fallbackTimer);
  };

  const run = () => {
    if (executed) return;
    executed = true;
    cleanup();
    runPageScript(tabId, files, fnName, args).catch((err) => {
      console.error(`[Synchronest] ${fnName} failed:`, err);
      showTabScriptError(tabId, files, fnName, args, `Automation failed: ${err?.message || "Unexpected error"}.`);
    });
  };

  const listener = (updatedId, changeInfo) => {
    if (updatedId === tabId && changeInfo.status === "complete") {
      run();
    }
  };

  chrome.tabs.onUpdated.addListener(listener);

  expireTimer = setTimeout(() => {
    if (executed) return;
    cleanup();
    showTabScriptError(
      tabId,
      files,
      fnName,
      args,
      "Page took too long to finish loading. Click Retry once ready."
    );
  }, 35000);
  expireTimer?.unref?.();

  fallbackTimer = setTimeout(() => {
    if (executed) return;
    chrome.tabs.get(tabId, (t) => {
      if (chrome.runtime.lastError || !t) return;
      if (t.status === "complete" && !executed) run();
    });
  }, 1800);
}
