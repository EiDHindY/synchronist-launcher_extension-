/**
 * Quick Tasks View Controller (`#view-tasks`)
 *
 * Manages the pinned `My Clients` grid and unified instant search across both
 * pinned clients and the full 500+ directory. Clicking a tile toggles highlight,
 * while `LBD` / `Pacing` trigger `background.js` workflows directly and `x` / `+ My Client`
 * toggles pinning without switching away from Quick Tasks.
 */

import { escapeHtml } from "./dom.js";

/** Mounts Quick Tasks event handlers and returns render/search handles for `popup.js`. */
export function createTasksView(ctx) {
  const myClientsCount = document.getElementById("my-clients-count");
  const myClientsSearch = document.getElementById("my-clients-search");
  const myClientsList = document.getElementById("my-clients-list");
  const myClientsNoMatch = document.getElementById("my-clients-no-match");
  const myClientsEmpty = document.getElementById("my-clients-empty");

  /** Case-insensitive substring match against client name, email, tag, or account type. */
  function clientMatchesQuery(client, query) {
    if (!query) return true;
    const hay = `${client.name || ""} ${client.email || ""} ${client.tag || ""} ${client.accountType || ""}`.toLowerCase();
    return hay.includes(query);
  }

  /** Splits matching clients into `pinnedMatches` ("My Clients") and `otherMatches` ("All Other Clients"). */
  function getUnifiedMySearchState() {
    const rawQuery = (myClientsSearch?.value || "").trim();
    const query = rawQuery.toLowerCase();
    const myList = ctx.getClients()
      .filter((c) => ctx.isMyClient(c))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

    if (!query) return { myList, pinnedMatches: myList, otherMatches: [], rawQuery: "", query: "" };

    const pinnedMatches = myList.filter((c) => clientMatchesQuery(c, query));
    const otherMatches = ctx.getClients()
      .filter((c) => !ctx.isMyClient(c) && clientMatchesQuery(c, query))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return { myList, pinnedMatches, otherMatches, rawQuery, query };
  }

  function onClientSelected(id) {
    const nextId = id && ctx.getClients().some((c) => c.id === id) ? id : null;
    ctx.setSelectedClientId(nextId);
    myClientsList.querySelectorAll(".my-client-tile").forEach((tile) => {
      tile.classList.toggle("is-selected", tile.dataset.clientId === nextId);
    });
  }

  function createMyClientTile(client, pinned) {
    const tile = document.createElement("div");
    tile.className = `my-client-tile${client.id === ctx.getSelectedClientId() ? " is-selected" : ""}`;
    tile.dataset.clientId = client.id;

    const isExpert = client.accountType === "expert";
    const badgeClass = isExpert ? "badge-expert" : "badge-master";
    const badgeText = isExpert ? "Expert" : "Master";
    const subtitle = isExpert ? escapeHtml(client.email || "No email set") : `Tag: ${escapeHtml(client.tag || client.name)}`;
    const pinActionHtml = pinned
      ? `<button type="button" class="btn-unpin-tile" aria-label="Remove ${escapeHtml(client.name)} from My Clients" title="Remove from My Clients">&times;</button>`
      : `<button type="button" class="btn-pin-client" aria-pressed="false" title="Save ${escapeHtml(client.name)} to My Clients">+ My Client</button>`;

    tile.innerHTML = `
      <button type="button" class="my-tile-select-btn" aria-label="Select ${escapeHtml(client.name)}">
        <div class="my-tile-top">
          <span class="my-tile-name">${escapeHtml(client.name)}</span>
          <span class="badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="my-tile-meta">${subtitle}</div>
      </button>
      <div class="my-tile-actions">
        <div class="my-tile-launchers">
          <button type="button" class="btn-row-task btn-my-lbd" title="Open Multi-Calendar (LBD) for ${escapeHtml(client.name)}">
            <svg class="btn-task-icon" width="13" height="13" aria-hidden="true"><use href="#icon-lbd"/></svg>
            <span>LBD</span>
          </button>
          <button type="button" class="btn-row-task btn-my-pacing" title="Open Pacing Report for ${escapeHtml(client.name)}">
            <svg class="btn-task-icon" width="13" height="13" aria-hidden="true"><use href="#icon-pacing"/></svg>
            <span>Pacing</span>
          </button>
        </div>
        ${pinActionHtml}
      </div>
    `;

    tile.querySelector(".my-tile-select-btn").addEventListener("click", () => {
      onClientSelected(ctx.getSelectedClientId() === client.id ? null : client.id);
    });
    tile.querySelector(".btn-my-lbd").addEventListener("click", () => ctx.triggerClientTask(client, "last_booked_date"));
    tile.querySelector(".btn-my-pacing").addEventListener("click", () => ctx.triggerClientTask(client, "pacing"));
    tile.querySelector(pinned ? ".btn-unpin-tile" : ".btn-pin-client").addEventListener("click", () => ctx.toggleMyClient(client));
    return tile;
  }

  function appendMyClientsGroup(frag, headingText, list, pinned) {
    const hdr = document.createElement("div");
    hdr.className = "my-clients-subhead";
    hdr.textContent = headingText;
    frag.appendChild(hdr);
    list.forEach((client) => frag.appendChild(createMyClientTile(client, pinned)));
  }

  /** Renders the pinned grid when search is empty, or grouped matches across the full roster while searching. */
  function renderMyClientsSection() {
    const { myList, pinnedMatches, otherMatches, rawQuery, query } = getUnifiedMySearchState();
    myClientsList.innerHTML = "";
    myClientsCount.textContent = String(myList.length);

    if (!query) {
      myClientsNoMatch?.classList.add("hidden");
      if (myList.length === 0) {
        myClientsList.classList.add("hidden");
        myClientsEmpty.classList.remove("hidden");
        return;
      }
      myClientsEmpty.classList.add("hidden");
      myClientsList.classList.remove("hidden");
      const frag = document.createDocumentFragment();
      myList.forEach((client) => frag.appendChild(createMyClientTile(client, true)));
      myClientsList.appendChild(frag);
      return;
    }

    myClientsEmpty.classList.add("hidden");
    const totalMatches = pinnedMatches.length + otherMatches.length;
    if (totalMatches === 0) {
      myClientsList.classList.add("hidden");
      if (myClientsNoMatch) {
        myClientsNoMatch.textContent = `No clients match "${rawQuery}".`;
        myClientsNoMatch.classList.remove("hidden");
      }
      return;
    }

    myClientsNoMatch?.classList.add("hidden");
    myClientsList.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    if (pinnedMatches.length > 0) appendMyClientsGroup(frag, `My Clients (${pinnedMatches.length})`, pinnedMatches, true);
    if (otherMatches.length > 0) {
      appendMyClientsGroup(frag, `All Other Clients (${otherMatches.length})`, otherMatches.slice(0, 25), false);
      if (otherMatches.length > 25) {
        const more = document.createElement("p");
        more.className = "help-text";
        more.textContent = `Showing top 25 of ${otherMatches.length} other matches — narrow your search for more.`;
        frag.appendChild(more);
      }
    }
    myClientsList.appendChild(frag);
  }

  myClientsSearch.addEventListener("input", () => {
    renderMyClientsSection();
    myClientsList.scrollTop = 0;
  });

  myClientsSearch.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && myClientsSearch.value) {
      e.preventDefault();
      e.stopPropagation();
      myClientsSearch.value = "";
      renderMyClientsSection();
      myClientsList.scrollTop = 0;
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const { pinnedMatches, otherMatches } = getUnifiedMySearchState();
      const allMatches = [...pinnedMatches, ...otherMatches];
      if (allMatches.length === 1) {
        onClientSelected(allMatches[0].id);
        myClientsList.querySelector(".btn-my-lbd")?.focus();
      }
    }
  });

  return { myClientsSearch, renderMyClientsSection, myClientsCount };
}
