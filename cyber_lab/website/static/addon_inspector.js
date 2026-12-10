/**
 * CyberLab Inspector Pro Addon
 * Enhances the slide-over Lab Inspector, README markdown blocks, HTTP Probe
 * Micro-Repeater, Docker Diff & File Preview, SVG Service Topology, Flag Verifier,
 * Startup Failure Diagnostics, and Host Memory Guardrails.
 *
 * Strictly uses window.CyberLabBridge and semantic theme tokens.
 */
(() => {
  "use strict";

  const state = {
    currentLabName: null,
    currentLab: null,
    pocCache: new Map(), // labName -> files[]
    activePocView: null, // filename currently previewed
    probeInFlight: false,
    diffCache: new Map(), // labName -> entries[]
    wired: false,
  };

  // --------------------------------------------------------------------------
  // Bridge & DOM Helpers
  // --------------------------------------------------------------------------
  function bridge() {
    return window.CyberLabBridge || null;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function esc(val) {
    const b = bridge();
    if (b && typeof b.escapeHtml === "function") {
      return b.escapeHtml(val);
    }
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function toast(msg, type = "info", duration = 3000) {
    const b = bridge();
    if (b && typeof b.showToast === "function") {
      b.showToast(msg, type, duration);
    }
  }

  async function apiFetch(url, options = {}) {
    const b = bridge();
    if (b && typeof b.apiFetch === "function") {
      return b.apiFetch(url, options);
    }
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `HTTP ${res.status}: ${res.statusText}`;
      try {
        const body = await res.json();
        if (body && body.detail) detail = body.detail;
      } catch (_) {}
      throw new Error(detail);
    }
    return res.json();
  }

  async function apiPost(url, body = null) {
    const b = bridge();
    if (b && typeof b.apiPost === "function") {
      return b.apiPost(url, body);
    }
    return apiFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
  }

  function refreshIcons(root = document) {
    const b = bridge();
    if (b && typeof b.refreshIcons === "function") {
      b.refreshIcons(root);
    }
  }

  async function copyToClipboard(text) {
    if (!text && text !== "") return false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function getActiveInspectorLabName() {
    const drawer = el("inspectorDrawer");
    return (drawer && drawer._currentLab) || state.currentLabName || null;
  }

  function getLabRecord(labName) {
    if (!labName) return null;
    const b = bridge();
    const list =
      b && b.state && Array.isArray(b.state.allLabs) ? b.state.allLabs : [];
    const found = list.find((l) => l.name === labName);
    if (found) return found;
    if (state.currentLab && state.currentLab.name === labName) {
      return state.currentLab;
    }
    return null;
  }

  function isLabRunning(lab) {
    return Boolean(lab && lab.status && lab.status.running);
  }

  function closeInspectorIfCovering() {
    const drawer = el("inspectorDrawer");
    const backdrop = el("inspectorBackdrop");
    if (drawer && !drawer.classList.contains("hidden")) {
      drawer.classList.add("hidden");
    }
    if (backdrop && !backdrop.classList.contains("hidden")) {
      backdrop.classList.add("hidden");
    }
  }

  async function runCommandInLabShell(
    labName,
    commandText,
    containerName = null,
  ) {
    const cmd = String(commandText || "").replace(/\r?\n$/, "");
    if (!cmd.trim()) return;

    const b = bridge();
    if (!b) return;

    const lab = getLabRecord(labName);
    if (!labName || !isLabRunning(lab)) {
      await copyToClipboard(cmd);
      toast(
        labName
          ? `Lab '${labName}' is stopped. Command copied to clipboard — start the lab to run in shell.`
          : "No running lab selected. Command copied to clipboard.",
        "warning",
        4000,
      );
      return;
    }

    const payload = cmd + "\n";
    const modal = el("terminalModal");
    const isModalOpen = modal && !modal.classList.contains("hidden");
    const currentWs =
      typeof b.getTerminalWs === "function" ? b.getTerminalWs() : null;
    const sameActiveLab = b.state && b.state.termActiveLab === labName;

    if (
      isModalOpen &&
      sameActiveLab &&
      !containerName &&
      currentWs &&
      currentWs.readyState === WebSocket.OPEN
    ) {
      b.sendTerminalInput(payload);
      const term = typeof b.getTerminal === "function" ? b.getTerminal() : null;
      if (term && typeof term.focus === "function") term.focus();
      toast("Command sent to active shell.", "success", 2000);
      return;
    }

    closeInspectorIfCovering();
    if (typeof b.openTerminalModal === "function") {
      b.openTerminalModal(labName, containerName || null);
    }

    // Wait for the WebSocket to reach OPEN state before injecting command
    const deadline = Date.now() + 6000;
    const pollSend = () => {
      const ws =
        typeof b.getTerminalWs === "function" ? b.getTerminalWs() : null;
      if (ws && ws.readyState === WebSocket.OPEN) {
        setTimeout(() => {
          b.sendTerminalInput(payload);
          const term =
            typeof b.getTerminal === "function" ? b.getTerminal() : null;
          if (term && typeof term.focus === "function") term.focus();
        }, 250);
        return;
      }
      if (Date.now() < deadline) {
        setTimeout(pollSend, 100);
      } else {
        copyToClipboard(cmd);
        toast(
          "Shell took too long to connect; command copied to clipboard.",
          "warning",
          3500,
        );
      }
    };
    setTimeout(pollSend, 120);
  }

  function formatBytesCompact(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    return `${(n / 1024).toFixed(1)} KB`;
  }

  // --------------------------------------------------------------------------
  // 1. Tags & Difficulty Pills (#inspectorTagsRow)
  // --------------------------------------------------------------------------
  function renderTagsRow(lab) {
    const row = el("inspectorTagsRow");
    if (!row) return;

    const difficulty = (lab && lab.difficulty) || "";
    const tags = Array.isArray(lab && lab.tags) ? lab.tags : [];
    const cves = Array.isArray(lab && lab.cves) ? lab.cves : [];

    if (!difficulty && tags.length === 0 && cves.length === 0) {
      row.innerHTML = "";
      row.classList.add("hidden");
      return;
    }

    const parts = [];
    if (difficulty) {
      parts.push(
        window.CyberLabDifficultyBadge
          ? window.CyberLabDifficultyBadge(difficulty)
          : `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md difficulty-badge">${esc(difficulty)}</span>`,
      );
    }

    for (const tag of tags) {
      parts.push(
        `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full surface-elevated border border-theme text-theme-secondary">${esc(tag)}</span>`,
      );
    }

    for (const cve of cves.slice(0, 4)) {
      parts.push(
        `<span class="text-[11px] font-mono font-medium px-2 py-0.5 rounded-full accent-badge">${esc(cve)}</span>`,
      );
    }

    row.innerHTML = parts.join("");
    row.classList.remove("hidden");
  }

  // --------------------------------------------------------------------------
  // 2. Executable README Code Blocks & PoC Scripts
  // --------------------------------------------------------------------------
  function enhanceMarkdownCodeBlocks(container) {
    if (!container) return;
    const pres = container.querySelectorAll("pre");
    pres.forEach((pre) => {
      if (
        pre.dataset.cyberlabEnhanced === "1" ||
        pre.closest(".code-copy-wrap")
      ) {
        return;
      }
      const codeEl = pre.querySelector("code");
      if (!codeEl) return;

      const rawText = (codeEl.textContent || "").trim();
      if (!rawText) return;

      pre.dataset.cyberlabEnhanced = "1";

      const wrap = document.createElement("div");
      wrap.className = "code-copy-wrap my-3";
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(pre);

      const toolbar = document.createElement("div");
      toolbar.className = "code-copy-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className =
        "btn-ghost px-2 py-0.5 rounded text-[11px] font-medium inline-flex items-center gap-1";
      copyBtn.title = "Copy snippet to clipboard";
      copyBtn.textContent = "Copy";

      const runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className =
        "accent-badge hover:opacity-90 px-2 py-0.5 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer";
      runBtn.title = "Run this snippet in the lab shell";
      runBtn.textContent = "Run in Shell";

      copyBtn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const ok = await copyToClipboard(rawText);
        if (ok) {
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            copyBtn.textContent = "Copy";
          }, 1400);
        } else {
          toast("Clipboard copy failed.", "error");
        }
      });

      runBtn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const b = bridge();
        const targetLab =
          container.id === "termReadmePane"
            ? b && b.state && b.state.termActiveLab
            : getActiveInspectorLabName() ||
              (b && b.state && b.state.termActiveLab);
        await runCommandInLabShell(targetLab, rawText);
      });

      toolbar.appendChild(copyBtn);
      toolbar.appendChild(runBtn);
      wrap.appendChild(toolbar);
    });
  }

  async function fetchPocFiles(labName) {
    if (state.pocCache.has(labName)) {
      return state.pocCache.get(labName);
    }
    const res = await apiFetch(`/api/labs/${encodeURIComponent(labName)}/poc`);
    const files = Array.isArray(res && res.files) ? res.files : [];
    state.pocCache.set(labName, files);
    return files;
  }

  function renderPocBox(labName, lab) {
    const box = el("inspectorPocBox");
    const listEl = el("inspectorPocList");
    if (!box || !listEl) return;

    const pocFiles = Array.isArray(lab && lab.poc_files) ? lab.poc_files : [];
    state.activePocView = null;

    if (pocFiles.length === 0) {
      listEl.innerHTML = "";
      box.classList.add("hidden");
      return;
    }

    box.classList.remove("hidden");

    const rowsHtml = pocFiles
      .map((item) => {
        const fname =
          typeof item === "object"
            ? item.filename || item.rel_path || "poc"
            : String(item);
        const rel = typeof item === "object" ? item.rel_path || fname : fname;
        const size =
          typeof item === "object" && item.size_bytes !== undefined
            ? formatBytesCompact(item.size_bytes)
            : "";

        return `
          <div class="flex items-center justify-between gap-2 px-2.5 py-2 surface-elevated border border-theme rounded-lg">
            <div class="min-w-0 flex items-center gap-2">
              <span class="font-mono text-xs text-theme-primary truncate" title="${esc(rel)}">${esc(rel)}</span>
              ${size ? `<span class="font-mono text-[10px] text-theme-muted tabular-nums shrink-0">${esc(size)}</span>` : ""}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-poc-view="${esc(fname)}" class="btn-ghost px-2 py-0.5 rounded text-[11px] font-medium">View</button>
              <button type="button" data-poc-run="${esc(fname)}" class="accent-badge hover:opacity-90 px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer">Run</button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.innerHTML = `
      <div class="space-y-1.5">${rowsHtml}</div>
      <div id="inspectorPocPreviewWrap" class="hidden mt-2.5 space-y-1.5">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <span id="inspectorPocPreviewTitle" class="font-mono font-semibold text-theme-accent truncate"></span>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" id="btnCopyPocPreview" class="btn-ghost px-2 py-0.5 rounded text-[11px] font-medium">Copy</button>
            <button type="button" id="btnClosePocPreview" class="btn-ghost px-2 py-0.5 rounded text-[11px] font-medium">Close</button>
          </div>
        </div>
        <pre id="inspectorPocPreviewCode" class="surface-canvas border border-theme rounded-lg p-3 font-mono text-[11px] text-theme-secondary max-h-56 overflow-auto whitespace-pre-wrap leading-relaxed"></pre>
      </div>
    `;

    listEl.onclick = async (ev) => {
      const viewBtn = ev.target.closest("[data-poc-view]");
      if (viewBtn) {
        const fname = viewBtn.dataset.pocView;
        const previewWrap = el("inspectorPocPreviewWrap");
        const previewTitle = el("inspectorPocPreviewTitle");
        const previewCode = el("inspectorPocPreviewCode");
        if (!previewWrap || !previewCode) return;

        if (
          state.activePocView === fname &&
          !previewWrap.classList.contains("hidden")
        ) {
          previewWrap.classList.add("hidden");
          state.activePocView = null;
          return;
        }

        previewWrap.classList.remove("hidden");
        if (previewTitle) previewTitle.textContent = fname;
        previewCode.textContent = `Loading ${fname}...`;
        state.activePocView = fname;

        try {
          const files = await fetchPocFiles(labName);
          const match = files.find((f) => f.filename === fname) || files[0];
          if (!match) {
            previewCode.textContent = `Could not read '${fname}'.`;
            return;
          }
          previewCode.textContent = match.content || "(empty file)";
          if (match.truncated && previewTitle) {
            previewTitle.textContent = `${fname} (truncated)`;
          }
        } catch (err) {
          previewCode.textContent = `Failed to load PoC: ${err.message}`;
        }
        return;
      }

      const runBtn = ev.target.closest("[data-poc-run]");
      if (runBtn) {
        const fname = runBtn.dataset.pocRun;
        try {
          const files = await fetchPocFiles(labName);
          const match = files.find((f) => f.filename === fname);
          if (!match || !match.content) {
            toast(`PoC file '${fname}' is empty or unavailable.`, "warning");
            return;
          }
          const currentLab = getLabRecord(labName);
          if (!isLabRunning(currentLab)) {
            await copyToClipboard(match.content);
            toast(
              `Lab '${labName}' is stopped. '${fname}' copied to clipboard.`,
              "warning",
              4000,
            );
            return;
          }

          const safeName = fname.replace(/[^a-zA-Z0-9._-]/g, "_");
          const marker = "CYBERLAB_POC_EOF_9F3A";
          let runner = `cat /tmp/${safeName}`;
          if (safeName.endsWith(".py")) {
            runner = `python3 /tmp/${safeName}`;
          } else if (safeName.endsWith(".sh")) {
            runner = `sh /tmp/${safeName}`;
          }
          const cmd = `cat << '${marker}' > /tmp/${safeName}\n${match.content.replace(/\r?\n$/, "")}\n${marker}\nchmod +x /tmp/${safeName} && ${runner}`;
          await runCommandInLabShell(labName, cmd);
        } catch (err) {
          toast(`Failed to run PoC: ${err.message}`, "error");
        }
        return;
      }

      if (ev.target.closest("#btnCopyPocPreview")) {
        const code = el("inspectorPocPreviewCode");
        if (code) {
          const ok = await copyToClipboard(code.textContent || "");
          toast(
            ok ? "PoC copied to clipboard!" : "Copy failed.",
            ok ? "success" : "error",
          );
        }
        return;
      }

      if (ev.target.closest("#btnClosePocPreview")) {
        const previewWrap = el("inspectorPocPreviewWrap");
        if (previewWrap) previewWrap.classList.add("hidden");
        state.activePocView = null;
      }
    };
  }

  // --------------------------------------------------------------------------
  // 3. Interactive HTTP Probe / Micro-Repeater (#tabProbeBtn, #detailsProbePanel)
  // --------------------------------------------------------------------------
  function syncProbeTabVisibility(tab) {
    const btn = el("tabProbeBtn");
    const panel = el("detailsProbePanel");
    const active = tab === "probe";
    if (btn) btn.classList.toggle("active", active);
    if (panel) panel.classList.toggle("hidden", !active);
  }

  function resetProbeForLab(lab) {
    const portInput = el("probePortInput");
    const pathInput = el("probePathInput");
    const headersInput = el("probeHeadersInput");
    const bodyInput = el("probeBodyInput");
    const metaEl = el("probeResponseMeta");
    const outEl = el("probeResponseOutput");

    const ports = Array.isArray(lab && lab.ports) ? lab.ports : [];
    if (portInput) portInput.value = ports.length > 0 ? String(ports[0]) : "80";
    if (pathInput && !pathInput.value.trim()) pathInput.value = "/";
    if (headersInput && !headersInput.value.trim()) {
      headersInput.value = '{"Accept": "*/*"}';
    }
    if (bodyInput) bodyInput.value = "";
    if (metaEl) {
      metaEl.textContent = "Ready";
    }
    if (outEl) {
      outEl.textContent =
        "Send a request to inspect status, headers, and response body.";
    }
  }

  async function executeHttpProbe() {
    if (state.probeInFlight) return;
    const labName = getActiveInspectorLabName();
    if (!labName) return;

    const methodEl = el("probeMethodSelect");
    const portEl = el("probePortInput");
    const pathEl = el("probePathInput");
    const headersEl = el("probeHeadersInput");
    const bodyEl = el("probeBodyInput");
    const btn = el("btnSendProbe");
    const metaEl = el("probeResponseMeta");
    const outEl = el("probeResponseOutput");

    const method = (methodEl && methodEl.value) || "GET";
    const port = parseInt((portEl && portEl.value) || "80", 10);
    const path = (pathEl && pathEl.value.trim()) || "/";
    const rawHeaders = (headersEl && headersEl.value.trim()) || "";
    const body = (bodyEl && bodyEl.value) || "";

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast("Probe port must be between 1 and 65535.", "warning");
      if (portEl) portEl.focus();
      return;
    }

    let headers = {};
    if (rawHeaders) {
      try {
        const parsed = JSON.parse(rawHeaders);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Headers JSON must be a key-value object.");
        }
        for (const [k, v] of Object.entries(parsed)) {
          headers[String(k)] = String(v);
        }
      } catch (err) {
        toast(`Invalid Headers JSON: ${err.message}`, "error", 4000);
        if (headersEl) headersEl.focus();
        return;
      }
    }

    state.probeInFlight = true;
    const origBtnHtml = btn ? btn.innerHTML : "Send Request";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sending...";
    }
    if (metaEl) {
      metaEl.innerHTML = `<span class="accent-badge px-2 py-0.5 rounded-full text-[11px] font-semibold">Sending ${esc(method)} :${esc(port)}${esc(path)}...</span>`;
    }

    try {
      const res = await apiPost(
        `/api/labs/${encodeURIComponent(labName)}/http-probe`,
        {
          port,
          method,
          path,
          headers,
          body,
          follow_redirects: false,
        },
      );

      const code = Number(res && res.status_code) || 0;
      const elapsed =
        res && res.elapsed_ms !== undefined ? `${res.elapsed_ms} ms` : "--";

      if (metaEl) {
        if (!res || !res.success || code === 0) {
          metaEl.innerHTML = `
            <span class="danger-badge px-2 py-0.5 rounded-full text-[11px] font-semibold">Error</span>
            <span class="font-mono text-[11px] text-theme-muted tabular-nums">${esc(elapsed)}</span>
            ${res && res.error ? `<span class="text-[11px] text-theme-danger truncate">${esc(res.error)}</span>` : ""}
          `;
        } else {
          let badgeCls = "accent-badge";
          if (code >= 200 && code < 300) badgeCls = "running-badge";
          else if (code >= 400 && code < 500) badgeCls = "warning-badge";
          else if (code >= 500) badgeCls = "danger-badge";

          metaEl.innerHTML = `
            <span class="${badgeCls} px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold">HTTP ${esc(code)}</span>
            <span class="font-mono text-[11px] text-theme-muted tabular-nums">${esc(elapsed)}</span>
            ${res.truncated ? `<span class="warning-badge px-2 py-0.5 rounded-full text-[10px]">Truncated (64KB)</span>` : ""}
          `;
        }
      }

      if (outEl) {
        const respHeaders = (res && res.headers) || {};
        const headerLines = Object.entries(respHeaders)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n");
        const respBody =
          (res && res.body) ||
          (res && res.error ? `Request failed: ${res.error}` : "");
        outEl.textContent = headerLines
          ? `${headerLines}\n\n${respBody}`
          : respBody || "(empty response body)";
        outEl.classList.remove("hidden");
      }
    } catch (err) {
      if (metaEl) {
        metaEl.innerHTML = `<span class="danger-badge px-2 py-0.5 rounded-full text-[11px] font-semibold">Request Failed</span>`;
      }
      if (outEl) {
        outEl.textContent = err.message || "Probe failed.";
        outEl.classList.remove("hidden");
      }
    } finally {
      state.probeInFlight = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origBtnHtml;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Filesystem Diff (docker diff) & Inline File Preview
  // --------------------------------------------------------------------------
  function normalizeDiffEntries(res) {
    const rawList =
      (res && (res.entries || res.changes || res.diff || res.items)) || [];
    const normalized = [];
    for (const item of rawList) {
      if (typeof item === "string") {
        const m = item.trim().match(/^([ACD])\s+(.+)$/);
        if (m) normalized.push({ kind: m[1], path: m[2].trim() });
      } else if (item && typeof item === "object") {
        const kind = String(
          item.kind || item.type || item.change || item.status || "C",
        )
          .trim()
          .toUpperCase()
          .charAt(0);
        const path = String(item.path || item.file || "").trim();
        if (path) {
          normalized.push({
            kind: ["A", "C", "D"].includes(kind) ? kind : "C",
            path,
          });
        }
      }
    }
    return normalized;
  }

  async function inspectContainerDiff() {
    const labName = getActiveInspectorLabName();
    const diffOut = el("inspectorDiffOutput");
    const fileOut = el("inspectorFilesOutput");
    const btn = el("btnInspectDiff");
    if (!labName || !diffOut) return;

    diffOut.classList.remove("hidden");
    diffOut.innerHTML = `<div class="text-theme-muted italic text-[11px]">Running docker diff...</div>`;

    if (btn) btn.disabled = true;
    try {
      const res = await apiFetch(
        `/api/labs/${encodeURIComponent(labName)}/diff`,
      );
      if (res && res.success === false) {
        diffOut.innerHTML = `<div class="text-theme-danger text-[11px]">${esc(res.error || "Failed to inspect container diff.")}</div>`;
        return;
      }

      const entries = normalizeDiffEntries(res);
      state.diffCache.set(labName, entries);

      if (entries.length === 0) {
        diffOut.innerHTML = `<div class="text-theme-muted italic text-[11px]">No filesystem changes detected in container.</div>`;
        return;
      }

      diffOut.innerHTML = entries
        .map((entry) => {
          const isDeleted = entry.kind === "D";
          const rowCls =
            entry.kind === "A"
              ? "diff-added text-theme-running"
              : entry.kind === "D"
                ? "diff-deleted text-theme-danger opacity-80"
                : "diff-changed text-theme-warning";
          const badgeCls =
            entry.kind === "A"
              ? "running-badge"
              : entry.kind === "D"
                ? "danger-badge"
                : "warning-badge";
          if (isDeleted) {
            return `
              <div class="${rowCls} flex items-center gap-2 px-2 py-1 rounded text-[11px] font-mono">
                <span class="${badgeCls} px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0">D</span>
                <span class="truncate line-through">${esc(entry.path)}</span>
              </div>
            `;
          }
          return `
            <button type="button" data-diff-path="${esc(entry.path)}" class="${rowCls} w-full text-left flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] font-mono surface-hover transition-colors cursor-pointer" title="Click to preview file content">
              <span class="flex items-center gap-2 min-w-0">
                <span class="${badgeCls} px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0">${esc(entry.kind)}</span>
                <span class="truncate">${esc(entry.path)}</span>
              </span>
              <span class="text-[10px] text-theme-muted shrink-0">View</span>
            </button>
          `;
        })
        .join("");

      diffOut.onclick = async (ev) => {
        const pathBtn = ev.target.closest("[data-diff-path]");
        if (!pathBtn) return;
        const targetPath = pathBtn.dataset.diffPath;
        if (!targetPath || !fileOut) return;

        fileOut.classList.remove("hidden");
        fileOut.textContent = `Loading ${targetPath}...`;
        try {
          const fileRes = await apiFetch(
            `/api/labs/${encodeURIComponent(labName)}/file-content?path=${encodeURIComponent(targetPath)}`,
          );
          if (fileRes && fileRes.success === false) {
            fileOut.textContent = `Error reading ${targetPath}: ${fileRes.error || "failed"}`;
            return;
          }
          const truncNote =
            fileRes && fileRes.truncated ? " [truncated at 32KB]" : "";
          const content = (fileRes && fileRes.content) || "";
          fileOut.textContent = `=== ${targetPath}${truncNote} ===\n${content || "(empty file)"}`;
        } catch (err) {
          fileOut.textContent = `Error reading ${targetPath}: ${err.message}`;
        }
      };
    } catch (err) {
      diffOut.innerHTML = `<div class="text-theme-danger text-[11px]">Diff error: ${esc(err.message)}</div>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --------------------------------------------------------------------------
  // 5. Live SVG Service Topology Diagram (#inspectorTopologyBox, #inspectorTopologySvg)
  // --------------------------------------------------------------------------
  function normalizeTopologyData(res, lab) {
    const rawPorts = Array.isArray(res && res.ports)
      ? res.ports
      : Array.isArray(lab && lab.ports)
        ? lab.ports
        : [];
    const ports = rawPorts.map((p) => {
      if (typeof p === "object" && p !== null) {
        return {
          hostPort: p.host_port || p.published || p.port || String(p),
          containerPort: p.container_port || p.target || "",
          service: p.service || p.container || "",
        };
      }
      return { hostPort: String(p), containerPort: "", service: "" };
    });

    const rawContainers = Array.isArray(res && res.containers)
      ? res.containers
      : [];
    const containers = rawContainers.map((c, idx) => {
      if (typeof c === "string") {
        return { name: c, ip: "", network: "", service: `service-${idx + 1}` };
      }
      let ips = [];
      let netNames = [];
      if (Array.isArray(c.networks)) {
        for (const n of c.networks) {
          if (n && typeof n === "object") {
            if (n.ip) ips.push(n.ip);
            if (n.name) netNames.push(n.name);
          }
        }
      } else if (c.networks && typeof c.networks === "object") {
        ips = Object.values(c.networks)
          .map((n) => (typeof n === "object" ? n.ip || n.IPAddress : n))
          .filter(Boolean);
        netNames = Object.keys(c.networks);
      }
      if (ips.length === 0) {
        if (Array.isArray(c.ips)) ips = c.ips.filter(Boolean);
        else if (c.ip) ips = [c.ip];
      }
      if (netNames.length === 0 && c.network) {
        netNames = [c.network];
      }
      return {
        name: c.name || c.container || c.id || `container-${idx + 1}`,
        ip: ips[0] || "",
        network: netNames[0] || "",
        service: c.service || "",
      };
    });

    const rawTools = Array.isArray(res && res.attached_tools)
      ? res.attached_tools
      : [];
    const tools = rawTools.map((t, idx) => {
      if (typeof t === "string") {
        return { name: t, ip: "", lab: "" };
      }
      return {
        name: t.name || t.container || `tool-${idx + 1}`,
        ip: t.ip || "",
        lab: t.tool_lab || t.lab || "",
      };
    });

    return { ports, containers, tools };
  }

  function renderTopologySvg(labName, data) {
    const svgEl = el("inspectorTopologySvg");
    if (!svgEl) return;

    const { ports, containers, tools } = data;
    const hasTools = tools.length > 0;

    if (containers.length === 0 && ports.length === 0) {
      svgEl.innerHTML = "";
      svgEl.setAttribute("viewBox", "0 0 600 72");
      svgEl.innerHTML = `<text x="300" y="40" text-anchor="middle" style="fill: var(--text-muted);" font-size="12">No active container topology detected.</text>`;
      return;
    }

    const rowCount = Math.max(
      ports.length || 1,
      containers.length || 1,
      hasTools ? tools.length : 1,
    );
    const nodeH = 44;
    const gapY = 14;
    const topPad = 34;
    const height = Math.max(
      110,
      topPad + rowCount * nodeH + Math.max(0, rowCount - 1) * gapY + 18,
    );
    const width = 620;

    const portX = 16;
    const portW = hasTools ? 128 : 156;
    const contX = hasTools ? 204 : 254;
    const contW = hasTools ? 212 : 344;
    const toolX = 474;
    const toolW = 130;

    function centerY(idx, total) {
      const span = total * nodeH + Math.max(0, total - 1) * gapY;
      const startY = topPad + (height - topPad - 14 - span) / 2;
      return startY + idx * (nodeH + gapY);
    }

    const svgParts = [];

    // Column Headers
    svgParts.push(
      `<text x="${portX}" y="18" style="fill: var(--text-muted);" font-size="10" font-weight="600" letter-spacing="0.06em">HOST PORTS</text>`,
      `<text x="${contX}" y="18" style="fill: var(--text-muted);" font-size="10" font-weight="600" letter-spacing="0.06em">SERVICES / CONTAINERS</text>`,
    );
    if (hasTools) {
      svgParts.push(
        `<text x="${toolX}" y="18" style="fill: var(--text-muted);" font-size="10" font-weight="600" letter-spacing="0.06em">TOOLS</text>`,
      );
    }

    const containerCenters = containers.map((_, idx) => ({
      xLeft: contX,
      xRight: contX + contW,
      yMid: centerY(idx, containers.length) + nodeH / 2,
    }));

    // Port nodes + edges to containers
    const portList =
      ports.length > 0
        ? ports
        : [{ hostPort: "internal", containerPort: "", service: "" }];
    portList.forEach((p, idx) => {
      const y = centerY(idx, portList.length);
      const yMid = y + nodeH / 2;
      const label =
        p.hostPort === "internal" ? "Internal Only" : `:${p.hostPort}`;
      const sub = p.containerPort
        ? `-> :${p.containerPort}`
        : p.hostPort === "internal"
          ? "No host port"
          : "Published";

      // Edge to matching container or first container
      if (containerCenters.length > 0) {
        let targetIdx = 0;
        if (p.service) {
          const foundIdx = containers.findIndex(
            (c) => c.name.includes(p.service) || c.service === p.service,
          );
          if (foundIdx >= 0) targetIdx = foundIdx;
        } else if (portList.length === containers.length) {
          targetIdx = idx;
        }
        const target = containerCenters[targetIdx];
        const cx1 = portX + portW + (target.xLeft - (portX + portW)) * 0.5;
        svgParts.push(
          `<path d="M ${portX + portW} ${yMid} C ${cx1} ${yMid}, ${cx1} ${target.yMid}, ${target.xLeft} ${target.yMid}" fill="none" stroke="var(--accent-border)" stroke-width="1.5"/>`,
          `<circle cx="${portX + portW}" cy="${yMid}" r="3" fill="var(--accent)"/>`,
        );
      }

      svgParts.push(
        `<g>`,
        `<rect x="${portX}" y="${y}" width="${portW}" height="${nodeH}" rx="8" fill="var(--bg-card)" stroke="var(--accent-border)" stroke-width="1.2"/>`,
        `<text x="${portX + 10}" y="${y + 18}" style="fill: var(--accent-text);" font-size="12" font-weight="600">${esc(label)}</text>`,
        `<text x="${portX + 10}" y="${y + 33}" style="fill: var(--text-muted);" font-size="10">${esc(sub)}</text>`,
        `</g>`,
      );
    });

    // Container nodes (clickable to open shell!)
    containers.forEach((c, idx) => {
      const y = centerY(idx, containers.length);
      const shortName =
        c.name.length > (hasTools ? 22 : 36)
          ? c.name.slice(0, hasTools ? 21 : 35) + "…"
          : c.name;
      const ipText = c.ip ? c.ip : c.network || "running";

      svgParts.push(
        `<g data-topo-shell="${esc(c.name)}" style="cursor: pointer;" role="button" tabindex="0">`,
        `<title>Click to open interactive shell in ${esc(c.name)}</title>`,
        `<rect x="${contX}" y="${y}" width="${contW}" height="${nodeH}" rx="8" fill="var(--bg-elevated)" stroke="var(--running-border)" stroke-width="1.4"/>`,
        `<circle cx="${contX + 12}" cy="${y + 16}" r="3.5" fill="var(--running)"/>`,
        `<text x="${contX + 22}" y="${y + 19}" style="fill: var(--text-primary);" font-size="11.5" font-weight="600">${esc(shortName)}</text>`,
        `<text x="${contX + 22}" y="${y + 34}" style="fill: var(--accent-text);" font-size="10.5">${esc(ipText)}</text>`,
        `<text x="${contX + contW - 10}" y="${y + 26}" text-anchor="end" style="fill: var(--running);" font-size="10" font-weight="600">Shell &rsaquo;</text>`,
        `</g>`,
      );
    });

    // Attached tool nodes
    if (hasTools) {
      tools.forEach((t, idx) => {
        const y = centerY(idx, tools.length);
        const yMid = y + nodeH / 2;
        const shortTool =
          t.name.length > 15 ? t.name.slice(0, 14) + "…" : t.name;

        containerCenters.forEach((cc) => {
          const cx1 = cc.xRight + (toolX - cc.xRight) * 0.5;
          svgParts.push(
            `<path d="M ${cc.xRight} ${cc.yMid} C ${cx1} ${cc.yMid}, ${cx1} ${yMid}, ${toolX} ${yMid}" fill="none" stroke="var(--warning-border)" stroke-width="1.4" stroke-dasharray="4 3"/>`,
          );
        });

        svgParts.push(
          `<g data-topo-tool="${esc(t.name)}" data-topo-tool-lab="${esc(t.lab || "")}" style="cursor: pointer;">`,
          `<title>Attached tool: ${esc(t.name)}</title>`,
          `<rect x="${toolX}" y="${y}" width="${toolW}" height="${nodeH}" rx="8" fill="var(--bg-card)" stroke="var(--warning-border)" stroke-width="1.2"/>`,
          `<text x="${toolX + 10}" y="${y + 18}" style="fill: var(--warning-text);" font-size="11" font-weight="600">${esc(shortTool)}</text>`,
          `<text x="${toolX + 10}" y="${y + 33}" style="fill: var(--text-muted);" font-size="10">${esc(t.ip || "Attached")}</text>`,
          `</g>`,
        );
      });
    }

    svgEl.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svgEl.classList.add("topology-svg");
    svgEl.innerHTML = svgParts.join("");

    svgEl.onclick = (ev) => {
      const contGroup = ev.target.closest("[data-topo-shell]");
      if (contGroup) {
        const cname = contGroup.getAttribute("data-topo-shell");
        const b = bridge();
        closeInspectorIfCovering();
        if (b && typeof b.openTerminalModal === "function") {
          b.openTerminalModal(labName, cname || null);
        }
        return;
      }
      const toolGroup = ev.target.closest("[data-topo-tool]");
      if (toolGroup) {
        const toolName = toolGroup.getAttribute("data-topo-tool");
        const toolLab = toolGroup.getAttribute("data-topo-tool-lab");
        const b = bridge();
        if (toolLab && b && typeof b.openTerminalModal === "function") {
          closeInspectorIfCovering();
          b.openTerminalModal(toolLab, toolName || null);
        } else {
          toast(`Attached tool container: ${toolName}`, "info");
        }
      }
    };
  }

  async function loadTopology(labName, lab) {
    const box = el("inspectorTopologyBox");
    const svgEl = el("inspectorTopologySvg");
    if (!box || !svgEl) return;

    if (!isLabRunning(lab)) {
      box.classList.add("hidden");
      svgEl.innerHTML = "";
      return;
    }

    box.classList.remove("hidden");
    svgEl.setAttribute("viewBox", "0 0 620 72");
    svgEl.innerHTML = `<text x="310" y="40" text-anchor="middle" style="fill: var(--text-muted);" font-size="11">Loading live service topology...</text>`;

    try {
      const res = await apiFetch(
        `/api/labs/${encodeURIComponent(labName)}/topology`,
      );
      if (getActiveInspectorLabName() !== labName) return;
      const normalized = normalizeTopologyData(res, lab);
      renderTopologySvg(labName, normalized);
    } catch (err) {
      if (getActiveInspectorLabName() !== labName) return;
      svgEl.setAttribute("viewBox", "0 0 620 72");
      svgEl.innerHTML = `<text x="310" y="40" text-anchor="middle" style="fill: var(--danger-text);" font-size="11">Topology error: ${esc(err.message)}</text>`;
    }
  }

  // --------------------------------------------------------------------------
  // 6. Flag / Objective Verifier (#inspectorFlagBox, #inspectorFlagInput, #btnVerifyFlag, #inspectorFlagStatus)
  // --------------------------------------------------------------------------
  function resetFlagBox(labName) {
    const box = el("inspectorFlagBox");
    const input = el("inspectorFlagInput");
    const statusEl = el("inspectorFlagStatus");
    if (!box) return;

    box.classList.remove("hidden");
    if (input) input.value = "";
    if (statusEl) {
      const b = bridge();
      const solved =
        b && b.state && b.state.solvedLabs && b.state.solvedLabs.has(labName);
      if (solved) {
        statusEl.className = "text-[11px] font-medium text-theme-running";
        statusEl.textContent = "Solved — flag verified or marked complete.";
      } else {
        statusEl.className = "text-[11px] text-theme-muted";
        statusEl.textContent = "";
      }
    }
  }

  async function verifySubmittedFlag() {
    const labName = getActiveInspectorLabName();
    const input = el("inspectorFlagInput");
    const btn = el("btnVerifyFlag");
    const statusEl = el("inspectorFlagStatus");
    if (!labName || !input) return;

    const flag = input.value.trim();
    if (!flag) {
      if (statusEl) {
        statusEl.className = "text-[11px] text-theme-warning";
        statusEl.textContent = "Enter a flag or objective token first.";
      }
      input.focus();
      return;
    }

    if (btn) btn.disabled = true;
    if (statusEl) {
      statusEl.className = "text-[11px] text-theme-muted";
      statusEl.textContent = "Verifying flag...";
    }

    try {
      const res = await apiPost(
        `/api/labs/${encodeURIComponent(labName)}/verify-flag`,
        { flag },
      );
      if (res && res.valid) {
        const b = bridge();
        if (b && typeof b.markLabSolved === "function") {
          b.markLabSolved(labName);
        }
        const msg =
          res.message || `Flag verified! '${labName}' marked as solved.`;
        if (statusEl) {
          statusEl.className = "text-[11px] font-semibold text-theme-running";
          statusEl.textContent = msg;
        }
        toast(msg, "success", 3500);
      } else {
        const msg =
          (res && res.message) ||
          "Invalid flag. Check your target output and try again.";
        if (statusEl) {
          statusEl.className = "text-[11px] text-theme-danger";
          statusEl.textContent = msg;
        }
      }
    } catch (err) {
      if (statusEl) {
        statusEl.className = "text-[11px] text-theme-danger";
        statusEl.textContent = `Verification error: ${err.message}`;
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // --------------------------------------------------------------------------
  // 7. Startup Failure Diagnostics (#taskDiagBanner) & Host Guardrails (#inspectorGuardrailBox)
  // --------------------------------------------------------------------------
  async function handleTaskFailed(detail) {
    const banner = el("taskDiagBanner");
    if (!banner) return;

    const labName = detail && detail.lab;
    const action = (detail && detail.action) || "task";
    const exitCode =
      detail && detail.exitCode !== undefined ? detail.exitCode : "?";

    if (!labName) return;

    banner.classList.remove("hidden");
    banner.innerHTML = `
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="font-semibold text-theme-danger">Analyzing failure for ${esc(labName)} (${esc(action)}, exit ${esc(exitCode)})...</span>
        <button type="button" data-dismiss-diag class="btn-ghost px-2 py-0.5 rounded text-[11px]">Dismiss</button>
      </div>
    `;

    try {
      const res = await apiFetch(
        `/api/labs/${encodeURIComponent(labName)}/diagnose`,
      );
      const issues = Array.isArray(res && res.issues) ? res.issues : [];
      const logTail = String((res && res.log_tail) || "").trim();

      const issueBadges = issues
        .map((iss) => {
          const cname = iss.container || iss.service || iss.name || "container";
          const code =
            iss.exit_code !== undefined ? iss.exit_code : iss.ExitCode;
          const oom = Boolean(iss.oom_killed || iss.OOMKilled);
          const status = iss.status || iss.Status || "";
          const errMsg = iss.error || iss.Error || "";
          return `
            <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="font-mono font-semibold text-theme-primary">${esc(cname)}</span>
              ${oom ? `<span class="danger-badge px-1.5 py-0.2 rounded font-bold text-[10px]">OOM KILLED</span>` : ""}
              ${code !== undefined ? `<span class="warning-badge px-1.5 py-0.2 rounded font-mono text-[10px]">Exit ${esc(code)}</span>` : ""}
              ${status ? `<span class="text-theme-muted">${esc(status)}</span>` : ""}
              ${errMsg ? `<span class="text-theme-danger truncate max-w-md">${esc(errMsg)}</span>` : ""}
            </div>
          `;
        })
        .join("");

      const tailSnippet = logTail
        ? logTail.split(/\r?\n/).slice(-8).join("\n")
        : "";

      banner.innerHTML = `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-theme-danger">Startup Diagnostics // ${esc(labName)} (exit ${esc(exitCode)})</span>
            <button type="button" data-dismiss-diag class="btn-ghost px-2 py-0.5 rounded text-[11px]">Dismiss</button>
          </div>
          ${issueBadges || `<div class="text-[11px] text-theme-secondary">Container exited unexpectedly. Check logs below.</div>`}
          ${tailSnippet ? `<pre class="surface-canvas border border-theme rounded p-2 font-mono text-[10px] text-theme-secondary max-h-24 overflow-y-auto whitespace-pre-wrap">${esc(tailSnippet)}</pre>` : ""}
        </div>
      `;
    } catch (err) {
      banner.innerHTML = `
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="text-theme-danger">Diagnostics failed for ${esc(labName)}: ${esc(err.message)}</span>
          <button type="button" data-dismiss-diag class="btn-ghost px-2 py-0.5 rounded text-[11px]">Dismiss</button>
        </div>
      `;
    }
  }

  async function loadGuardrails(labName, lab) {
    const box = el("inspectorGuardrailBox");
    const headroomEl = el("inspectorHostHeadroom");
    const memSelect = el("inspectorMemSelect");
    const applyBtn = el("btnApplyMemLimit");
    if (!box) return;

    box.classList.remove("hidden");
    const running = isLabRunning(lab);
    if (applyBtn) {
      applyBtn.disabled = !running;
      applyBtn.title = running
        ? "Apply live Docker memory cap to running lab containers"
        : "Start the lab to apply a live container memory limit";
    }
    if (memSelect) {
      memSelect.disabled = !running;
    }

    if (headroomEl) {
      headroomEl.innerHTML = `<span class="text-[11px] text-theme-muted">Checking host headroom...</span>`;
    }

    try {
      const res = await apiFetch(
        `/api/labs/${encodeURIComponent(labName)}/guardrails`,
      );
      if (getActiveInspectorLabName() !== labName || !headroomEl) return;

      const memFree =
        res && res.mem_free_mb !== undefined ? `${res.mem_free_mb} MB` : "--";
      const memTotal =
        res && res.mem_total_mb !== undefined ? `${res.mem_total_mb} MB` : "--";
      const diskFree =
        res && res.disk_free_gb !== undefined ? `${res.disk_free_gb} GB` : "--";
      const warnings = Array.isArray(res && res.warnings) ? res.warnings : [];

      const warnHtml = warnings
        .map(
          (w) =>
            `<span class="warning-badge px-2 py-0.5 rounded-full text-[10px] font-medium">${esc(w)}</span>`,
        )
        .join("");

      headroomEl.innerHTML = `
        <div class="flex flex-wrap items-center gap-2 text-[11px]">
          <span class="surface-elevated border border-theme px-2 py-0.5 rounded font-mono text-theme-secondary tabular-nums">RAM Free: <strong class="text-theme-primary">${esc(memFree)}</strong> / ${esc(memTotal)}</span>
          <span class="surface-elevated border border-theme px-2 py-0.5 rounded font-mono text-theme-secondary tabular-nums">Disk Free: <strong class="text-theme-primary">${esc(diskFree)}</strong></span>
          ${warnings.length === 0 ? `<span class="running-badge px-2 py-0.5 rounded-full text-[10px] font-semibold">Headroom OK</span>` : warnHtml}
        </div>
      `;
    } catch (err) {
      if (headroomEl && getActiveInspectorLabName() === labName) {
        headroomEl.innerHTML = `<span class="text-[11px] text-theme-danger">Guardrails unavailable: ${esc(err.message)}</span>`;
      }
    }
  }

  async function applyMemoryLimit() {
    const labName = getActiveInspectorLabName();
    const memSelect = el("inspectorMemSelect");
    const applyBtn = el("btnApplyMemLimit");
    if (!labName || !memSelect) return;

    const lab = getLabRecord(labName);
    if (!isLabRunning(lab)) {
      toast("Start the lab before applying a live memory limit.", "warning");
      return;
    }

    const memMb = parseInt(memSelect.value, 10);
    if (!Number.isInteger(memMb) || memMb < 64) {
      toast("Memory limit must be at least 64 MB.", "warning");
      return;
    }

    const origText = applyBtn ? applyBtn.textContent : "Apply Cap";
    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = "Applying...";
    }

    try {
      const res = await apiPost(
        `/api/labs/${encodeURIComponent(labName)}/memory-limit`,
        { mem_mb: memMb },
      );
      if (res && res.success === false) {
        toast(res.error || "Failed to apply memory limit.", "error", 4000);
      } else {
        toast(
          `Applied ${memMb} MB memory cap to '${labName}'.`,
          "success",
          3000,
        );
      }
    } catch (err) {
      toast(`Memory limit failed: ${err.message}`, "error", 4000);
    } finally {
      if (applyBtn) {
        applyBtn.disabled = !isLabRunning(getLabRecord(labName));
        applyBtn.textContent = origText;
      }
    }
  }

  // --------------------------------------------------------------------------
  // Static Event Wiring & Global CustomEvent Listeners
  // --------------------------------------------------------------------------
  function wireStaticControls() {
    if (state.wired) return;
    state.wired = true;

    const tabProbeBtn = el("tabProbeBtn");
    if (tabProbeBtn) {
      tabProbeBtn.addEventListener("click", () => {
        const b = bridge();
        if (b && typeof b.setInspectorTab === "function") {
          b.setInspectorTab("probe");
        } else {
          syncProbeTabVisibility("probe");
        }
      });
    }

    const btnSendProbe = el("btnSendProbe");
    if (btnSendProbe) {
      btnSendProbe.addEventListener("click", executeHttpProbe);
    }

    const btnInspectDiff = el("btnInspectDiff");
    if (btnInspectDiff) {
      btnInspectDiff.addEventListener("click", inspectContainerDiff);
    }

    const btnVerifyFlag = el("btnVerifyFlag");
    if (btnVerifyFlag) {
      btnVerifyFlag.addEventListener("click", verifySubmittedFlag);
    }

    const flagInput = el("inspectorFlagInput");
    if (flagInput) {
      flagInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          verifySubmittedFlag();
        }
      });
    }

    const btnApplyMemLimit = el("btnApplyMemLimit");
    if (btnApplyMemLimit) {
      btnApplyMemLimit.addEventListener("click", applyMemoryLimit);
    }

    const taskDiagBanner = el("taskDiagBanner");
    if (taskDiagBanner) {
      taskDiagBanner.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-dismiss-diag]")) {
          taskDiagBanner.classList.add("hidden");
          taskDiagBanner.innerHTML = "";
        }
      });
    }

    const btnTaskClose = el("btnTaskClose");
    if (btnTaskClose) {
      btnTaskClose.addEventListener("click", () => {
        const banner = el("taskDiagBanner");
        if (banner) {
          banner.classList.add("hidden");
          banner.innerHTML = "";
        }
      });
    }
  }

  window.addEventListener("cyberlab:inspector-open", (e) => {
    wireStaticControls();
    const detail = e.detail || {};
    const labName = detail.labName || getActiveInspectorLabName();
    const lab = detail.lab || getLabRecord(labName);
    if (!labName) return;

    state.currentLabName = labName;
    state.currentLab = lab;

    // Reset diff output when switching labs
    const diffOut = el("inspectorDiffOutput");
    if (diffOut) {
      diffOut.classList.add("hidden");
      diffOut.innerHTML = "";
    }

    renderTagsRow(lab);
    renderPocBox(labName, lab);
    resetProbeForLab(lab);
    resetFlagBox(labName);
    loadTopology(labName, lab);
    loadGuardrails(labName, lab);
    refreshIcons(el("inspectorDrawer") || document);
  });

  window.addEventListener("cyberlab:inspector-tab", (e) => {
    const tab = (e.detail && e.detail.tab) || "overview";
    syncProbeTabVisibility(tab);
  });

  window.addEventListener("cyberlab:markdown-rendered", (e) => {
    const container = e.detail && e.detail.container;
    if (container) {
      enhanceMarkdownCodeBlocks(container);
    }
  });

  window.addEventListener("cyberlab:task-failed", (e) => {
    wireStaticControls();
    handleTaskFailed(e.detail || {});
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireStaticControls);
  } else {
    wireStaticControls();
  }
})();
