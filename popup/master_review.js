/**
 * Master Client Name Candidate Review & Legacy Tag Cleanup Controller
 *
 * Renders unscreened Master tags queued by `bg/roster.js` inside `#master-review-card`,
 * preserving manual checkbox toggles across re-renders via `selectedCandidateKeys` and
 * letting operators commit real client names while permanently adding non-clients to
 * `ignoredMasterTags`. Also surfaces `#master-cleanup-banner` if legacy junk Master rows exist.
 */

import { escapeHtml } from "./dom.js";

/** Mounts Master candidate review and legacy cleanup banner handlers. */
export function createMasterReview(ctx) {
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

  const selectedCandidateKeys = new Set();
  const knownCandidateKeys = new Set();

  function syncCandidateSelectionState() {
    const pending = ctx.getPendingCandidates();
    const activeKeys = new Set(pending.map((c) => c.tag.trim().toLowerCase()));
    for (const k of Array.from(selectedCandidateKeys)) if (!activeKeys.has(k)) selectedCandidateKeys.delete(k);
    for (const k of Array.from(knownCandidateKeys)) if (!activeKeys.has(k)) knownCandidateKeys.delete(k);
    for (const item of pending) {
      const k = item.tag.trim().toLowerCase();
      if (!knownCandidateKeys.has(k)) {
        knownCandidateKeys.add(k);
        if (item.confidence === "likely") selectedCandidateKeys.add(k);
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
    const pending = ctx.getPendingCandidates();
    if (pending.length === 0) {
      masterReviewCard.classList.add("hidden");
      candidatesGrid.innerHTML = "";
      return;
    }

    masterReviewCard.classList.remove("hidden");
    masterReviewCount.textContent = pending.length;

    const query = (candidateSearch.value || "").trim().toLowerCase();
    const visible = query ? pending.filter((c) => c.tag.toLowerCase().includes(query)) : pending;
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

  /** Queries background `audit_master_tags` to reveal legacy junk-tag cleanup actions only when needed. */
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
    ctx.getPendingCandidates().forEach((c) => {
      if (c.confidence === "likely") selectedCandidateKeys.add(c.tag.trim().toLowerCase());
    });
    renderMasterCandidates();
  });
  btnCandAll.addEventListener("click", () => {
    ctx.getPendingCandidates().forEach((c) => selectedCandidateKeys.add(c.tag.trim().toLowerCase()));
    renderMasterCandidates();
  });
  btnCandNone.addEventListener("click", () => {
    selectedCandidateKeys.clear();
    renderMasterCandidates();
  });

  const sendMasterAction = (payload, buttons, onSuccess) => {
    buttons.forEach((b) => { if (b) b.disabled = true; });
    chrome.runtime.sendMessage(payload, (res) => {
      buttons.forEach((b) => { if (b) b.disabled = false; });
      if (chrome.runtime.lastError || !res?.success) {
        ctx.showStatus("Action failed: " + (chrome.runtime.lastError?.message || res?.message || "Unknown error"), "error");
        return;
      }
      onSuccess(res);
    });
  };

  btnCommitCandidates.addEventListener("click", () => {
    const approvedTags = [];
    const rejectedTags = [];
    ctx.getPendingCandidates().forEach((c) => {
      if (selectedCandidateKeys.has(c.tag.trim().toLowerCase())) approvedTags.push(c.tag);
      else rejectedTags.push(c.tag);
    });
    sendMasterAction(
      { action: "approve_master_candidates", approvedTags, rejectedTags },
      [btnCommitCandidates, btnIgnoreAllCandidates],
      (res) => {
        candidateSearch.value = "";
        if (res.addedCount > 0) ctx.resetClientsPage();
        ctx.showStatus(`Added ${res.addedCount} Master client(s); permanently ignored ${res.rejectedCount} non-client tag(s).`, "success", 7000);
        ctx.reload();
      }
    );
  });

  btnIgnoreAllCandidates.addEventListener("click", () => {
    const rejectedTags = ctx.getPendingCandidates().map((c) => c.tag);
    if (rejectedTags.length === 0) return;
    sendMasterAction(
      { action: "approve_master_candidates", approvedTags: [], rejectedTags },
      [btnCommitCandidates, btnIgnoreAllCandidates],
      (res) => {
        candidateSearch.value = "";
        ctx.showStatus(`Ignored ${res.rejectedCount} candidate tag(s).`, "info", 5000);
        ctx.reload();
      }
    );
  });

  btnStripRejectTags.addEventListener("click", () => {
    sendMasterAction(
      { action: "cleanup_master_list", mode: "strip_rejects" },
      [btnStripRejectTags, btnRescreenAutoTags],
      (res) => {
        ctx.showStatus(`Removed ${res.removedCount} property/code tag(s). Your real clients remain safe.`, "success", 7000);
        ctx.reload();
      }
    );
  });

  btnRescreenAutoTags.addEventListener("click", () => {
    sendMasterAction(
      { action: "cleanup_master_list", mode: "rescreen_auto" },
      [btnStripRejectTags, btnRescreenAutoTags],
      (res) => {
        knownCandidateKeys.clear();
        selectedCandidateKeys.clear();
        ctx.showStatus(`Moved ${res.movedToReviewCount} name candidate(s) to Review above and removed property/code tags.`, "info", 8000);
        ctx.reload();
      }
    );
  });

  return { renderMasterCandidates, refreshMasterCleanupBanner };
}
