// Synchronest Launcher & Operations Popup Script

document.addEventListener("DOMContentLoaded", () => {
  // Elements
  const btnLaunchBookmarks = document.getElementById("btn-launch-bookmarks");
  const tabTasksBtn = document.getElementById("tab-tasks-btn");
  const tabClientsBtn = document.getElementById("tab-clients-btn");
  const viewTasks = document.getElementById("view-tasks");
  const viewClients = document.getElementById("view-clients");
  const statusBanner = document.getElementById("status-banner");

  // Tasks View Elements
  const selectClient = document.getElementById("select-client");
  const selectedClientCard = document.getElementById("selected-client-card");
  const infoClientName = document.getElementById("info-client-name");
  const infoClientType = document.getElementById("info-client-type");
  const infoClientEmail = document.getElementById("info-client-email");
  const btnTaskLbd = document.getElementById("btn-task-lbd");
  const btnTaskPacing = document.getElementById("btn-task-pacing");

  // Clients View Elements
  const clientCountSpan = document.getElementById("client-count");
  const btnShowAddForm = document.getElementById("btn-show-add-form");
  const clientForm = document.getElementById("client-form");
  const formTitle = document.getElementById("form-title");
  const draftIndicator = document.getElementById("draft-indicator");
  const formClientId = document.getElementById("form-client-id");
  const inputClientName = document.getElementById("input-client-name");
  const inputClientEmail = document.getElementById("input-client-email");
  const btnCancelForm = document.getElementById("btn-cancel-form");
  const btnCancelForm2 = document.getElementById("btn-cancel-form-2");
  const clientsListContainer = document.getElementById("clients-list-container");

  let clients = [];
  let selectedClientId = null;

  // --- Status Banner Helper ---
  function showStatus(message, type = "info", durationMs = 4000) {
    statusBanner.textContent = message;
    statusBanner.className = `status-banner ${type}`;
    statusBanner.classList.remove("hidden");

    if (durationMs > 0) {
      setTimeout(() => {
        statusBanner.classList.add("hidden");
      }, durationMs);
    }
  }

  // --- Real-Time Form Draft Auto-Saving (3 fields: Name, Type, Email) ---
  function saveDraftNow() {
    const isFormOpen = !clientForm.classList.contains("hidden");
    const activeTab = tabClientsBtn.classList.contains("active") ? "clients" : "tasks";
    
    const draft = {
      isFormOpen,
      activeTab,
      clientId: formClientId.value || "",
      name: inputClientName.value || "",
      accountType: document.querySelector('input[name="accountType"]:checked')?.value || "expert",
      email: inputClientEmail.value || ""
    };

    chrome.storage.local.set({ formDraft: draft }, () => {
      if (isFormOpen && (draft.name || draft.email)) {
        draftIndicator.textContent = "● Draft Saved";
        draftIndicator.classList.remove("hidden");
      }
    });
  }

  function clearDraft() {
    chrome.storage.local.remove(["formDraft"], () => {
      draftIndicator.classList.add("hidden");
    });
  }

  // Bind real-time input listeners to fields
  [inputClientName, inputClientEmail].forEach((el) => {
    el.addEventListener("input", saveDraftNow);
  });

  document.querySelectorAll('input[name="accountType"]').forEach((radio) => {
    radio.addEventListener("change", saveDraftNow);
  });

  // --- Tab Navigation Switcher ---
  function switchTab(target) {
    if (target === "clients") {
      tabClientsBtn.classList.add("active");
      tabTasksBtn.classList.remove("active");
      viewClients.classList.add("active");
      viewTasks.classList.remove("active");
    } else {
      tabTasksBtn.classList.add("active");
      tabClientsBtn.classList.remove("active");
      viewTasks.classList.add("active");
      viewClients.classList.remove("active");
    }
    saveDraftNow();
  }

  tabTasksBtn.addEventListener("click", () => switchTab("tasks"));
  tabClientsBtn.addEventListener("click", () => switchTab("clients"));

  // --- Load Clients & Restore Draft from Storage ---
  function loadClientsAndDraft(preselectId = null) {
    chrome.storage.local.get(["clients", "formDraft"], (result) => {
      clients = Array.isArray(result.clients) ? result.clients : [];
      clientCountSpan.textContent = clients.length;
      renderClientDropdown(preselectId);
      renderClientsList();

      // Check if a form draft was saved previously
      if (result.formDraft) {
        const draft = result.formDraft;
        
        if (draft.activeTab === "clients" || draft.isFormOpen) {
          switchTab("clients");
        }

        if (draft.isFormOpen) {
          clientForm.classList.remove("hidden");
          formTitle.textContent = draft.clientId ? "Edit Client" : "Add New Client";
          formClientId.value = draft.clientId || "";
          inputClientName.value = draft.name || "";
          inputClientEmail.value = draft.email || "";

          const typeRadio = document.querySelector(`input[name="accountType"][value="${draft.accountType}"]`);
          if (typeRadio) typeRadio.checked = true;

          if (draft.name || draft.email) {
            draftIndicator.textContent = "● Draft Restored";
            draftIndicator.classList.remove("hidden");
          }
        }
      }
    });
  }

  // --- Save Clients to Storage ---
  function saveClientsToStorage(callback) {
    chrome.storage.local.set({ clients }, () => {
      clientCountSpan.textContent = clients.length;
      if (callback) callback();
    });
  }

  // --- Render Client Selector Dropdown ---
  function renderClientDropdown(preselectId = null) {
    selectClient.innerHTML = '<option value="">-- Choose a Client --</option>';

    clients.forEach((client) => {
      const option = document.createElement("option");
      option.value = client.id;
      const typeLabel = client.accountType === "expert" ? "Expert" : "Master";
      option.textContent = `${client.name} (${typeLabel})`;
      selectClient.appendChild(option);
    });

    if (preselectId && clients.some((c) => c.id === preselectId)) {
      selectClient.value = preselectId;
      onClientSelected(preselectId);
    } else if (selectedClientId && clients.some((c) => c.id === selectedClientId)) {
      selectClient.value = selectedClientId;
      onClientSelected(selectedClientId);
    } else {
      selectClient.value = "";
      onClientSelected("");
    }
  }

  // --- Render Client Cards in Management View ---
  function renderClientsList() {
    clientsListContainer.innerHTML = "";

    if (clients.length === 0) {
      clientsListContainer.innerHTML = `
        <div class="empty-state">
          <span>👥</span>
          <p>No clients saved yet.<br>Click "Add New Client" above to get started.</p>
        </div>
      `;
      return;
    }

    clients.forEach((client) => {
      const card = document.createElement("div");
      card.className = "client-card";

      const isExpert = client.accountType === "expert";
      const badgeClass = isExpert ? "badge-expert" : "badge-master";
      const badgeText = isExpert ? "Expert Linked" : "Master Account";

      card.innerHTML = `
        <div class="client-card-info">
          <div class="client-card-title">
            <strong>${escapeHtml(client.name)}</strong>
            <span class="badge ${badgeClass}">${badgeText}</span>
          </div>
          <div class="client-card-email">${escapeHtml(client.email || "No email set")}</div>
        </div>
        <div class="client-card-actions">
          <button class="btn-icon-action btn-edit" title="Edit Client" data-id="${client.id}">✏️</button>
          <button class="btn-icon-action btn-delete" title="Delete Client" data-id="${client.id}">🗑️</button>
        </div>
      `;

      // Edit Event
      card.querySelector(".btn-edit").addEventListener("click", () => {
        openEditClientForm(client.id);
      });

      // Delete Event
      card.querySelector(".btn-delete").addEventListener("click", () => {
        if (confirm(`Are you sure you want to delete client "${client.name}"?`)) {
          deleteClient(client.id);
        }
      });

      clientsListContainer.appendChild(card);
    });
  }

  // --- Helper: HTML Escaping ---
  function escapeHtml(str) {
    if (!str) return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // --- Handle Client Selection in Tasks View ---
  function onClientSelected(id) {
    selectedClientId = id || null;
    const client = clients.find((c) => c.id === id);

    if (client) {
      selectedClientCard.classList.remove("hidden");
      infoClientName.textContent = client.name;
      
      const isExpert = client.accountType === "expert";
      infoClientType.className = `badge ${isExpert ? "badge-expert" : "badge-master"}`;
      infoClientType.textContent = isExpert ? "Expert Linked" : "Master Account";

      infoClientEmail.textContent = client.email || "(not set)";

      btnTaskLbd.disabled = false;
      btnTaskPacing.disabled = false;
    } else {
      selectedClientCard.classList.add("hidden");
      btnTaskLbd.disabled = true;
      btnTaskPacing.disabled = true;
    }
  }

  selectClient.addEventListener("change", (e) => {
    onClientSelected(e.target.value);
  });

  // --- Form Controls (Add/Edit) ---
  btnShowAddForm.addEventListener("click", () => {
    formTitle.textContent = "Add New Client";
    formClientId.value = "";
    clientForm.reset();
    document.querySelector('input[name="accountType"][value="expert"]').checked = true;
    draftIndicator.classList.add("hidden");
    clientForm.classList.remove("hidden");
    saveDraftNow();
    inputClientName.focus();
  });

  const closeForm = () => {
    clientForm.classList.add("hidden");
    clientForm.reset();
    formClientId.value = "";
    clearDraft();
  };

  btnCancelForm.addEventListener("click", closeForm);
  btnCancelForm2.addEventListener("click", closeForm);

  function openEditClientForm(id) {
    const client = clients.find((c) => c.id === id);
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

  // --- Form Submission (Save Client) ---
  clientForm.addEventListener("submit", (e) => {
    e.preventDefault();

    const name = inputClientName.value.trim();
    if (!name) {
      showStatus("Client name is required", "error");
      return;
    }

    const accountType = document.querySelector('input[name="accountType"]:checked').value;
    const email = inputClientEmail.value.trim();
    const existingId = formClientId.value;

    if (existingId) {
      // Update existing
      const index = clients.findIndex((c) => c.id === existingId);
      if (index !== -1) {
        clients[index] = {
          ...clients[index],
          name,
          accountType,
          email,
          updatedAt: new Date().toISOString()
        };
        showStatus(`Updated client: ${name}`, "success");
      }
    } else {
      // Add new
      const newClient = {
        id: "client_" + Date.now(),
        name,
        accountType,
        email,
        createdAt: new Date().toISOString()
      };
      clients.push(newClient);
      showStatus(`Added client: ${name}`, "success");
    }

    saveClientsToStorage(() => {
      clearDraft();
      clientForm.classList.add("hidden");
      clientForm.reset();
      formClientId.value = "";
      const targetId = existingId || clients[clients.length - 1].id;
      loadClientsAndDraft(targetId);
    });
  });

  // --- Delete Client ---
  function deleteClient(id) {
    const target = clients.find((c) => c.id === id);
    clients = clients.filter((c) => c.id !== id);

    saveClientsToStorage(() => {
      showStatus(`Deleted client: ${target?.name || ""}`, "info");
      if (selectedClientId === id) {
        selectedClientId = null;
      }
      loadClientsAndDraft();
    });
  }

  // --- Launcher Button (Preserved Feature) ---
  btnLaunchBookmarks.addEventListener("click", () => {
    showStatus("Launching Synchronest bookmark groups...", "info");
    btnLaunchBookmarks.disabled = true;

    chrome.runtime.sendMessage({ action: "launch_bookmarks" }, (response) => {
      btnLaunchBookmarks.disabled = false;
      if (chrome.runtime.lastError) {
        showStatus("Error: " + chrome.runtime.lastError.message, "error");
        return;
      }
      if (response && response.success) {
        showStatus("Launched Synchronest bookmarks successfully!", "success");
      } else {
        showStatus(response?.message || "Could not launch bookmarks.", "error");
      }
    });
  });

  // --- Task Buttons ---
  btnTaskLbd.addEventListener("click", () => {
    const client = clients.find((c) => c.id === selectedClientId);
    if (!client) return;

    showStatus(`Auto-switching to ${client.name} & opening Multi-Calendar...`, "info", 6000);
    chrome.runtime.sendMessage({ 
      action: "launch_task", 
      client: client, 
      taskType: "last_booked_date" 
    }, (response) => {
      if (response && response.success) {
        showStatus(response.message, "success", 6000);
      } else {
        showStatus(response?.message || "Could not open task tabs", "error");
      }
    });
  });

  btnTaskPacing.addEventListener("click", () => {
    const client = clients.find((c) => c.id === selectedClientId);
    if (!client) return;

    showStatus(`Opening Pacing Dashboard & Report for ${client.name}...`, "info", 6000);
    chrome.runtime.sendMessage({ 
      action: "launch_task", 
      client: client, 
      taskType: "pacing" 
    }, (response) => {
      if (response && response.success) {
        showStatus(response.message, "success", 6000);
      } else {
        showStatus(response?.message || "Could not open task tab", "error");
      }
    });
  });

  // Initial load
  loadClientsAndDraft();
});
