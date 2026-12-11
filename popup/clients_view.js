/**
 * Clients Directory View Controller (`#view-clients`)
 *
 * Manages the full paginated client directory table (50 rows per page), filter
 * pills (`All`, `My Clients`, `New / UPD`, `Expert`, `Master`), sync summary
 * popover + `Update Clients` trigger, `default_clients.json` export, inline row
 * delete confirmation, and shared Add/Edit client form with persistent `formDraft`.
 */

import { storageGet, storageSet, storageRemove } from "../shared/clients.js";
import { ICONS, escapeHtml, formatRelativeDate } from "./dom.js";

/** Mounts Clients Directory controls, form persistence, and table rendering. */
export function createClientsView(ctx) {
  const btnSyncClients = document.getElementById("btn-sync-clients");
  const btnSyncInfo = document.getElementById("btn-sync-info");
  const btnExportClients = document.getElementById("btn-export-clients");
  const btnShowAddForm = document.getElementById("btn-show-add-form");
  const btnQuickAddClient = document.getElementById("btn-quick-add-client");
  const syncSummaryTitle = document.getElementById("sync-summary-title");
  const syncSummaryStats = document.getElementById("sync-summary-stats");
  const syncSummaryDetails = document.getElementById("sync-summary-details");
  const syncSummaryDetailsLabel = document.getElementById("sync-summary-details-label");
  const syncSummaryChips = document.getElementById("sync-summary-chips");
  const btnClearSyncBadges = document.getElementById("btn-clear-sync-badges");
  const clientsSearch = document.getElementById("clients-search");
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

  const clientForm = document.getElementById("client-form");
  const formTitle = document.getElementById("form-title");
  const draftIndicator = document.getElementById("draft-indicator");
  const formClientId = document.getElementById("form-client-id");
  const inputClientName = document.getElementById("input-client-name");
  const inputClientEmail = document.getElementById("input-client-email");
  const btnCancelForm = document.getElementById("btn-cancel-form");
  const btnCancelForm2 = document.getElementById("btn-cancel-form-2");

  let activeClientsFilter = "all";
  let currentPage = 1;
  const pageSize = 50;

  function setSyncButtonState(isSyncing) {
    btnSyncClients.disabled = isSyncing;
    btnSyncClients.innerHTML = `${ICONS.refresh}<span>${isSyncing ? "Syncing..." : "Update Clients"}</span>`;
  }

  function syncFilterControlsUI() {
    filterPills.forEach((p) => p.classList.toggle("active", p.dataset.filter === activeClientsFilter));
  }

  /** Refreshes count pills and the Sync Info popover summary/chips from current roster state. */
  function updateChangedBadgesUI() {
    const list = ctx.getClients();
    const changed = list.filter((c) => c.syncStatus === "new" || c.syncStatus === "updated");
    const newCount = list.filter((c) => c.syncStatus === "new").length;
    const updCount = list.filter((c) => c.syncStatus === "updated").length;
    const expertCount = list.filter((c) => c.accountType === "expert").length;
    const masterCount = list.filter((c) => c.accountType === "master").length;
    const myCount = list.filter((c) => ctx.isMyClient(c)).length;

    pillAllCount.textContent = list.length;
    pillMyCount.textContent = myCount;
    pillChangedCount.textContent = changed.length;
    pillExpertCount.textContent = expertCount;
    pillMasterCount.textContent = masterCount;

    if ((activeClientsFilter === "new" && newCount === 0) || (activeClientsFilter === "updated" && updCount === 0)) {
      activeClientsFilter = "all";
    }
    syncFilterControlsUI();

    const lastSyncSummary = ctx.getLastSyncSummary();
    const pendingCandidates = ctx.getPendingCandidates();
    btnSyncInfo.classList.toggle("has-changes", changed.length > 0);

    if (lastSyncSummary || changed.length > 0) {
      const timeLabel = lastSyncSummary?.timestamp ? ` (${formatRelativeDate(lastSyncSummary.timestamp)})` : "";
      syncSummaryTitle.textContent = `Team Client Roster${timeLabel}`;

      const statsParts = [];
      if (lastSyncSummary) {
        statsParts.push(`Scanned ${lastSyncSummary.expertTotal} Experts + ${lastSyncSummary.masterTotal} Master tags`);
        if (lastSyncSummary.removedCount > 0) statsParts.push(`${lastSyncSummary.removedCount} stale removed`);
        if (lastSyncSummary.filteredOutCount > 0) statsParts.push(`${lastSyncSummary.filteredOutCount} property/code tags skipped`);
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
          chip.innerHTML = `<span class="chip-tag">${c.syncStatus === "new" ? "NEW" : "UPD"}</span><span>${escapeHtml(c.name)}</span>`;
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

  function getSortedClientsForDisplay(list) {
    const rank = (c) => (c.syncStatus === "new" ? 0 : c.syncStatus === "updated" ? 1 : 2);
    return [...list].sort((a, b) => {
      const diff = rank(a) - rank(b);
      return diff !== 0 ? diff : (a.name || "").localeCompare(b.name || "");
    });
  }

  /** Filters, sorts (`new` -> `updated` -> A–Z), paginates (50/page), and renders table rows with inline delete confirm. */
  function renderClientsList() {
    clientsTableBody.innerHTML = "";
    const list = ctx.getClients();
    const query = (clientsSearch.value || "").trim().toLowerCase();
    const filtered = getSortedClientsForDisplay(list).filter((c) => {
      if (activeClientsFilter === "my" && !ctx.isMyClient(c)) return false;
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
      const msg = list.length === 0
        ? `No clients saved yet.<br>Click <strong>"Update Clients"</strong> above to pull all clients from PriceLabs.`
        : activeClientsFilter === "my"
          ? `No clients saved in <strong>My Clients</strong> yet.<br>Switch to <strong>All</strong> and click <strong>"+ My Client"</strong> on any client you manage regularly.`
          : `No matching clients in this filter.`;
      clientsEmptyState.innerHTML = `${ICONS.users}<p>${msg}</p>`;
      return;
    }

    clientsTable.classList.remove("hidden");
    clientsEmptyState.classList.add("hidden");

    const effectiveSize = pageSize;
    const totalPages = Math.max(1, Math.ceil(filtered.length / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * effectiveSize;
    const endIdx = Math.min(filtered.length, startIdx + effectiveSize);
    const frag = document.createDocumentFragment();

    filtered.slice(startIdx, endIdx).forEach((client) => {
      const tr = document.createElement("tr");
      const isExpert = client.accountType === "expert";
      tr.classList.add(isExpert ? "is-expert-row" : "is-master-row");
      if (client.syncStatus === "new") tr.classList.add("is-new");
      else if (client.syncStatus === "updated") tr.classList.add("is-updated");

      const syncBadgeHtml = client.syncStatus === "new"
        ? `<span class="badge badge-new">NEW</span>`
        : client.syncStatus === "updated" ? `<span class="badge badge-updated">UPDATED</span>` : "";
      const pinned = ctx.isMyClient(client);

      tr.innerHTML = `
        <th scope="row" class="cell-name">
          <div class="cell-name-inner">
            <span class="client-name-text">${escapeHtml(client.name)}</span>
            ${syncBadgeHtml}
          </div>
        </th>
        <td class="cell-type"><span class="badge ${isExpert ? "badge-expert" : "badge-master"}">${isExpert ? "Expert" : "Master"}</span></td>
        <td class="cell-account">${escapeHtml(isExpert ? (client.email || "No email set") : "admin@synchronest.com")}</td>
        <td class="cell-tag"><span class="tag-chip">${escapeHtml(isExpert ? "Synchronest" : (client.tag || client.name))}</span></td>
        <td class="cell-actions">
          <div class="row-actions">
            <button type="button" class="btn-pin-client btn-row-pin" aria-pressed="${pinned ? "true" : "false"}" title="${pinned ? "Remove from My Clients" : "Save to My Clients"}">${pinned ? "My Client &#10003;" : "+ My Client"}</button>
            <button type="button" class="btn-icon-action btn-edit" aria-label="Edit ${escapeHtml(client.name)}" title="Edit Client">${ICONS.edit}</button>
            <button type="button" class="btn-icon-action btn-delete" aria-label="Delete ${escapeHtml(client.name)}" title="Delete Client">${ICONS.trash}</button>
            <div class="row-delete-confirm hidden" role="group" aria-label="Confirm delete ${escapeHtml(client.name)}">
              <button type="button" class="btn-delete-confirm">Delete</button>
              <button type="button" class="btn-delete-cancel">Cancel</button>
            </div>
          </div>
        </td>
      `;

      const rowPinBtn = tr.querySelector(".btn-row-pin");
      const editBtn = tr.querySelector(".btn-edit");
      const deleteBtn = tr.querySelector(".btn-delete");
      const confirmGroup = tr.querySelector(".row-delete-confirm");
      const confirmBtn = tr.querySelector(".btn-delete-confirm");
      const cancelBtn = tr.querySelector(".btn-delete-cancel");

      const setConfirmMode = (showConfirm) => {
        [rowPinBtn, editBtn, deleteBtn].forEach((b) => b.classList.toggle("hidden", showConfirm));
        confirmGroup.classList.toggle("hidden", !showConfirm);
      };

      rowPinBtn.addEventListener("click", () => ctx.toggleMyClient(client));
      editBtn.addEventListener("click", () => openEditClientForm(client.id));
      deleteBtn.addEventListener("click", () => {
        setConfirmMode(true);
        cancelBtn.focus();
      });
      cancelBtn.addEventListener("click", () => {
        setConfirmMode(false);
        deleteBtn.focus();
      });
      confirmBtn.addEventListener("click", () => ctx.deleteClient(client.id));
      frag.appendChild(tr);
    });

    clientsTableBody.appendChild(frag);
    clientsPagination.classList.remove("hidden");
    if (filtered.length > effectiveSize || totalPages > 1) {
      paginationInfo.textContent = `Showing ${startIdx + 1}–${endIdx} of ${filtered.length} clients (Page ${currentPage} of ${totalPages})`;
      btnPrevPage.disabled = currentPage <= 1;
      btnNextPage.disabled = currentPage >= totalPages;
    } else {
      paginationInfo.textContent = `Showing all ${filtered.length} matching clients`;
      btnPrevPage.disabled = true;
      btnNextPage.disabled = true;
    }
  }

  /** Persists open form field inputs to `formDraft` so closing the popup never loses typed data. */
  function saveDraftNow() {
    const isFormOpen = !clientForm.classList.contains("hidden");
    const draft = {
      isFormOpen,
      activeTab: ctx.getActiveTab(),
      clientId: formClientId.value || "",
      name: inputClientName.value || "",
      accountType: document.querySelector('input[name="accountType"]:checked')?.value || "expert",
      email: inputClientEmail.value || ""
    };
    storageSet({ formDraft: draft }).then(() => {
      if (isFormOpen && (draft.name || draft.email)) {
        draftIndicator.textContent = "Draft Saved";
        draftIndicator.classList.remove("hidden");
      }
    }).catch(() => {});
  }

  function clearDraft() {
    storageRemove(["formDraft"]).then(() => draftIndicator.classList.add("hidden")).catch(() => {});
  }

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

  function openEditClientForm(id) {
    const client = ctx.getClients().find((c) => c.id === id);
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

  function closeForm() {
    clientForm.classList.add("hidden");
    clientForm.reset();
    formClientId.value = "";
    clearDraft();
  }

  function restoreFormDraft(draft) {
    if (!draft?.isFormOpen) return;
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

  [inputClientName, inputClientEmail].forEach((el) => el.addEventListener("input", saveDraftNow));
  document.querySelectorAll('input[name="accountType"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      if (radio.value === "master" && radio.checked && !inputClientEmail.value.trim()) {
        inputClientEmail.value = "admin@synchronest.com";
      }
      saveDraftNow();
    });
  });

  filterPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      activeClientsFilter = pill.dataset.filter;
      syncFilterControlsUI();
      currentPage = 1;
      renderClientsList();
    });
  });

  clientsSearch.addEventListener("input", () => { currentPage = 1; renderClientsList(); });
  btnPrevPage.addEventListener("click", () => {
    if (currentPage > 1) { currentPage--; renderClientsList(); clientsListContainer.scrollTop = 0; }
  });
  btnNextPage.addEventListener("click", () => {
    currentPage++;
    renderClientsList();
    clientsListContainer.scrollTop = 0;
  });

  btnSyncClients.addEventListener("click", () => {
    setSyncButtonState(true);
    ctx.showStatus("Opening Synchronest Sync & PriceLabs...", "info", 0);
    chrome.runtime.sendMessage({ action: "sync_clients" }, (response) => {
      setSyncButtonState(false);
      if (chrome.runtime.lastError) {
        ctx.showStatus("Sync error: " + chrome.runtime.lastError.message, "error", 8000);
        return;
      }
      if (response?.success) {
        const s = response.summary;
        const candNote = s.masterCandidatesCount > 0 ? ` ${s.masterCandidatesCount} Master name(s) awaiting review.` : "";
        const syncParts = [];
        if (s.addedCount > 0) syncParts.push(`+${s.addedCount} added`);
        if (s.updatedCount > 0) syncParts.push(`${s.updatedCount} updated`);
        if (s.removedCount > 0) syncParts.push(`${s.removedCount} stale removed`);
        const msg = syncParts.length > 0 ? `Sync complete: ${syncParts.join(", ")}.${candNote}` : `Sync complete (${s.totalClients} saved clients).${candNote}`;
        if (s.addedCount > 0 || s.updatedCount > 0) currentPage = 1;
        ctx.showStatus(msg, "success", 7500);
        ctx.reload();
      } else {
        ctx.showStatus(response?.message || "Sync failed. Ensure you are logged into PriceLabs.", "error", 9000);
      }
    });
  });

  btnClearSyncBadges.addEventListener("click", () => {
    const cleaned = ctx.getClients().map((c) => {
      if (!c.syncStatus) return c;
      const copy = { ...c };
      delete copy.syncStatus;
      return copy;
    });
    if (activeClientsFilter === "changed" || activeClientsFilter === "new" || activeClientsFilter === "updated") {
      activeClientsFilter = "all";
    }
    ctx.setClientsAndSave(cleaned, () => ctx.showStatus("Cleared New/Updated highlights.", "info", 2500));
  });

  btnExportClients.addEventListener("click", () => {
    const list = ctx.getClients();
    if (list.length === 0) {
      ctx.showStatus("No clients to export yet. Run 'Update Clients' first.", "error");
      return;
    }
    const cleanRoster = list.map((c) => ({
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
    ctx.showStatus(`Exported ${cleanRoster.length} clients to default_clients.json! Drop it into the extension folder to pre-load for your team.`, "success", 7000);
  });

  btnShowAddForm.addEventListener("click", openAddClientForm);
  btnQuickAddClient.addEventListener("click", openAddClientForm);
  btnCancelForm.addEventListener("click", closeForm);
  btnCancelForm2.addEventListener("click", closeForm);

  clientForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = inputClientName.value.trim();
    if (!name) { ctx.showStatus("Client name is required", "error"); return; }

    const accountType = document.querySelector('input[name="accountType"]:checked').value;
    const email = accountType === "master" ? "admin@synchronest.com" : inputClientEmail.value.trim();
    const tag = accountType === "master" ? name : "Synchronest";
    const existingId = formClientId.value;
    const now = new Date().toISOString();
    const list = [...ctx.getClients()];
    let targetExistingDupId = null;

    if (existingId) {
      const index = list.findIndex((c) => c.id === existingId);
      if (index !== -1) {
        const oldKey = ctx.getClientKey(list[index]);
        list[index] = {
          ...list[index],
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master" ? true : list[index].screened,
          syncStatus: list[index].syncStatus === "new" ? "new" : "updated",
          updatedAt: now
        };
        ctx.migrateMyClientKey(oldKey, ctx.getClientKey(list[index]));
        ctx.showStatus(`Updated client: ${name}`, "success");
      }
    } else {
      const candKey = ctx.getClientKey({ name, accountType, email, tag });
      const dupIdx = candKey ? list.findIndex((c) => ctx.getClientKey(c) === candKey) : -1;
      if (dupIdx !== -1) {
        list[dupIdx] = {
          ...list[dupIdx],
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master" ? true : list[dupIdx].screened,
          updatedAt: now
        };
        targetExistingDupId = list[dupIdx].id;
        ctx.showStatus(`Client "${name}" already exists — updated existing entry.`, "info", 4500);
      } else {
        list.push({
          id: "client_" + Date.now(),
          name,
          accountType,
          email,
          tag,
          screened: accountType === "master",
          syncStatus: "new",
          createdAt: now
        });
        ctx.showStatus(`Added client: ${name}`, "success");
      }
      if (candKey) {
        storageGet(["removedClientKeys"]).then((res) => {
          const updated = Array.isArray(res?.removedClientKeys) ? res.removedClientKeys.filter((k) => k !== candKey) : [];
          return storageSet({ removedClientKeys: updated });
        }).catch(() => {});
      }
    }

    ctx.setClientsAndSave(list, () => {
      clearDraft();
      clientForm.classList.add("hidden");
      clientForm.reset();
      formClientId.value = "";
      const targetId = existingId || targetExistingDupId || list[list.length - 1]?.id || null;
      ctx.reload(targetId);
    });
  });

  return {
    clientForm,
    clientsSearch,
    setSyncButtonState,
    updateChangedBadgesUI,
    renderClientsList,
    saveDraftNow,
    restoreFormDraft,
    resetPage: () => { currentPage = 1; }
  };
}
