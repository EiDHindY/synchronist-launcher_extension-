/**
 * PriceLabs Multi-Calendar Tag Filter Automation (LBD Workflow)
 *
 * Ensures the Multi-Calendar page (`app.pricelabs.co/multicalendar`) actually has
 * the client's filter tag applied (e.g. `"Synchronest"` for Expert accounts or
 * `<Client Tag>` for Master accounts). Even though the destination URL includes
 * `?tags=...`, PriceLabs occasionally ignores query tags when opening after an
 * account switch; this script waits for URL hydration and falls back to opening
 * the Filters drawer and selecting the tag manually if the badge stays inactive.
 */
(() => {
  const ns = (globalThis.__synch = globalThis.__synch || {});
  if (ns.multiCalendarLoaded) return;
  ns.multiCalendarLoaded = true;

  /** Verifies or applies `requiredTag` inside the Multi-Calendar Filters drawer. */
  ns.runMultiCalendarTagFilter = function runMultiCalendarTagFilter(requiredTag = "Synchronest") {
    const { createOverlay, typeIntoInput, waitForCondition, dismissPriceLabsNoticeModals, sleep } = ns.dom;
    const tagName = (requiredTag || "Synchronest").trim();
    const tagLower = tagName.toLowerCase();

    const { overlay, setStatus } = createOverlay({
      id: "synch-multical-overlay",
      title: "Synchronest · Multi-Calendar",
      initialMsg: `Checking "${tagName}" tag filter...`,
      borderColor: "rgba(74, 222, 128, 0.5)",
      titleColor: "#4ade80",
      dismissible: true,
      onRetry: () => ns.runMultiCalendarTagFilter(requiredTag)
    });

    let checkCount = 0;
    const pollTimer = setInterval(async () => {
      checkCount++;

      const params = new URLSearchParams(window.location.search);
      const urlTags = (params.get("tags") || "").toLowerCase();
      const hasTagInUrl = urlTags.split(",").map((t) => t.trim()).includes(tagLower);

      const filterBtn = Array.from(document.querySelectorAll("button")).find((b) => {
        const text = (b.innerText || b.textContent || "").trim();
        return text.includes("Filters") && !text.toLowerCase().includes("quick");
      });

      // Badge on the Filters button indicates PriceLabs hydrated the query-string filter natively
      const isFilterBadgeActive = filterBtn && (
        filterBtn.innerText.includes("1") ||
        filterBtn.querySelector('.ant-badge, [class*="badge"]') !== null
      );

      if (hasTagInUrl && isFilterBadgeActive) {
        clearInterval(pollTimer);
        setStatus(`"${tagName}" tag filter active! Ready.`);
        setTimeout(() => overlay?.remove(), 3500);
        return;
      }

      // Give React up to ~2.4s to finish applying `?tags=` before falling back to UI interaction
      if (hasTagInUrl && checkCount <= 12) return;

      if (checkCount > 12) {
        clearInterval(pollTimer);

        if (!filterBtn) {
          if (hasTagInUrl) {
            setStatus(`"${tagName}" filter loaded from URL.`);
            setTimeout(() => overlay?.remove(), 4000);
          } else {
            setStatus(`Filters button not found. Verify "${tagName}" manually.`, true);
          }
          return;
        }

        setStatus(`Applying "${tagName}" tag filter...`);
        dismissPriceLabsNoticeModals(false);
        await sleep(250);
        filterBtn.click();

        const drawer = await waitForCondition(() => {
          return Array.from(document.querySelectorAll(".ant-drawer, .ant-modal, div")).find((el) => {
            const text = el.innerText || el.textContent || "";
            return (text.includes("Filter Listings") || text.includes("Filter by Custom Criteria")) && el.offsetHeight > 250;
          });
        }, { timeoutMs: 5200, pollMs: 200 });

        if (!drawer) {
          setStatus("Filter drawer did not respond. Please filter manually.", true);
          return;
        }

        const selects = Array.from(drawer.querySelectorAll(".ant-select"));
        const tagMultiSelect = selects.find((s) => s.classList.contains("ant-select-multiple")) || selects[selects.length - 1];
        if (!tagMultiSelect) return;

        const alreadySelected = (tagMultiSelect.innerText || tagMultiSelect.textContent || "").toLowerCase().includes(tagLower);
        if (alreadySelected) {
          const applyBtn = Array.from(drawer.querySelectorAll("button")).find((b) => (b.innerText || "").trim().toLowerCase() === "apply filter");
          if (applyBtn) applyBtn.click();
          setStatus(`"${tagName}" tag filter active! Ready.`);
          setTimeout(() => overlay?.remove(), 3500);
          return;
        }

        const selectorBox = tagMultiSelect.querySelector(".ant-select-selector") || tagMultiSelect;
        selectorBox.click();
        await sleep(350);

        const activeDropdown = Array.from(document.querySelectorAll(".ant-select-dropdown")).find((d) => {
          const isHidden = d.classList.contains("ant-select-dropdown-hidden") || d.style.display === "none";
          return !isHidden && d.offsetHeight > 40;
        });

        const searchInput = activeDropdown?.querySelector("input") || tagMultiSelect.querySelector("input");
        if (searchInput) {
          typeIntoInput(searchInput, tagName, { emitKeys: false });
          await sleep(450);
        }

        const options = Array.from((activeDropdown || document).querySelectorAll('.ant-select-item, .ant-checkbox-wrapper, [role="option"]'));
        const matchedOpt = options.find((el) => {
          const text = (el.innerText || el.textContent || "").trim().toLowerCase();
          return text === tagLower && el.offsetHeight > 15;
        }) || options.find((el) => {
          const text = (el.innerText || el.textContent || "").trim().toLowerCase();
          return text.includes(tagLower) && el.offsetHeight > 15;
        });

        if (matchedOpt) {
          const checkbox = matchedOpt.querySelector('input[type="checkbox"]') || matchedOpt.querySelector(".ant-checkbox") || matchedOpt;
          if (checkbox.tagName === "INPUT" && !checkbox.checked) checkbox.click();
          else matchedOpt.click();
          await sleep(400);
        }

        const applyBtn = Array.from(drawer.querySelectorAll("button")).find((b) => (b.innerText || "").trim().toLowerCase() === "apply filter");
        if (applyBtn) {
          applyBtn.click();
          setStatus(`"${tagName}" tag applied! Refreshing calendar...`);
        }
        setTimeout(() => overlay?.remove(), 3500);
      }
    }, 200);
  };
})();
