/**
 * CyberLab Addon: Learning Paths, Security Tags, Catalog Reload & Custom Lab Builder
 */

(() => {
  "use strict";

  const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,50}$/;

  const DEFAULT_COMPOSE_TEMPLATE = `services:
  target:
    image: nginx:alpine
    ports:
      - "\${LAB_BIND:-127.0.0.1}:8080:80"
    restart: "no"
`;

  const addonState = {
    paths: [],
    tags: [],
    selectedTag: "",
    activePathId: "",
    pathsViewOpen: false,
    loadedOnce: false,
  };

  function getBridge() {
    return window.CyberLabBridge || null;
  }

  function escapeHtml(val) {
    const b = getBridge();
    if (b && typeof b.escapeHtml === "function") return b.escapeHtml(val);
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function el(id) {
    return document.getElementById(id);
  }

  window.CyberLabDifficultyBadge = (diff) => difficultyBadgeHtml(diff);

  function difficultyLevel(diff) {
    const d = String(diff || "").toLowerCase();
    if (d === "beginner" || d === "easy") return 1;
    if (d === "intermediate" || d === "medium") return 2;
    if (d === "advanced" || d === "hard" || d === "expert") return 3;
    return 0;
  }

  // Neutral chip with a 3-bar meter: difficulty must not borrow running/busy/danger colors.
  function difficultyBadgeHtml(diff) {
    const level = difficultyLevel(diff);
    const bars = [1, 2, 3]
      .map(
        (i) =>
          `<span class="difficulty-bar${i <= level ? " is-on" : ""}" style="height:${3 + i * 2}px"></span>`,
      )
      .join("");
    return `<span class="difficulty-badge inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold" title="Difficulty: ${escapeHtml(diff)}">${level ? `<span class="inline-flex items-end gap-[2px]" aria-hidden="true">${bars}</span>` : ""}${escapeHtml(diff)}</span>`;
  }

  // ============================================================================
  // Data Fetching (/api/paths, /api/tags)
  // ============================================================================
  async function loadCatalogAddons() {
    const bridge = getBridge();
    if (!bridge) return;

    try {
      const [pathsRes, tagsRes] = await Promise.allSettled([
        bridge.apiFetch("/api/paths"),
        bridge.apiFetch("/api/tags"),
      ]);

      if (pathsRes.status === "fulfilled" && pathsRes.value) {
        const rawPaths = Array.isArray(pathsRes.value.paths)
          ? pathsRes.value.paths
          : Array.isArray(pathsRes.value)
            ? pathsRes.value
            : [];
        addonState.paths = rawPaths;
        const countEl = el("countPaths");
        if (countEl) countEl.textContent = String(rawPaths.length);
      }

      if (tagsRes.status === "fulfilled" && tagsRes.value) {
        const rawTags = Array.isArray(tagsRes.value.tags)
          ? tagsRes.value.tags
          : Array.isArray(tagsRes.value)
            ? tagsRes.value
            : [];
        addonState.tags = rawTags;
        populateTagSelect();
      }

      addonState.loadedOnce = true;
      if (addonState.pathsViewOpen) {
        renderLearningPaths();
      }
      enhanceLabCards();
    } catch (err) {
      console.warn("addon_catalog: failed to load paths/tags:", err);
    }
  }

  function populateTagSelect() {
    const select = el("tagFilterSelect");
    if (!select) return;
    const prev = addonState.selectedTag || select.value || "";

    const opts = ['<option value="">All Tags</option>'];
    for (const entry of addonState.tags) {
      const tagName =
        typeof entry === "string"
          ? entry
          : entry && (entry.tag || entry.name || "");
      if (!tagName) continue;
      const count =
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.count === "number"
          ? ` (${entry.count})`
          : "";
      opts.push(
        `<option value="${escapeHtml(tagName)}">${escapeHtml(tagName)}${escapeHtml(count)}</option>`,
      );
    }
    select.innerHTML = opts.join("");
    if (prev && Array.from(select.options).some((o) => o.value === prev)) {
      select.value = prev;
    } else {
      select.value = "";
      addonState.selectedTag = "";
    }
  }

  // ============================================================================
  // Extra Filter Hook (Tag + Active Learning Path)
  // ============================================================================
  window.__cyberlabExtraFilter = function (labs) {
    let result = Array.isArray(labs) ? labs : [];

    if (addonState.selectedTag) {
      const tag = addonState.selectedTag;
      result = result.filter(
        (lab) => Array.isArray(lab.tags) && lab.tags.includes(tag),
      );
    }

    if (addonState.activePathId) {
      const activePath = addonState.paths.find(
        (p) => (p.id || p.slug || p.title) === addonState.activePathId,
      );
      if (activePath && Array.isArray(activePath.labs)) {
        const pathLabSet = new Set(
          activePath.labs.map((item) =>
            typeof item === "string" ? item : item && item.name,
          ),
        );
        result = result.filter((lab) => pathLabSet.has(lab.name));
      }
    }

    return result;
  };

  // Lets app.js show and clear the tag/path filters with its own chips and resets.
  window.__cyberlabAddonFilters = {
    chips() {
      const chips = [];
      if (addonState.selectedTag)
        chips.push({ type: "tag", label: `Tag: ${addonState.selectedTag}` });
      if (addonState.activePathId)
        chips.push({ type: "path", label: `Path: ${addonState.activePathId}` });
      return chips;
    },
    clear(type) {
      if (type !== "path") {
        addonState.selectedTag = "";
        const sel = el("tagFilterSelect");
        if (sel) sel.value = "";
      }
      if (type !== "tag") addonState.activePathId = "";
    },
  };

  // ============================================================================
  // Lab Card Pills Enhancement (Difficulty + Tags)
  // ============================================================================
  let cardEnhanceScheduled = false;

  function scheduleEnhanceCards() {
    if (cardEnhanceScheduled) return;
    cardEnhanceScheduled = true;
    requestAnimationFrame(() => {
      cardEnhanceScheduled = false;
      enhanceLabCards();
    });
  }

  function enhanceLabCards() {
    const bridge = getBridge();
    const grid = el("labGrid");
    if (!bridge || !grid) return;

    const labsByName = new Map(
      (bridge.state.allLabs || []).map((l) => [l.name, l]),
    );

    const cards = grid.querySelectorAll(".lab-card[data-lab-card]");
    for (const card of cards) {
      if (card.querySelector("[data-addon-tags-row]")) continue;
      const labName = card.getAttribute("data-lab-card");
      const lab = labsByName.get(labName);
      if (!lab) continue;

      const tags = Array.isArray(lab.tags) ? lab.tags : [];
      const difficulty = lab.difficulty || "";
      if (!difficulty && tags.length === 0) continue;

      const pills = [];
      if (difficulty) {
        pills.push(difficultyBadgeHtml(difficulty));
      }
      for (const tag of tags.slice(0, 3)) {
        const isActive = addonState.selectedTag === tag;
        pills.push(
          `<button type="button" data-addon-tag="${escapeHtml(tag)}" class="px-1.5 py-0.5 rounded-md text-[10px] font-medium ${isActive ? "accent-badge" : "surface-elevated text-theme-muted border border-theme hover:text-theme-primary"} transition-colors cursor-pointer" title="Filter by tag: ${escapeHtml(tag)}">${escapeHtml(tag)}</button>`,
        );
      }
      if (tags.length > 3) {
        pills.push(
          `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-mono surface-elevated text-theme-muted border border-theme">+${tags.length - 3}</span>`,
        );
      }

      const row = document.createElement("div");
      row.setAttribute("data-addon-tags-row", "1");
      row.className = "flex items-center flex-wrap gap-1";
      row.innerHTML = pills.join("");

      const middle = card.children[1];
      if (middle) {
        middle.appendChild(row);
      } else {
        card.appendChild(row);
      }
    }
  }

  // ============================================================================
  // Learning Paths View (#navPaths & #learningPathsSection)
  // ============================================================================
  function syncNavPathsUI() {
    const navPaths = el("navPaths");
    const section = el("learningPathsSection");
    const homeOverview = el("homeOverview");
    if (navPaths) {
      navPaths.classList.toggle("active", addonState.pathsViewOpen);
    }
    if (addonState.pathsViewOpen) {
      const otherIds = [
        "navAll",
        "navRunning",
        "navPinned",
        "navRecent",
        "navSolved",
      ];
      for (const id of otherIds) {
        const btn = el(id);
        if (btn) btn.classList.remove("active");
      }
      if (homeOverview) homeOverview.classList.add("hidden");
      if (section) section.classList.remove("hidden");
    } else {
      if (section) section.classList.add("hidden");
    }
  }

  function closePathsView() {
    if (!addonState.pathsViewOpen && !addonState.activePathId) return;
    addonState.pathsViewOpen = false;
    addonState.activePathId = "";
    syncNavPathsUI();
  }

  function getPathId(path, idx) {
    return path.id || path.slug || path.title || `path-${idx}`;
  }

  function renderLearningPaths() {
    const bridge = getBridge();
    const container = el("learningPathsContainer");
    const metaEl = el("learningPathsMeta");
    if (!bridge || !container) return;

    syncNavPathsUI();

    const labsMap = new Map(
      (bridge.state.allLabs || []).map((l) => [l.name, l]),
    );
    const solvedSet = bridge.state.solvedLabs || new Set();

    if (metaEl) {
      const activePath = addonState.paths.find(
        (p, i) => getPathId(p, i) === addonState.activePathId,
      );
      metaEl.innerHTML = activePath
        ? `<span class="accent-badge px-2 py-0.5 rounded-md font-medium">Filtering: ${escapeHtml(activePath.title || activePath.id)}</span>
           <button type="button" id="btnClearActivePath" class="btn-ghost px-2 py-0.5 rounded-md text-xs font-medium">Show All Labs</button>`
        : `<span class="tabular-nums">${addonState.paths.length} tracks</span>`;

      const clearBtn = el("btnClearActivePath");
      if (clearBtn) {
        clearBtn.addEventListener("click", () => {
          addonState.activePathId = "";
          bridge.state.currentPage = 1;
          bridge.renderResultsOnly();
          renderLearningPaths();
        });
      }
    }

    if (addonState.paths.length === 0) {
      container.innerHTML = `
        <div class="col-span-full surface-card border border-theme rounded-xl p-6 text-center text-xs text-theme-muted">
          No learning paths available yet. Reload the catalog or check backend configuration.
        </div>
      `;
      return;
    }

    container.innerHTML = addonState.paths
      .map((path, idx) => {
        const pid = getPathId(path, idx);
        const rawLabs = Array.isArray(path.labs) ? path.labs : [];
        const labNames = rawLabs
          .map((item) => (typeof item === "string" ? item : item && item.name))
          .filter(Boolean);

        const total = labNames.length;
        const solvedCount = labNames.filter((n) => solvedSet.has(n)).length;
        const pct = total > 0 ? Math.round((solvedCount / total) * 100) : 0;
        const nextUnsolved = labNames.find((n) => !solvedSet.has(n)) || null;
        const isFiltered = addonState.activePathId === pid;
        const diff = path.difficulty || "";

        const labPillsHtml = labNames
          .map((labName) => {
            const labObj = labsMap.get(labName);
            const isSolved = solvedSet.has(labName);
            const isRunning = Boolean(
              labObj && labObj.status && labObj.status.running,
            );
            const cls = isSolved
              ? "running-badge"
              : isRunning
                ? "accent-badge"
                : "surface-elevated text-theme-secondary border border-theme hover:border-theme-strong";
            const dot = isRunning
              ? `<span class="w-1.5 h-1.5 rounded-full bg-[var(--running)] shrink-0"></span>`
              : isSolved
                ? `<span class="text-theme-running font-bold" aria-hidden="true">&#10003;</span>`
                : "";
            return `
              <button
                type="button"
                data-path-lab="${escapeHtml(labName)}"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono ${cls} transition-colors cursor-pointer"
                title="Inspect ${escapeHtml(labName)}"
              >
                ${dot}
                <span>${escapeHtml(labName)}</span>
              </button>
            `;
          })
          .join("");

        const nextLabObj = nextUnsolved ? labsMap.get(nextUnsolved) : null;
        const nextIsRunning = Boolean(
          nextLabObj && nextLabObj.status && nextLabObj.status.running,
        );

        return `
          <div class="surface-card border ${isFiltered ? "border-[var(--accent-border)]" : "border-theme"} rounded-xl p-4 flex flex-col justify-between gap-3">
            <div class="space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center flex-wrap gap-2">
                    <h4 class="font-semibold text-theme-primary text-[15px]">
                      ${escapeHtml(path.title || path.name || pid)}
                    </h4>
                    ${diff ? difficultyBadgeHtml(diff) : ""}
                  </div>
                  <p class="text-xs text-theme-secondary mt-1 leading-relaxed">
                    ${escapeHtml(path.description || "")}
                  </p>
                </div>
                <span class="shrink-0 font-mono text-xs font-semibold text-theme-accent tabular-nums">
                  ${pct}%
                </span>
              </div>

              <div class="space-y-1">
                <div class="flex items-center justify-between text-[11px] text-theme-muted tabular-nums">
                  <span>Solved Progress</span>
                  <span>${solvedCount} / ${total} solved</span>
                </div>
                <div class="w-full h-1.5 surface-canvas rounded-full overflow-hidden">
                  <div
                    class="h-full bg-[var(--running)] transition-[width] duration-300"
                    style="width: ${pct}%"
                  ></div>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5 pt-1">
                ${labPillsHtml || '<span class="text-xs text-theme-muted">No matching labs found</span>'}
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-theme">
              <button
                type="button"
                data-filter-path="${escapeHtml(pid)}"
                class="px-2.5 py-1.5 rounded-lg text-xs font-medium ${isFiltered ? "accent-badge" : "btn-ghost"}"
              >
                ${isFiltered ? "Showing in Grid" : "Filter in Grid"}
              </button>

              ${
                nextUnsolved
                  ? `<button
                      type="button"
                      data-launch-next="${escapeHtml(nextUnsolved)}"
                      data-next-running="${nextIsRunning ? "1" : "0"}"
                      class="px-3 py-1.5 rounded-lg btn-accent text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>${nextIsRunning ? "Inspect Next:" : "Launch Next:"}</span>
                      <span class="font-mono">${escapeHtml(nextUnsolved)}</span>
                    </button>`
                  : `<span class="running-badge px-2.5 py-1 rounded-lg text-xs font-semibold">Path Completed</span>`
              }
            </div>
          </div>
        `;
      })
      .join("");

    if (typeof bridge.refreshIcons === "function") bridge.refreshIcons();
  }

  // ============================================================================
  // Custom Lab Modal (#customLabModal)
  // ============================================================================
  function openCustomLabModal() {
    const modal = el("customLabModal");
    if (!modal) return;
    const composeEl = el("customLabCompose");
    if (composeEl && !composeEl.value.trim()) {
      composeEl.value = DEFAULT_COMPOSE_TEMPLATE;
    }
    modal.classList.remove("hidden");
    const slugEl = el("customLabSlug");
    if (slugEl) slugEl.focus();
    const bridge = getBridge();
    if (bridge && typeof bridge.refreshIcons === "function") {
      bridge.refreshIcons();
    }
  }

  function closeCustomLabModal() {
    const modal = el("customLabModal");
    if (modal) modal.classList.add("hidden");
  }

  async function submitCustomLab() {
    const bridge = getBridge();
    if (!bridge) return;

    const slugInput = el("customLabSlug");
    const descInput = el("customLabDesc");
    const composeInput = el("customLabCompose");
    const readmeInput = el("customLabReadme");
    const saveBtn = el("btnSaveCustomLab");

    const slug = (slugInput ? slugInput.value : "").trim().toLowerCase();
    const description = (descInput ? descInput.value : "").trim();
    const compose_yaml = (composeInput ? composeInput.value : "").trim();
    const readme_md = (readmeInput ? readmeInput.value : "").trim();

    if (!SLUG_RE.test(slug)) {
      bridge.showToast(
        "Slug must be 2-51 chars: lowercase letters, digits, '-' or '_' (starting with alphanumeric).",
        "error",
      );
      if (slugInput) slugInput.focus();
      return;
    }
    if (!compose_yaml) {
      bridge.showToast("docker-compose.yml content is required.", "error");
      if (composeInput) composeInput.focus();
      return;
    }

    if (saveBtn) saveBtn.disabled = true;
    bridge.showToast("Saving lab and reloading the catalog…", "info", 6000);
    try {
      const res = await bridge.apiPost("/api/catalog/custom-lab", {
        slug,
        description,
        compose_yaml,
        readme_md,
      });
      if (res && res.success === false) {
        throw new Error(
          res.error || res.message || "Failed to save custom lab",
        );
      }

      closeCustomLabModal();
      if (slugInput) slugInput.value = "";
      if (descInput) descInput.value = "";
      if (composeInput) composeInput.value = "";
      if (readmeInput) readmeInput.value = "";

      await bridge.fetchAllData(false);
      await loadCatalogAddons();
      bridge.showToast(`Custom lab "${slug}" created and loaded.`, "success");
    } catch (err) {
      bridge.showToast(`Failed to create custom lab: ${err.message}`, "error");
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  // ============================================================================
  // Event Wiring
  // ============================================================================
  function wireEvents() {
    const bridge = getBridge();
    if (!bridge) return;

    // Tag Filter Select
    const tagSelect = el("tagFilterSelect");
    if (tagSelect) {
      tagSelect.addEventListener("change", () => {
        addonState.selectedTag = tagSelect.value || "";
        bridge.state.currentPage = 1;
        bridge.renderResultsOnly();
        scheduleEnhanceCards();
      });
    }

    // Sidebar Learning Paths button
    const navPaths = el("navPaths");
    if (navPaths) {
      navPaths.addEventListener("click", async () => {
        addonState.pathsViewOpen = true;
        // Otherwise the last view's breadcrumb and filtered grid stay underneath.
        bridge.selectQuickView("all");
        if (!addonState.loadedOnce) {
          await loadCatalogAddons();
        }
        renderLearningPaths();
      });
    }

    // Close Paths View when standard sidebar nav or folder tree is clicked
    for (const id of [
      "navAll",
      "navRunning",
      "navPinned",
      "navRecent",
      "navSolved",
    ]) {
      const btn = el(id);
      if (btn) {
        btn.addEventListener("click", () => {
          closePathsView();
          bridge.renderResultsOnly();
        });
      }
    }

    const folderTree = el("folderTreeContainer");
    if (folderTree) {
      folderTree.addEventListener("click", (e) => {
        if (e.target.closest("[data-folder-path], .tree-node-row")) {
          closePathsView();
        }
      });
    }

    // Learning Paths container interactions (lab pills, filter path, launch next)
    const pathsContainer = el("learningPathsContainer");
    if (pathsContainer) {
      pathsContainer.addEventListener("click", (e) => {
        const labBtn = e.target.closest("[data-path-lab]");
        if (labBtn) {
          const name = labBtn.getAttribute("data-path-lab");
          if (name) bridge.handleLabAction("details", name);
          return;
        }

        const filterBtn = e.target.closest("[data-filter-path]");
        if (filterBtn) {
          const pid = filterBtn.getAttribute("data-filter-path") || "";
          addonState.activePathId = addonState.activePathId === pid ? "" : pid;
          bridge.state.currentPage = 1;
          bridge.renderResultsOnly();
          renderLearningPaths();
          scheduleEnhanceCards();
          return;
        }

        const launchBtn = e.target.closest("[data-launch-next]");
        if (launchBtn) {
          const name = launchBtn.getAttribute("data-launch-next");
          const isRunning = launchBtn.getAttribute("data-next-running") === "1";
          if (!name) return;
          if (isRunning) {
            bridge.handleLabAction("details", name);
          } else {
            bridge.handleLabAction("start", name);
          }
        }
      });
    }

    // Tag pill clicks inside #labGrid
    const labGrid = el("labGrid");
    if (labGrid) {
      labGrid.addEventListener("click", (e) => {
        const tagBtn = e.target.closest("[data-addon-tag]");
        if (!tagBtn) return;
        e.stopPropagation();
        const tag = tagBtn.getAttribute("data-addon-tag") || "";
        addonState.selectedTag = addonState.selectedTag === tag ? "" : tag;
        const sel = el("tagFilterSelect");
        if (sel) sel.value = addonState.selectedTag;
        bridge.state.currentPage = 1;
        bridge.renderResultsOnly();
        scheduleEnhanceCards();
      });

      const observer = new MutationObserver(() => {
        scheduleEnhanceCards();
      });
      observer.observe(labGrid, { childList: true });
    }

    // Catalog Reload button (#btnReloadCatalog)
    const btnReload = el("btnReloadCatalog");
    if (btnReload) {
      btnReload.addEventListener("click", async () => {
        const icon = btnReload.querySelector("i, svg");
        if (icon) icon.classList.add("animate-spin");
        btnReload.disabled = true;
        try {
          await bridge.apiPost("/api/catalog/reload");
          await bridge.fetchAllData(false);
          await loadCatalogAddons();
          bridge.showToast("Lab catalog reloaded from disk.", "success", 2500);
        } catch (err) {
          bridge.showToast(`Catalog reload failed: ${err.message}`, "error");
        } finally {
          btnReload.disabled = false;
          setTimeout(() => {
            if (icon) icon.classList.remove("animate-spin");
          }, 400);
        }
      });
    }

    // Custom Lab Modal (#btnOpenCustomLab, #customLabModal)
    const btnOpenCustom = el("btnOpenCustomLab");
    if (btnOpenCustom) {
      btnOpenCustom.addEventListener("click", openCustomLabModal);
    }

    const btnCloseCustom = el("btnCloseCustomLab");
    if (btnCloseCustom) {
      btnCloseCustom.addEventListener("click", closeCustomLabModal);
    }

    const btnCancelCustom = el("btnCancelCustomLab");
    if (btnCancelCustom) {
      btnCancelCustom.addEventListener("click", closeCustomLabModal);
    }

    const customModal = el("customLabModal");
    if (customModal) {
      customModal.addEventListener("click", (e) => {
        if (e.target === customModal) closeCustomLabModal();
      });
    }

    const btnSaveCustom = el("btnSaveCustomLab");
    if (btnSaveCustom) {
      btnSaveCustom.addEventListener("click", submitCustomLab);
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const m = el("customLabModal");
        if (m && !m.classList.contains("hidden")) {
          closeCustomLabModal();
        }
      }
    });

    // Re-sync on app.js data updates
    window.addEventListener("cyberlab:data-updated", () => {
      if (!addonState.loadedOnce) {
        loadCatalogAddons();
      } else {
        if (addonState.pathsViewOpen) renderLearningPaths();
        scheduleEnhanceCards();
      }
    });
  }

  function init() {
    wireEvents();
    loadCatalogAddons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
