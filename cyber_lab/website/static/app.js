/**
 * CyberLab Web Controller - Frontend Application Logic
 * 24/7 Docker Lab Orchestration, Hierarchical Explorer & Live Monitoring HUD
 */

(() => {
  "use strict";

  // ============================================================================
  // Constants & LocalStorage Keys
  // ============================================================================
  const STORAGE_KEYS = {
    PINNED: "cyberlab_pinned_labs",
    RECENT: "cyberlab_recent_labs",
    SOLVED: "cyberlab_solved_labs",
    EXPANDED_FOLDERS: "cyberlab_expanded_folders",
    VIEW_MODE: "cyberlab_view_mode",
    SORT_BY: "cyberlab_sort_by",
  };

  const PAGE_SIZE = 48;
  const MAX_RECENT_LABS = 24;

  // ============================================================================
  // Safe Storage Helpers
  // ============================================================================
  function readStorageJson(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorageJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  function readStorageString(key, fallback) {
    try {
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStorageString(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors
    }
  }

  // ============================================================================
  // Global State
  // ============================================================================
  const savedExpanded = readStorageJson(STORAGE_KEYS.EXPANDED_FOLDERS, null);
  const initialExpanded = Array.isArray(savedExpanded)
    ? new Set(savedExpanded)
    : new Set(["Classes", "Real_World_Industry_Labs", "tools"]);

  const savedPinned = readStorageJson(STORAGE_KEYS.PINNED, []);
  const savedRecent = readStorageJson(STORAGE_KEYS.RECENT, []);
  const savedSolved = readStorageJson(STORAGE_KEYS.SOLVED, []);

  const state = {
    allLabs: [],
    categories: [],
    folderTree: [],
    systemStats: null,
    systemImages: [],
    selectedDockerImages: new Set(),
    hasLoadedOnce: false,
    lastFetchError: null,

    // Explorer, Filter, Sort & View State
    currentFilter: "all", // 'all' | 'running' | 'pinned' | 'recent' | 'solved' | 'tools'
    currentFolder: "",
    searchQuery: "",
    filterHasCve: false,
    filterCachedOnly: false,
    filterUnsolvedOnly: false,
    sortBy: readStorageString(STORAGE_KEYS.SORT_BY, "running"),
    viewMode: readStorageString(STORAGE_KEYS.VIEW_MODE, "grid"), // 'grid' | 'table'
    currentPage: 1,
    showAll: false,

    // Persisted Collections
    expandedFolders: initialExpanded,
    pinnedLabs: new Set(Array.isArray(savedPinned) ? savedPinned : []),
    recentLabs: Array.isArray(savedRecent) ? savedRecent : [],
    solvedLabs: new Set(Array.isArray(savedSolved) ? savedSolved : []),

    // Active Operations & Change Detection
    activeLabActions: new Set(),
    statusSignature: "",

    // Command Palette
    cmdResults: [],
    cmdSelectedIndex: 0,

    // Terminal session
    termInstance: null,
    fitAddonInstance: null,
    termWs: null,
    termResizeObserver: null,
    termActiveLab: null,
    termReadmeVisible: false,

    // Logs session
    logsWs: null,
    logsBuffer: [],
    logsFilterText: "",
    logsLabName: null,
    autoScrollLogs: true,

    // Bulk operations
    selectedBulkLabs: new Set(),
    bulkCategory: "all",
    isBulkRunning: false,

    // Confirm dialog
    confirmCallback: null,
    confirmRequiredText: null,

    // Live Task Operations (Pull / Start / Stop / Restart)
    labTasks: new Map(), // labName -> taskState
    activeDrawerLab: null,
    drawerExpanded: true,
    taskTimer: null,

    // Polling
    pollTimer: null,
    isPolling: false,
  };

  // ============================================================================
  // DOM Elements Cache (Verified against website/static/index.html)
  // ============================================================================
  const DOM = {
    // Header telemetry
    btnMobileSidebar: document.getElementById("btnMobileSidebar"),
    runningPulse: document.getElementById("runningPulse"),
    activeCountBadge: document.getElementById("activeCountBadge"),
    totalCountBadge: document.getElementById("totalCountBadge"),
    btnContainersBadge: document.getElementById("btnContainersBadge"),
    containersCountBadge: document.getElementById("containersCountBadge"),
    diskFreeBadge: document.getElementById("diskFreeBadge"),
    btnOpenTelemetry: document.getElementById("btnOpenTelemetry"),
    btnOpenBulk: document.getElementById("btnOpenBulk"),
    btnStopAll: document.getElementById("btnStopAll"),

    // Sidebar & Folder Explorer
    mobileSidebarBackdrop: document.getElementById("mobileSidebarBackdrop"),
    folderSidebar: document.getElementById("folderSidebar"),
    btnCloseSidebar: document.getElementById("btnCloseSidebar"),
    navAll: document.getElementById("navAll"),
    navRunning: document.getElementById("navRunning"),
    navPinned: document.getElementById("navPinned"),
    navRecent: document.getElementById("navRecent"),
    navSolved: document.getElementById("navSolved"),
    countAll: document.getElementById("countAll"),
    countRunning: document.getElementById("countRunning"),
    countPinned: document.getElementById("countPinned"),
    countRecent: document.getElementById("countRecent"),
    countSolved: document.getElementById("countSolved"),
    sidebarProgressText: document.getElementById("sidebarProgressText"),
    sidebarProgressBar: document.getElementById("sidebarProgressBar"),
    btnExportBackup: document.getElementById("btnExportBackup"),
    btnImportBackup: document.getElementById("btnImportBackup"),
    importBackupInput: document.getElementById("importBackupInput"),
    folderTreeContainer: document.getElementById("folderTreeContainer"),

    // Workspace Navigation, Overview, Search, Filters & Views
    connectionErrorBanner: document.getElementById("connectionErrorBanner"),
    connectionErrorText: document.getElementById("connectionErrorText"),
    btnRetryConnection: document.getElementById("btnRetryConnection"),
    breadcrumbBar: document.getElementById("breadcrumbBar"),
    subfolderChips: document.getElementById("subfolderChips"),
    homeOverview: document.getElementById("homeOverview"),
    domainBentoCards: document.getElementById("domainBentoCards"),
    quickLaunchStrip: document.getElementById("quickLaunchStrip"),
    searchInput: document.getElementById("searchInput"),
    clearSearch: document.getElementById("clearSearch"),
    kbdShortcutHint: document.getElementById("kbdShortcutHint"),
    btnFilterCve: document.getElementById("btnFilterCve"),
    btnFilterCached: document.getElementById("btnFilterCached"),
    btnFilterUnsolved: document.getElementById("btnFilterUnsolved"),
    sortSelect: document.getElementById("sortSelect"),
    btnViewGrid: document.getElementById("btnViewGrid"),
    btnViewTable: document.getElementById("btnViewTable"),
    activeFilterChips: document.getElementById("activeFilterChips"),
    displayedCount: document.getElementById("displayedCount"),
    activeFilterLabel: document.getElementById("activeFilterLabel"),
    topRangeLabel: document.getElementById("topRangeLabel"),
    btnPrevPageTop: document.getElementById("btnPrevPageTop"),
    btnNextPageTop: document.getElementById("btnNextPageTop"),
    btnManualRefresh: document.getElementById("btnManualRefresh"),
    catalogSkeleton: document.getElementById("catalogSkeleton"),
    labGrid: document.getElementById("labGrid"),
    labTableContainer: document.getElementById("labTableContainer"),
    paginationBar: document.getElementById("paginationBar"),
    btnPrevPage: document.getElementById("btnPrevPage"),
    pageInfo: document.getElementById("pageInfo"),
    btnNextPage: document.getElementById("btnNextPage"),
    btnToggleShowAll: document.getElementById("btnToggleShowAll"),

    // Command Palette Modal
    cmdPaletteModal: document.getElementById("cmdPaletteModal"),
    cmdPaletteInput: document.getElementById("cmdPaletteInput"),
    cmdPaletteResults: document.getElementById("cmdPaletteResults"),
    btnCloseCmdPalette: document.getElementById("btnCloseCmdPalette"),

    // Terminal modal
    terminalModal: document.getElementById("terminalModal"),
    termLabName: document.getElementById("termLabName"),
    termContainerSelect: document.getElementById("termContainerSelect"),
    termContainerBadge: document.getElementById("termContainerBadge"),
    btnTermToggleReadme: document.getElementById("btnTermToggleReadme"),
    terminalContainer: document.getElementById("terminalContainer"),
    termReadmePane: document.getElementById("termReadmePane"),
    btnTermClear: document.getElementById("btnTermClear"),
    btnCloseTerminal: document.getElementById("btnCloseTerminal"),

    // Logs modal
    logsModal: document.getElementById("logsModal"),
    logsLabName: document.getElementById("logsLabName"),
    logsContainerSelect: document.getElementById("logsContainerSelect"),
    logsSearchInput: document.getElementById("logsSearchInput"),
    chkAutoScroll: document.getElementById("chkAutoScroll"),
    btnCopyLogs: document.getElementById("btnCopyLogs"),
    btnCloseLogs: document.getElementById("btnCloseLogs"),
    logsContent: document.getElementById("logsContent"),

    // Inspector Drawer (slide-over, replaces old detailsModal)
    inspectorBackdrop: document.getElementById("inspectorBackdrop"),
    inspectorDrawer: document.getElementById("inspectorDrawer"),
    detailsLabTitle: document.getElementById("detailsLabTitle"),
    detailsLabPath: document.getElementById("detailsLabPath"),
    btnCloseDetails: document.getElementById("btnCloseDetails"),
    tabOverviewBtn: document.getElementById("tabOverviewBtn"),
    tabReadmeBtn: document.getElementById("tabReadmeBtn"),
    tabComposeBtn: document.getElementById("tabComposeBtn"),
    detailsOverviewContent: document.getElementById("detailsOverviewContent"),
    inspectorWalkthroughLink: document.getElementById(
      "inspectorWalkthroughLink",
    ),
    inspectorStatusBadge: document.getElementById("inspectorStatusBadge"),
    inspectorDescription: document.getElementById("inspectorDescription"),
    inspectorQuickActions: document.getElementById("inspectorQuickActions"),
    inspectorTtlWrap: document.getElementById("inspectorTtlWrap"),
    inspectorTtlRemaining: document.getElementById("inspectorTtlRemaining"),
    inspectorTtlSelect: document.getElementById("inspectorTtlSelect"),
    inspectorAttachBox: document.getElementById("inspectorAttachBox"),
    inspectorToolSelect: document.getElementById("inspectorToolSelect"),
    btnAttachTool: document.getElementById("btnAttachTool"),
    inspectorStartCmdLabel: document.getElementById("inspectorStartCmdLabel"),
    inspectorShellCmdLabel: document.getElementById("inspectorShellCmdLabel"),
    btnCopyStartCmd: document.getElementById("btnCopyStartCmd"),
    btnCopyShellCmd: document.getElementById("btnCopyShellCmd"),
    inspectorContainersList: document.getElementById("inspectorContainersList"),
    inspectorPortsList: document.getElementById("inspectorPortsList"),
    inspectorNetworkBox: document.getElementById("inspectorNetworkBox"),
    btnRefreshInspect: document.getElementById("btnRefreshInspect"),
    inspectorInspectContent: document.getElementById("inspectorInspectContent"),
    inspectorFilePath: document.getElementById("inspectorFilePath"),
    btnInspectFiles: document.getElementById("btnInspectFiles"),
    inspectorFilesOutput: document.getElementById("inspectorFilesOutput"),
    labNotesTextarea: document.getElementById("labNotesTextarea"),
    labNotesStatus: document.getElementById("labNotesStatus"),
    detailsReadmeContent: document.getElementById("detailsReadmeContent"),
    detailsComposePanel: document.getElementById("detailsComposePanel"),
    detailsComposeContent: document.getElementById("detailsComposeContent"),
    btnCopyCompose: document.getElementById("btnCopyCompose"),

    // Bulk operations modal
    bulkModal: document.getElementById("bulkModal"),
    btnCloseBulk: document.getElementById("btnCloseBulk"),
    bulkActionSelect: document.getElementById("bulkActionSelect"),
    bulkCategorySelect: document.getElementById("bulkCategorySelect"),
    btnBulkSelectAll: document.getElementById("btnBulkSelectAll"),
    btnBulkSelectNone: document.getElementById("btnBulkSelectNone"),
    bulkSelectedCount: document.getElementById("bulkSelectedCount"),
    bulkChecklist: document.getElementById("bulkChecklist"),
    bulkProgressStatus: document.getElementById("bulkProgressStatus"),
    btnExecuteBulk: document.getElementById("btnExecuteBulk"),

    // Telemetry modal
    systemModal: document.getElementById("systemModal"),
    btnCloseSystem: document.getElementById("btnCloseSystem"),
    dockerDfTable: document.getElementById("dockerDfTable"),
    dockerStatsTable: document.getElementById("dockerStatsTable"),
    dockerImagesTable: document.getElementById("dockerImagesTable"),
    btnSelectAllIdleImages: document.getElementById("btnSelectAllIdleImages"),
    btnClearSelectedImages: document.getElementById("btnClearSelectedImages"),
    btnRemoveSelectedImages: document.getElementById("btnRemoveSelectedImages"),
    btnPruneSystem: document.getElementById("btnPruneSystem"),
    btnResetDocker: document.getElementById("btnResetDocker"),
    dockerResetOutput: document.getElementById("dockerResetOutput"),
    dockerResetSummary: document.getElementById("dockerResetSummary"),
    dockerResetLog: document.getElementById("dockerResetLog"),
    btnClearResetLog: document.getElementById("btnClearResetLog"),

    // Confirmation modal
    confirmModal: document.getElementById("confirmModal"),
    confirmTitle: document.getElementById("confirmTitle"),
    confirmMessage: document.getElementById("confirmMessage"),
    confirmInputWrap: document.getElementById("confirmInputWrap"),
    confirmInputLabel: document.getElementById("confirmInputLabel"),
    confirmInput: document.getElementById("confirmInput"),
    btnConfirmCancel: document.getElementById("btnConfirmCancel"),
    btnConfirmOk: document.getElementById("btnConfirmOk"),

    // Toast container
    toastContainer: document.getElementById("toastContainer"),

    // Live Task Drawer
    taskDrawer: document.getElementById("taskDrawer"),
    taskProgressBar: document.getElementById("taskProgressBar"),
    taskPhaseBadge: document.getElementById("taskPhaseBadge"),
    taskTitle: document.getElementById("taskTitle"),
    taskSpeedBadge: document.getElementById("taskSpeedBadge"),
    taskBytesBadge: document.getElementById("taskBytesBadge"),
    taskElapsedBadge: document.getElementById("taskElapsedBadge"),
    taskEtaBadge: document.getElementById("taskEtaBadge"),
    btnTaskToggleExpand: document.getElementById("btnTaskToggleExpand"),
    taskToggleIcon: document.getElementById("taskToggleIcon"),
    taskToggleText: document.getElementById("taskToggleText"),
    btnTaskClose: document.getElementById("btnTaskClose"),
    taskDrawerBody: document.getElementById("taskDrawerBody"),
    taskItemsList: document.getElementById("taskItemsList"),
    taskLogOutput: document.getElementById("taskLogOutput"),
  };

  // ============================================================================
  // Inline SVGs for Ultra-Fast Rendering (Zero pop-in / 60fps across 800+ labs)
  // ============================================================================
  const ICONS = {
    play: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>`,
    square: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/></svg>`,
    restart: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
    pull: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M12 12v9"/><path d="m8 17 4 4 4-4"/></svg>`,
    terminal: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/></svg>`,
    logs: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>`,
    info: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
    externalLink: `<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
    spinner: `<svg class="w-3.5 h-3.5 animate-spin shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`,
    starOutline: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    starFilled: `<svg class="w-3.5 h-3.5 text-theme-accent shrink-0" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    folder: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
    folderOpen: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>`,
    chevronRight: `<svg class="w-3 h-3 transition-transform duration-150 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    chevronDown: `<svg class="w-3 h-3 transition-transform duration-150 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
    chevronUp: `<svg class="w-3 h-3 transition-transform duration-150 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`,
    shield: `<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>`,
    bookOpen: `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`,
    layers: `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/></svg>`,
    wrench: `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
    zap: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>`,
    checkOutline: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`,
    checkFilled: `<svg class="w-3.5 h-3.5 text-theme-running shrink-0" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm4.3 7.7-4.8 5.6a1 1 0 0 1-.74.34h-.03a1 1 0 0 1-.72-.3l-2.3-2.3a1 1 0 1 1 1.42-1.42l1.55 1.56 4.1-4.78a1 1 0 1 1 1.52 1.3Z"/></svg>`,
    video: `<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>`,
    reset: `<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`,
    hardDrive: `<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" x2="2" y1="12" y2="12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>`,
  };

  // ============================================================================
  // Human-Readable Folder Formatting
  // ============================================================================
  const FOLDER_LABEL_MAP = {
    Classes: "Classes",
    tools: "Tools Suite",
    "01_cyber_security_ethical_hacking": "01 · Ethical Hacking",
    "02_web_penetration_tester": "02 · Web Pentesting",
    "03_network_security": "03 · Network Security",
    "04_network_penetration_tester": "04 · Network Pentesting",
    "05_exploit_writing": "05 · Exploit Writing",
    "03_api_penetration_testing": "03 · API Pentesting",
    "06_owasp_top_10": "06 · OWASP Top 10",
    "07_08_09_10_auth_and_access_control": "Auth & Access Control",
    "09_http_request_smuggling": "09 · HTTP Smuggling",
    "11_ssti_template_injection": "11 · SSTI Injection",
    "12_13_14_15_client_side_attacks": "Client-Side Attacks",
    "12_cms_security": "12 · CMS Security",
    "15_websockets": "15 · WebSockets",
    "16_advanced_sql_injection": "16 · Advanced SQLi",
    "17_18_19_file_and_command_attacks": "File & Command Attacks",
    "17_insecure_deserialization": "17 · Deserialization",
    "20_21_24_server_side_ssrf_xxe_ssti": "Server-Side SSRF/XXE",
    "22_nosql_injection": "22 · NoSQL Injection",
    "25_prototype_pollution": "25 · Prototype Pollution",
    "27_race_conditions": "27 · Race Conditions",
    enterprise_middleware: "Enterprise Middleware",
    Real_World_Industry_Labs: "Industry Labs",
    "01_llm_ai_security": "01 · LLM & AI Security",
    "02_cloud_k8s_container_escape": "02 · Cloud & K8s Escape",
    "03_devsecops_ci_cd_poisoning": "03 · DevSecOps & CI/CD",
    "05_api_gateway_oauth_oidc": "05 · OAuth & API Gateway",
    "06_aws_cloud_security": "06 · AWS Cloud Security",
    "07_web3_smart_contracts": "07 · Web3 Contracts",
    "08_gcp_cloud_security": "08 · GCP Cloud Security",
    "09_infrastructure_server_cves": "09 · Infrastructure CVEs",
    "10_iot_firmware_hardware_hacking": "10 · IoT & Hardware",
  };

  const ACRONYM_MAP = {
    ai: "AI",
    api: "API",
    aws: "AWS",
    c2: "C2",
    cicd: "CI/CD",
    cms: "CMS",
    cors: "CORS",
    csrf: "CSRF",
    cve: "CVE",
    cves: "CVEs",
    db: "DB",
    dns: "DNS",
    ftp: "FTP",
    gcp: "GCP",
    grpc: "gRPC",
    http: "HTTP",
    https: "HTTPS",
    idor: "IDOR",
    iot: "IoT",
    json: "JSON",
    jwt: "JWT",
    k8s: "K8s",
    ldap: "LDAP",
    lfi: "LFI",
    llm: "LLM",
    nosql: "NoSQL",
    oauth: "OAuth",
    oidc: "OIDC",
    os: "OS",
    owasp: "OWASP",
    php: "PHP",
    rce: "RCE",
    smb: "SMB",
    soc: "SOC",
    sql: "SQL",
    sqli: "SQLi",
    ssh: "SSH",
    ssl: "SSL",
    ssrf: "SSRF",
    ssti: "SSTI",
    tcp: "TCP",
    tls: "TLS",
    udp: "UDP",
    waf: "WAF",
    web3: "Web3",
    websockets: "WebSockets",
    xml: "XML",
    xss: "XSS",
    xxe: "XXE",
  };

  function formatFolderLabel(segment) {
    if (!segment) return "";
    const raw = String(segment).trim();
    if (Object.prototype.hasOwnProperty.call(FOLDER_LABEL_MAP, raw)) {
      return FOLDER_LABEL_MAP[raw];
    }

    // Smart title-case fallback: handle leading NN_ prefix cleanly
    let prefix = "";
    let body = raw;
    const singlePrefixMatch = raw.match(/^(\d{2})_(.+)$/);
    if (singlePrefixMatch) {
      prefix = `${singlePrefixMatch[1]} · `;
      body = singlePrefixMatch[2];
    } else {
      const multiPrefixMatch = raw.match(/^(?:\d{2}_)+(.+)$/);
      if (multiPrefixMatch) {
        body = multiPrefixMatch[1];
      }
    }

    const minorWords = new Set([
      "and",
      "or",
      "of",
      "the",
      "in",
      "on",
      "to",
      "for",
      "with",
    ]);
    const words = body
      .replace(/[_-]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const formatted = words
      .map((w, idx) => {
        const lower = w.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(ACRONYM_MAP, lower)) {
          return ACRONYM_MAP[lower];
        }
        if (idx > 0 && minorWords.has(lower)) {
          return lower;
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(" ");

    return prefix + (formatted || raw);
  }

  function formatFolderPath(folderPath) {
    if (!folderPath) return "";
    return String(folderPath)
      .split("/")
      .filter(Boolean)
      .map((seg) => formatFolderLabel(seg))
      .join(" / ");
  }

  function formatCardTrackLabel(folderPath) {
    if (!folderPath) return "";
    const parts = String(folderPath).split("/").filter(Boolean);
    if (parts.length <= 2) {
      return parts.map((p) => formatFolderLabel(p)).join(" / ");
    }
    return parts
      .slice(-2)
      .map((p) => formatFolderLabel(p))
      .join(" / ");
  }

  // ============================================================================
  // Utility Functions
  // ============================================================================
  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function debounce(fn, delay = 150) {
    let timeoutId;
    return (...args) => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => fn.apply(null, args), delay);
    };
  }

  function refreshLucideIcons(root = document) {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      try {
        window.lucide.createIcons({ root });
      } catch (e) {
        console.warn("Lucide icon refresh error:", e);
      }
    }
  }

  function renderMarkdownInto(containerEl, markdownText, labName) {
    if (!containerEl) return;
    if (!markdownText) {
      containerEl.innerHTML = `<p class="text-theme-muted italic text-sm">No README documentation available for this lab.</p>`;
      return;
    }
    if (window.marked && typeof window.marked.parse === "function") {
      containerEl.innerHTML = window.marked.parse(markdownText, {
        gfm: true,
        breaks: true,
      });
      if (labName) {
        containerEl.querySelectorAll("img[src]").forEach((img) => {
          const src = img.getAttribute("src") || "";
          if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(src)) return;
          const clean = src.split(/[?#]/)[0].replace(/^\.\//, "");
          img.setAttribute(
            "src",
            `/api/labs/${encodeURIComponent(labName)}/asset/${clean.split("/").map(encodeURIComponent).join("/")}`,
          );
          img.classList.add("max-w-full");
        });
      }
      containerEl.querySelectorAll("a[href]").forEach((anchor) => {
        const href = anchor.getAttribute("href") || "";
        if (!href.startsWith("#")) {
          anchor.setAttribute("target", "_blank");
          anchor.setAttribute("rel", "noopener noreferrer");
        }
      });
    } else {
      const linked = escapeHtml(markdownText).replace(
        /https?:\/\/(?:(?!&(?:lt|gt|quot);)[^\s])+/g,
        '<a href="$&" target="_blank" rel="noopener noreferrer">$&</a>',
      );
      containerEl.innerHTML = `<pre class="whitespace-pre-wrap font-mono text-xs text-theme-secondary leading-relaxed">${linked}</pre>`;
    }
    window.dispatchEvent(
      new CustomEvent("cyberlab:markdown-rendered", {
        detail: { container: containerEl },
      }),
    );
  }

  // ============================================================================
  // URL Query Parameter Sync
  // ============================================================================
  function loadStateFromUrl() {
    const params = new URLSearchParams(window.location.search);

    const folder = params.get("folder");
    if (folder) {
      state.currentFolder = folder.replace(/^\/+|\/+$/g, "");
      expandFolderAncestors(state.currentFolder);
    }

    const q = params.get("q");
    if (q !== null) {
      state.searchQuery = q.trim().toLowerCase();
      if (DOM.searchInput) DOM.searchInput.value = q;
      if (DOM.clearSearch) {
        DOM.clearSearch.classList.toggle("hidden", !state.searchQuery);
      }
    }

    const view = params.get("view");
    if (view === "grid" || view === "table") {
      state.viewMode = view;
      writeStorageString(STORAGE_KEYS.VIEW_MODE, view);
    }

    const sort = params.get("sort");
    if (sort && ["running", "name", "port", "folder"].includes(sort)) {
      state.sortBy = sort;
      writeStorageString(STORAGE_KEYS.SORT_BY, sort);
    }

    const filter = params.get("filter");
    if (
      filter &&
      ["all", "running", "pinned", "recent", "solved", "tools"].includes(filter)
    ) {
      state.currentFilter = filter;
    }

    const cve = params.get("cve");
    if (cve === "1" || cve === "true") {
      state.filterHasCve = true;
    }
    const cached = params.get("cached");
    if (cached === "1" || cached === "true") {
      state.filterCachedOnly = true;
    }
    const unsolved = params.get("unsolved");
    if (unsolved === "1" || unsolved === "true") {
      state.filterUnsolvedOnly = true;
    }
  }

  function syncUrlParams() {
    try {
      const url = new URL(window.location.href);
      const params = url.searchParams;

      if (state.currentFolder) params.set("folder", state.currentFolder);
      else params.delete("folder");

      if (state.searchQuery) params.set("q", state.searchQuery);
      else params.delete("q");

      if (state.viewMode && state.viewMode !== "grid") {
        params.set("view", state.viewMode);
      } else {
        params.delete("view");
      }

      if (state.sortBy && state.sortBy !== "running") {
        params.set("sort", state.sortBy);
      } else {
        params.delete("sort");
      }

      if (state.currentFilter && state.currentFilter !== "all") {
        params.set("filter", state.currentFilter);
      } else {
        params.delete("filter");
      }

      if (state.filterHasCve) params.set("cve", "1");
      else params.delete("cve");

      if (state.filterCachedOnly) params.set("cached", "1");
      else params.delete("cached");

      if (state.filterUnsolvedOnly) params.set("unsolved", "1");
      else params.delete("unsolved");

      const nextUrl =
        url.pathname +
        (params.toString() ? `?${params.toString()}` : "") +
        url.hash;
      // Folder / quick-view changes are navigation (Back returns to them); search, sort and toggles are not.
      const prev = new URLSearchParams(window.location.search);
      const isNav = ["folder", "filter"].some(
        (k) => (prev.get(k) || "") !== (params.get(k) || ""),
      );
      window.history[isNav ? "pushState" : "replaceState"](null, "", nextUrl);
    } catch {
      // Ignore history API issues
    }
  }

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    state.currentFolder = (params.get("folder") || "").replace(/^\/+|\/+$/g, "");
    state.currentFilter = params.get("filter") || "all";
    state.currentPage = 1;
    expandFolderAncestors(state.currentFolder);
    updateSidebarNavUI();
    renderCatalog();
  });

  function expandFolderAncestors(folderPath) {
    if (!folderPath) return;
    const parts = folderPath.split("/").filter(Boolean);
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      state.expandedFolders.add(acc);
    }
    writeStorageJson(
      STORAGE_KEYS.EXPANDED_FOLDERS,
      Array.from(state.expandedFolders),
    );
  }

  // ============================================================================
  // Pinning & Recent Labs Persistence
  // ============================================================================
  function togglePinLab(labName) {
    if (!labName) return;
    if (state.pinnedLabs.has(labName)) {
      state.pinnedLabs.delete(labName);
      showToast(`Unpinned '${labName}'.`, "info", 2000);
    } else {
      state.pinnedLabs.add(labName);
      showToast(`Pinned '${labName}' to Quick Views.`, "success", 2000);
    }
    writeStorageJson(STORAGE_KEYS.PINNED, Array.from(state.pinnedLabs));
    updateSidebarCounts();
    renderCatalog();
  }

  function recordRecentLab(labName) {
    if (!labName) return;
    const next = [
      labName,
      ...state.recentLabs.filter((n) => n !== labName),
    ].slice(0, MAX_RECENT_LABS);
    state.recentLabs = next;
    writeStorageJson(STORAGE_KEYS.RECENT, next);
    updateSidebarCounts();
  }

  function toggleSolvedLab(labName) {
    if (!labName) return;
    if (state.solvedLabs.has(labName)) {
      state.solvedLabs.delete(labName);
      showToast(`Marked '${labName}' as unsolved.`, "info", 2000);
    } else {
      state.solvedLabs.add(labName);
      showToast(`Marked '${labName}' as Solved!`, "success", 2200);
    }
    writeStorageJson(STORAGE_KEYS.SOLVED, Array.from(state.solvedLabs));
    updateSidebarCounts();
    renderCatalog();
  }

  function exportProgressBackup() {
    const notes = {};
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith("cyberlab_notes_")) {
          const val = window.localStorage.getItem(k);
          if (val) notes[k.slice("cyberlab_notes_".length)] = val;
        }
      }
    } catch {}
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      theme: readStorageString("cyberlab_theme", "ember"),
      pinned: Array.from(state.pinnedLabs),
      solved: Array.from(state.solvedLabs),
      recent: state.recentLabs,
      notes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cyberlab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(
      `Exported ${payload.solved.length} solved, ${payload.pinned.length} pinned, and ${Object.keys(notes).length} note(s).`,
      "success",
    );
  }

  function importProgressBackupFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || "{}"));
        if (Array.isArray(data.pinned)) {
          data.pinned.forEach((n) => state.pinnedLabs.add(String(n)));
          writeStorageJson(STORAGE_KEYS.PINNED, Array.from(state.pinnedLabs));
        }
        if (Array.isArray(data.solved)) {
          data.solved.forEach((n) => state.solvedLabs.add(String(n)));
          writeStorageJson(STORAGE_KEYS.SOLVED, Array.from(state.solvedLabs));
        }
        if (data.notes && typeof data.notes === "object") {
          for (const [lab, content] of Object.entries(data.notes)) {
            writeStorageString(`cyberlab_notes_${lab}`, String(content));
          }
        }
        updateSidebarCounts();
        renderCatalog();
        showToast("CyberLab backup imported successfully.", "success");
      } catch (err) {
        showToast(`Invalid backup JSON: ${err.message}`, "error");
      }
    };
    reader.readAsText(file);
  }

  if (DOM.btnExportBackup) {
    DOM.btnExportBackup.addEventListener("click", exportProgressBackup);
  }
  if (DOM.btnImportBackup && DOM.importBackupInput) {
    DOM.btnImportBackup.addEventListener("click", () =>
      DOM.importBackupInput.click(),
    );
    DOM.importBackupInput.addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importProgressBackupFile(f);
      e.target.value = "";
    });
  }

  // ============================================================================
  // Toast Notifications
  // ============================================================================
  function showToast(message, type = "info", duration = 4000) {
    if (!DOM.toastContainer) return;

    const toast = document.createElement("div");
    toast.className =
      "pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-sans surface-rail border shadow-xl transition-[opacity,transform] duration-300 opacity-0 translate-y-2 max-w-md";

    let iconSvg = "";
    let borderClass = "";

    if (type === "success") {
      borderClass = "border-[var(--running-border)] text-theme-primary";
      iconSvg = `<svg class="w-4 h-4 text-theme-running shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
    } else if (type === "error") {
      borderClass = "border-[var(--danger-border)] text-theme-primary";
      iconSvg = `<svg class="w-4 h-4 text-theme-danger shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
    } else if (type === "warning") {
      borderClass = "border-[var(--warning-border)] text-theme-primary";
      iconSvg = `<svg class="w-4 h-4 text-theme-warning shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
    } else {
      borderClass = "border-[var(--accent-border)] text-theme-primary";
      iconSvg = `<svg class="w-4 h-4 text-theme-accent shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
    }

    toast.className += ` ${borderClass}`;
    toast.innerHTML = `
      ${iconSvg}
      <span class="flex-1 leading-normal select-text break-words whitespace-pre-line">${escapeHtml(message)}</span>
      <button type="button" class="text-theme-muted hover:text-theme-primary p-1 shrink-0 ml-1">&times;</button>
    `;

    const closeBtn = toast.querySelector("button");
    const dismiss = () => {
      toast.classList.add("opacity-0", "translate-y-2");
      setTimeout(() => {
        if (toast.parentElement) toast.parentElement.removeChild(toast);
      }, 300);
    };

    closeBtn.addEventListener("click", dismiss);
    DOM.toastContainer.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.remove("opacity-0", "translate-y-2");
    });

    if (duration > 0) {
      setTimeout(dismiss, duration);
    }
  }

  // ============================================================================
  // Confirmation Dialog Helper
  // ============================================================================
  function syncConfirmButtonState() {
    if (!DOM.btnConfirmOk) return;
    if (!state.confirmRequiredText) {
      DOM.btnConfirmOk.disabled = false;
      return;
    }
    const typed = DOM.confirmInput ? DOM.confirmInput.value.trim() : "";
    DOM.btnConfirmOk.disabled = typed !== state.confirmRequiredText;
  }

  function showConfirm(
    title,
    message,
    onConfirm,
    okLabel = "Confirm",
    options = {},
  ) {
    if (!DOM.confirmModal) return;
    DOM.confirmTitle.textContent = title;
    DOM.confirmMessage.textContent = message;
    if (DOM.btnConfirmOk) DOM.btnConfirmOk.textContent = okLabel;
    state.confirmCallback = onConfirm;
    state.confirmRequiredText = options.requireText || null;

    if (DOM.confirmInputWrap && DOM.confirmInput && DOM.confirmInputLabel) {
      if (state.confirmRequiredText) {
        DOM.confirmInputLabel.textContent =
          options.inputLabel ||
          `Type ${state.confirmRequiredText} to continue:`;
        DOM.confirmInput.value = "";
        DOM.confirmInput.placeholder = state.confirmRequiredText;
        DOM.confirmInputWrap.classList.remove("hidden");
      } else {
        DOM.confirmInputWrap.classList.add("hidden");
        DOM.confirmInput.value = "";
      }
    }

    syncConfirmButtonState();
    DOM.confirmModal.classList.remove("hidden");

    if (state.confirmRequiredText && DOM.confirmInput) {
      requestAnimationFrame(() => DOM.confirmInput.focus());
    }
  }

  function hideConfirm() {
    if (!DOM.confirmModal) return;
    DOM.confirmModal.classList.add("hidden");
    state.confirmCallback = null;
    state.confirmRequiredText = null;
    if (DOM.confirmInputWrap) DOM.confirmInputWrap.classList.add("hidden");
    if (DOM.confirmInput) DOM.confirmInput.value = "";
    if (DOM.btnConfirmOk) DOM.btnConfirmOk.disabled = false;
  }

  if (DOM.confirmInput) {
    DOM.confirmInput.addEventListener("input", syncConfirmButtonState);
    DOM.confirmInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && DOM.btnConfirmOk && !DOM.btnConfirmOk.disabled) {
        e.preventDefault();
        DOM.btnConfirmOk.click();
      }
    });
  }

  if (DOM.btnConfirmCancel) {
    DOM.btnConfirmCancel.addEventListener("click", hideConfirm);
  }
  if (DOM.btnConfirmOk) {
    DOM.btnConfirmOk.addEventListener("click", async () => {
      if (state.confirmRequiredText) {
        const typed = DOM.confirmInput ? DOM.confirmInput.value.trim() : "";
        if (typed !== state.confirmRequiredText) return;
      }
      const cb = state.confirmCallback;
      hideConfirm();
      if (typeof cb === "function") {
        try {
          await cb();
        } catch (e) {
          console.error("Confirm action failed:", e);
        }
      }
    });
  }

  // ============================================================================
  // REST API Client
  // ============================================================================
  async function apiFetch(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `HTTP ${res.status}: ${res.statusText}`;
      try {
        const body = await res.json();
        if (body && body.detail) detail = body.detail;
      } catch (_) {}
      throw new Error(detail);
    }
    return await res.json();
  }

  async function apiPost(url, body = null) {
    const options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    };
    if (body !== null) {
      options.body = JSON.stringify(body);
    }
    return apiFetch(url, options);
  }

  // ============================================================================
  // Data Fetching & Sync
  // ============================================================================
  function buildFolderTreeFromLabs(labs) {
    const rootChildren = new Map();
    for (const lab of labs) {
      const fp =
        lab.folder_path ||
        (lab.rel_path ? lab.rel_path.split("/").slice(0, -1).join("/") : "");
      if (!fp) continue;
      const parts = fp.split("/").filter(Boolean);
      let currentMap = rootChildren;
      let acc = "";
      let lastNode = null;
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        if (!currentMap.has(part)) {
          currentMap.set(part, {
            name: part,
            path: acc,
            directCount: 0,
            childrenMap: new Map(),
          });
        }
        lastNode = currentMap.get(part);
        currentMap = lastNode.childrenMap;
      }
      if (lastNode) lastNode.directCount += 1;
    }

    function finalize(node) {
      const children = Array.from(node.childrenMap.values())
        .sort((a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        )
        .map(finalize);
      const count =
        node.directCount + children.reduce((sum, c) => sum + c.count, 0);
      return { name: node.name, path: node.path, count, children };
    }

    const preferred = ["Classes", "Real_World_Industry_Labs", "tools"];
    const ordered = [];
    for (const p of preferred) {
      if (rootChildren.has(p)) ordered.push(finalize(rootChildren.get(p)));
    }
    const rest = Array.from(rootChildren.keys())
      .filter((k) => !preferred.includes(k))
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    for (const k of rest) {
      ordered.push(finalize(rootChildren.get(k)));
    }
    return ordered;
  }

  async function fetchAllData(silent = false) {
    if (state.isPolling) return;
    state.isPolling = true;

    try {
      const needCategories =
        !silent ||
        state.categories.length === 0 ||
        state.folderTree.length === 0;
      const [categoriesRes, labsRes, statsRes] = await Promise.all([
        needCategories ? apiFetch("/api/categories") : Promise.resolve(null),
        apiFetch("/api/labs"),
        apiFetch("/api/system/stats?quick=true"),
      ]);

      if (categoriesRes) {
        state.categories = categoriesRes.categories || [];
        state.folderTree =
          Array.isArray(categoriesRes.folder_tree) &&
          categoriesRes.folder_tree.length > 0
            ? categoriesRes.folder_tree
            : buildFolderTreeFromLabs(labsRes.labs || []);
      }
      state.allLabs = labsRes.labs || [];
      state.systemStats = statsRes || null;
      state.hasLoadedOnce = true;
      state.lastFetchError = null;

      // Hide skeleton & offline banner
      if (DOM.catalogSkeleton) DOM.catalogSkeleton.classList.add("hidden");
      if (DOM.connectionErrorBanner) {
        DOM.connectionErrorBanner.classList.add("hidden");
      }

      updateTelemetryHUD();
      updateSidebarCounts();

      const newSignature = computeStatusSignature(state.allLabs);
      const signatureChanged = newSignature !== state.statusSignature;
      state.statusSignature = newSignature;

      if (!silent || categoriesRes) {
        renderCatalog();
      } else if (signatureChanged) {
        renderResultsOnly();
      }
      window.dispatchEvent(
        new CustomEvent("cyberlab:data-updated", {
          detail: { labs: state.allLabs, categories: state.categories },
        }),
      );
    } catch (err) {
      state.lastFetchError = err.message || "Network error";
      if (DOM.catalogSkeleton) DOM.catalogSkeleton.classList.add("hidden");
      if (DOM.connectionErrorBanner) {
        DOM.connectionErrorBanner.classList.remove("hidden");
      }
      if (DOM.connectionErrorText) {
        DOM.connectionErrorText.textContent = `Connection lost with CyberLab API backend (${state.lastFetchError}). Container status may be stale.`;
      }
      if (!state.hasLoadedOnce) {
        renderCatalog();
      }
      if (!silent) {
        console.error("Failed to fetch CyberLab data:", err);
        showToast(`Failed to load data: ${err.message}`, "error");
      }
    } finally {
      state.isPolling = false;
    }
  }

  function computeStatusSignature(labs) {
    return labs
      .map((l) => {
        const running = l.status && l.status.running ? 1 : 0;
        const cached = l.status && l.status.cached ? 1 : 0;
        const ttl =
          l.status &&
          l.status.ttl_remaining_sec !== null &&
          l.status.ttl_remaining_sec !== undefined
            ? Math.ceil(l.status.ttl_remaining_sec / 60)
            : "";
        const cCount =
          l.status && Array.isArray(l.status.containers)
            ? l.status.containers.length
            : 0;
        const busy = state.activeLabActions.has(l.name) ? "b" : "i";
        return `${l.name}:${running}:${cached}:${ttl}:${cCount}:${busy}`;
      })
      .join("|");
  }

  // Update Top HUD Bar
  function updateTelemetryHUD() {
    const totalCount = state.allLabs.length;
    const activeCount = state.allLabs.filter(
      (l) => l.status && l.status.running,
    ).length;

    if (DOM.activeCountBadge) DOM.activeCountBadge.textContent = activeCount;
    if (DOM.totalCountBadge) DOM.totalCountBadge.textContent = totalCount;

    if (DOM.btnStopAll) {
      DOM.btnStopAll.classList.toggle("danger-badge", activeCount > 0);
      DOM.btnStopAll.classList.toggle("btn-ghost", activeCount === 0);
      DOM.btnStopAll.classList.toggle("text-theme-muted", activeCount === 0);
    }

    if (DOM.runningPulse) {
      if (activeCount > 0) {
        DOM.runningPulse.className =
          "w-2 h-2 rounded-full bg-[var(--running)] status-pulse-running shrink-0";
      } else {
        DOM.runningPulse.className =
          "w-2 h-2 rounded-full bg-[var(--text-muted)] shrink-0";
      }
    }

    if (state.systemStats) {
      if (DOM.containersCountBadge) {
        const totalContainers =
          state.systemStats.running_containers_count !== undefined
            ? state.systemStats.running_containers_count
            : Array.isArray(state.systemStats.container_stats)
              ? state.systemStats.container_stats.length
              : 0;
        DOM.containersCountBadge.textContent = totalContainers;
      }
      if (DOM.diskFreeBadge) {
        const free = state.systemStats.host_disk_free_gb;
        const total = state.systemStats.host_disk_total_gb;
        DOM.diskFreeBadge.textContent =
          free !== undefined ? `${free} GB / ${total || "?"} GB` : "-- GB";
      }
    }
  }

  function updateSidebarCounts() {
    const totalCount = state.allLabs.length;
    const runningCount = state.allLabs.filter(
      (l) => l.status && l.status.running,
    ).length;
    const labSet = new Set(state.allLabs.map((l) => l.name));
    const pinnedCount =
      state.allLabs.length > 0
        ? Array.from(state.pinnedLabs).filter((n) => labSet.has(n)).length
        : state.pinnedLabs.size;
    const recentCount =
      state.allLabs.length > 0
        ? state.recentLabs.filter((n) => labSet.has(n)).length
        : state.recentLabs.length;
    const solvedCount =
      state.allLabs.length > 0
        ? Array.from(state.solvedLabs).filter((n) => labSet.has(n)).length
        : state.solvedLabs.size;

    if (DOM.countAll) DOM.countAll.textContent = totalCount;
    if (DOM.countRunning) {
      DOM.countRunning.textContent = runningCount;
      DOM.countRunning.classList.toggle("text-theme-running", runningCount > 0);
      DOM.countRunning.classList.toggle("text-theme-muted", runningCount === 0);
    }
    if (DOM.countPinned) DOM.countPinned.textContent = pinnedCount;
    if (DOM.countRecent) DOM.countRecent.textContent = recentCount;
    if (DOM.countSolved) {
      DOM.countSolved.textContent = solvedCount;
      DOM.countSolved.classList.toggle("text-theme-running", solvedCount > 0);
      DOM.countSolved.classList.toggle("text-theme-muted", solvedCount === 0);
    }

    const pct =
      totalCount > 0
        ? Math.min(100, Math.round((solvedCount / totalCount) * 100))
        : 0;
    if (DOM.sidebarProgressText) {
      DOM.sidebarProgressText.textContent = `${solvedCount} / ${totalCount} (${pct}%)`;
    }
    if (DOM.sidebarProgressBar) {
      DOM.sidebarProgressBar.style.width = `${pct}%`;
    }
  }

  if (DOM.btnContainersBadge) {
    DOM.btnContainersBadge.addEventListener("click", () => {
      if (DOM.btnOpenTelemetry) DOM.btnOpenTelemetry.click();
    });
  }

  if (DOM.btnRetryConnection) {
    DOM.btnRetryConnection.addEventListener("click", () => {
      fetchAllData(false);
    });
  }

  // ============================================================================
  // Mobile Sidebar Drawer Controls
  // ============================================================================
  function openMobileSidebar() {
    if (!DOM.folderSidebar) return;
    DOM.folderSidebar.classList.remove("-translate-x-full");
    if (DOM.mobileSidebarBackdrop) {
      DOM.mobileSidebarBackdrop.classList.remove("hidden");
    }
  }

  function closeMobileSidebar() {
    if (!DOM.folderSidebar) return;
    DOM.folderSidebar.classList.add("-translate-x-full");
    if (DOM.mobileSidebarBackdrop) {
      DOM.mobileSidebarBackdrop.classList.add("hidden");
    }
  }

  if (DOM.btnMobileSidebar) {
    DOM.btnMobileSidebar.addEventListener("click", openMobileSidebar);
  }
  // Drawer buttons that stand in for header actions hidden on mobile
  document.addEventListener("click", (e) => {
    const proxy = e.target.closest("[data-proxy-click]");
    if (!proxy) return;
    closeMobileSidebar();
    const target = document.getElementById(proxy.dataset.proxyClick);
    if (target) target.click();
  });

  if (DOM.btnCloseSidebar) {
    DOM.btnCloseSidebar.addEventListener("click", closeMobileSidebar);
  }
  if (DOM.mobileSidebarBackdrop) {
    DOM.mobileSidebarBackdrop.addEventListener("click", closeMobileSidebar);
  }

  // ============================================================================
  // Sidebar Quick Views & Hierarchical Folder Tree
  // ============================================================================
  function updateSidebarNavUI() {
    const navButtons = [
      { el: DOM.navAll, key: "all" },
      { el: DOM.navRunning, key: "running" },
      { el: DOM.navPinned, key: "pinned" },
      { el: DOM.navRecent, key: "recent" },
      { el: DOM.navSolved, key: "solved" },
    ];
    for (const item of navButtons) {
      if (!item.el) continue;
      const isActive = !state.currentFolder && state.currentFilter === item.key;
      item.el.classList.toggle("active", isActive);
    }
  }

  // The task drawer is fixed to the bottom; pad <main> so it never hides card buttons.
  if (DOM.taskDrawer) {
    new ResizeObserver(() => {
      const h = DOM.taskDrawer.offsetHeight;
      document.querySelector("main").style.paddingBottom = h ? `${h}px` : "";
    }).observe(DOM.taskDrawer);
  }

  // Container logs carry terminal colour codes the <pre> viewer cannot render.
  const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;

  function selectQuickView(filterKey) {
    state.currentFilter = filterKey;
    state.currentFolder = "";
    state.currentPage = 1;
    syncUrlParams();
    closeMobileSidebar();
    renderCatalog();
  }

  if (DOM.navAll)
    DOM.navAll.addEventListener("click", () => selectQuickView("all"));
  if (DOM.navRunning)
    DOM.navRunning.addEventListener("click", () => selectQuickView("running"));
  if (DOM.navPinned)
    DOM.navPinned.addEventListener("click", () => selectQuickView("pinned"));
  if (DOM.navRecent)
    DOM.navRecent.addEventListener("click", () => selectQuickView("recent"));
  if (DOM.navSolved)
    DOM.navSolved.addEventListener("click", () => selectQuickView("solved"));

  function computeFolderRunningStats() {
    const map = new Map();
    for (const lab of state.allLabs) {
      const isRun = Boolean(lab.status && lab.status.running);
      const isSol = state.solvedLabs.has(lab.name);
      if (!isRun && !isSol) continue;
      const fp =
        lab.folder_path ||
        (lab.rel_path ? lab.rel_path.split("/").slice(0, -1).join("/") : "");
      if (!fp) continue;
      const parts = fp.split("/").filter(Boolean);
      const containersCount = isRun
        ? (lab.status.containers && lab.status.containers.length) ||
          lab.status.count ||
          1
        : 0;
      let acc = "";
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        const cur = map.get(acc) || { labs: 0, containers: 0, solved: 0 };
        if (isRun) {
          cur.labs += 1;
          cur.containers += containersCount;
        }
        if (isSol) {
          cur.solved += 1;
        }
        map.set(acc, cur);
      }
    }
    return map;
  }

  function renderFolderTree() {
    if (!DOM.folderTreeContainer) return;
    if (!state.hasLoadedOnce && state.folderTree.length === 0) return;

    if (state.folderTree.length === 0) {
      DOM.folderTreeContainer.innerHTML = `<div class="px-3 py-4 text-theme-muted text-xs">No directories indexed.</div>`;
      return;
    }

    const runningMap = computeFolderRunningStats();

    function renderNodes(nodes, depth) {
      let html = "";
      for (const node of nodes) {
        const hasChildren =
          Array.isArray(node.children) && node.children.length > 0;
        const isExpanded = state.expandedFolders.has(node.path);
        const isActive = state.currentFolder === node.path;
        const runStats = runningMap.get(node.path);
        const padLeft = depth * 10 + 4;

        const displayLabel = formatFolderLabel(node.name);
        const toggleBtn = hasChildren
          ? `<button type="button" data-tree-toggle="${escapeHtml(node.path)}" aria-expanded="${isExpanded}" aria-label="Toggle ${escapeHtml(displayLabel)}" class="p-0.5 rounded surface-hover text-theme-muted hover:text-theme-primary shrink-0">
              ${isExpanded ? ICONS.chevronDown : ICONS.chevronRight}
            </button>`
          : `<span class="w-2 shrink-0 inline-block"></span>`;

        const folderIcon =
          hasChildren && isExpanded ? ICONS.folderOpen : ICONS.folder;

        const hasRunning = runStats && runStats.labs > 0;
        const activeIndicator = hasRunning
          ? `<span class="inline-flex items-center gap-1 shrink-0" title="${runStats.labs} running lab(s), ${runStats.containers} container(s)">
              <span class="w-1.5 h-1.5 rounded-full bg-[var(--running)]"></span>
              <span class="text-[11px] font-semibold text-theme-running tabular-nums">${runStats.labs}</span>
            </span>`
          : "";
        const countDisplay =
          runStats && runStats.solved > 0
            ? `${runStats.solved}/${node.count}`
            : `${node.count}`;

        html += `
          <div class="tree-branch">
            <div class="tree-node-row ${isActive ? "active font-semibold" : ""} flex items-center justify-between gap-1.5 pr-2 py-1.5 rounded-lg cursor-pointer select-none" style="padding-left: ${padLeft}px" data-tree-select="${escapeHtml(node.path)}" title="${escapeHtml(node.path)}">
              <div class="flex items-center gap-1.5 min-w-0 flex-1">
                ${toggleBtn}
                <span class="${isActive ? "text-theme-accent" : hasRunning ? "text-theme-running" : "text-theme-muted"}">${folderIcon}</span>
                <span class="truncate text-[13px]">${escapeHtml(displayLabel)}</span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                ${activeIndicator}
                <span class="text-[11px] tabular-nums ${isActive ? "text-theme-accent" : "text-theme-muted"}">${countDisplay}</span>
              </div>
            </div>
            ${hasChildren && isExpanded ? `<div class="space-y-0.5">${renderNodes(node.children, depth + 1)}</div>` : ""}
          </div>
        `;
      }
      return html;
    }

    DOM.folderTreeContainer.innerHTML = renderNodes(state.folderTree, 0);
  }

  function selectFolder(folderPath, expandTarget = true) {
    const clean = (folderPath || "").replace(/^\/+|\/+$/g, "");
    state.currentFolder = clean;
    if (clean) {
      state.currentFilter = "all";
      expandFolderAncestors(clean);
      if (expandTarget) {
        state.expandedFolders.add(clean);
        writeStorageJson(
          STORAGE_KEYS.EXPANDED_FOLDERS,
          Array.from(state.expandedFolders),
        );
      }
    }
    state.currentPage = 1;
    syncUrlParams();
    closeMobileSidebar();
    renderCatalog();
  }

  function toggleFolderExpand(folderPath) {
    if (!folderPath) return;
    if (state.expandedFolders.has(folderPath)) {
      state.expandedFolders.delete(folderPath);
    } else {
      state.expandedFolders.add(folderPath);
    }
    writeStorageJson(
      STORAGE_KEYS.EXPANDED_FOLDERS,
      Array.from(state.expandedFolders),
    );
    renderFolderTree();
  }

  if (DOM.folderTreeContainer) {
    DOM.folderTreeContainer.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest("[data-tree-toggle]");
      if (toggleBtn) {
        e.stopPropagation();
        toggleFolderExpand(toggleBtn.dataset.treeToggle);
        return;
      }
      const selectRow = e.target.closest("[data-tree-select]");
      if (selectRow) {
        selectFolder(selectRow.dataset.treeSelect, true);
      }
    });
  }

  // ============================================================================
  // Breadcrumb Bar & Subfolder Quick-Jump Chips
  // ============================================================================
  function findTreeNode(path) {
    if (!path) return null;
    const parts = path.split("/").filter(Boolean);
    let currentList = state.folderTree;
    let found = null;
    for (const part of parts) {
      found = (currentList || []).find((n) => n.name === part) || null;
      if (!found) return null;
      currentList = found.children || [];
    }
    return found;
  }

  function renderBreadcrumbs() {
    if (!DOM.breadcrumbBar) return;

    // Keep root All Labs clean — only display breadcrumbs inside a folder or quick filter
    if (!state.currentFolder && state.currentFilter === "all") {
      DOM.breadcrumbBar.classList.add("hidden");
      DOM.breadcrumbBar.innerHTML = "";
      return;
    }

    DOM.breadcrumbBar.classList.remove("hidden");

    const filterTitles = {
      running: "Running Now",
      pinned: "Pinned Labs",
      recent: "Recently Used",
      solved: "Solved Labs",
      tools: "Tools Suite",
    };

    const crumbs = [
      `<button type="button" data-crumb-folder="" class="px-2.5 py-1 rounded-lg transition-colors btn-ghost text-xs font-medium">All Labs</button>`,
    ];

    if (state.currentFolder) {
      const parts = state.currentFolder.split("/").filter(Boolean);
      let acc = "";
      parts.forEach((part, idx) => {
        acc = acc ? `${acc}/${part}` : part;
        const isLast = idx === parts.length - 1;
        const label = formatFolderLabel(part);
        crumbs.push(`<span class="text-theme-muted select-none">/</span>`);
        crumbs.push(
          `<button type="button" data-crumb-folder="${escapeHtml(acc)}" class="px-2.5 py-1 rounded-lg text-xs transition-colors ${
            isLast ? "accent-badge font-semibold" : "btn-ghost font-medium"
          }" title="${escapeHtml(acc)}">${escapeHtml(label)}</button>`,
        );
      });
    } else if (state.currentFilter !== "all") {
      crumbs.push(`<span class="text-theme-muted select-none">/</span>`);
      crumbs.push(
        `<span class="px-2.5 py-1 rounded-lg text-xs accent-badge font-semibold">${escapeHtml(
          filterTitles[state.currentFilter] || state.currentFilter,
        )}</span>`,
      );
    }

    DOM.breadcrumbBar.innerHTML = crumbs.join("");
  }

  if (DOM.breadcrumbBar) {
    DOM.breadcrumbBar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-crumb-folder]");
      if (!btn) return;
      const target = btn.dataset.crumbFolder;
      if (!target) {
        selectQuickView("all");
      } else {
        selectFolder(target, true);
      }
    });
  }

  function renderSubfolderChips() {
    if (!DOM.subfolderChips) return;

    if (isRootOverviewVisible()) {
      DOM.subfolderChips.classList.add("hidden");
      DOM.subfolderChips.innerHTML = "";
      return;
    }

    let children = [];
    if (state.currentFolder) {
      const node = findTreeNode(state.currentFolder);
      children = node && Array.isArray(node.children) ? node.children : [];
    } else if (state.currentFilter === "all") {
      children = state.folderTree || [];
    }

    if (children.length === 0) {
      DOM.subfolderChips.classList.add("hidden");
      DOM.subfolderChips.innerHTML = "";
      return;
    }

    const runningMap = computeFolderRunningStats();
    DOM.subfolderChips.classList.remove("hidden");
    DOM.subfolderChips.innerHTML = children
      .map((child) => {
        const runStats = runningMap.get(child.path);
        const label = formatFolderLabel(child.name);
        const runDot = runStats
          ? `<span class="w-1.5 h-1.5 rounded-full bg-[var(--running)] shrink-0" title="${runStats.labs} running"></span>`
          : "";
        return `
          <button type="button" data-jump-chip="${escapeHtml(child.path)}" title="${escapeHtml(child.path)}" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg btn-ghost text-xs font-medium">
            ${runDot}
            <span class="text-theme-accent">${ICONS.folder}</span>
            <span>${escapeHtml(label)}</span>
            <span class="text-[11px] text-theme-muted tabular-nums">${child.count}</span>
          </button>
        `;
      })
      .join("");
  }

  if (DOM.subfolderChips) {
    DOM.subfolderChips.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-jump-chip]");
      if (!btn) return;
      selectFolder(btn.dataset.jumpChip, true);
    });
  }

  // ============================================================================
  // Toolbar Controls: Search, CVE Filter, Sort, View Mode, Active Chips
  // ============================================================================
  const onSearchInput = debounce((e) => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    state.currentPage = 1;
    if (DOM.clearSearch) {
      DOM.clearSearch.classList.toggle("hidden", !state.searchQuery);
    }
    syncUrlParams();
    renderResultsOnly();
  }, 150);

  if (DOM.searchInput) {
    DOM.searchInput.addEventListener("input", onSearchInput);
  }
  if (DOM.clearSearch) {
    DOM.clearSearch.addEventListener("click", () => {
      if (DOM.searchInput) {
        DOM.searchInput.value = "";
        DOM.searchInput.focus();
      }
      state.searchQuery = "";
      state.currentPage = 1;
      DOM.clearSearch.classList.add("hidden");
      syncUrlParams();
      renderResultsOnly();
    });
  }

  function isRootOverviewVisible() {
    return (
      state.hasLoadedOnce &&
      state.currentFilter === "all" &&
      !state.currentFolder &&
      !state.searchQuery &&
      !state.filterHasCve &&
      !state.filterCachedOnly &&
      !state.filterUnsolvedOnly &&
      state.allLabs.length > 0
    );
  }

  function renderHomeOverview() {
    if (!DOM.homeOverview) return;
    if (!isRootOverviewVisible()) {
      DOM.homeOverview.classList.add("hidden");
      return;
    }

    DOM.homeOverview.classList.remove("hidden");

    if (DOM.domainBentoCards) {
      const runningMap = computeFolderRunningStats();
      const treeMap = new Map(
        (state.folderTree || []).map((node) => [node.name, node]),
      );

      const getDomainStats = (folderKey, categoryFallback) => {
        const node = treeMap.get(folderKey);
        const count = node
          ? node.count
          : state.allLabs.filter((l) => {
              const fp = l.folder_path || "";
              return (
                fp === folderKey ||
                fp.startsWith(`${folderKey}/`) ||
                (categoryFallback && l.category === categoryFallback)
              );
            }).length;
        const runInfo = runningMap.get(folderKey);
        const runningCount = runInfo
          ? runInfo.labs
          : state.allLabs.filter((l) => {
              if (!l.status || !l.status.running) return false;
              const fp = l.folder_path || "";
              return (
                fp === folderKey ||
                fp.startsWith(`${folderKey}/`) ||
                (categoryFallback && l.category === categoryFallback)
              );
            }).length;
        const solvedCount = runInfo ? runInfo.solved : 0;
        return { count, runningCount, solvedCount };
      };

      const domains = [
        {
          key: "Classes",
          title: "Classes",
          description:
            "Guided ethical hacking, web, API, network & exploit tracks",
          icon: ICONS.bookOpen,
          iconColor: "domain-icon",
          stats: getDomainStats("Classes", null),
        },
        {
          key: "Real_World_Industry_Labs",
          title: "Industry Labs",
          description: "Cloud, K8s, LLM/AI, DevSecOps, Web3 & enterprise CVEs",
          icon: ICONS.layers,
          iconColor: "domain-icon",
          stats: getDomainStats("Real_World_Industry_Labs", null),
        },
        {
          key: "tools",
          title: "Tools Suite",
          description: "Standalone offensive, defensive & analysis containers",
          icon: ICONS.wrench,
          iconColor: "domain-icon",
          stats: getDomainStats("tools", "09_tools"),
        },
      ];

      DOM.domainBentoCards.innerHTML = domains
        .map((d) => {
          const runningPill =
            d.stats.runningCount > 0
              ? `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold running-badge tabular-nums">
                  <span class="w-1.5 h-1.5 rounded-full bg-[var(--running)]"></span>
                  <span>${d.stats.runningCount} running</span>
                </span>`
              : `<span class="text-xs font-medium text-theme-muted tabular-nums">${d.stats.solvedCount > 0 ? `${d.stats.solvedCount} / ` : ""}${d.stats.count} labs</span>`;

          return `
            <button type="button" data-overview-folder="${escapeHtml(d.key)}" class="domain-bento-card p-3 md:p-4 text-left flex flex-col justify-between gap-1 md:gap-3 group">
              <div class="flex flex-col md:flex-row items-start justify-between gap-1 md:gap-3">
                <div class="flex items-center gap-2.5 min-w-0 max-w-full">
                  <span class="hidden md:flex w-8 h-8 rounded-lg ${d.iconColor} items-center justify-center shrink-0">
                    ${d.icon}
                  </span>
                  <span class="text-sm font-semibold text-theme-primary group-hover:text-theme-accent transition-colors truncate">
                    ${escapeHtml(d.title)}
                  </span>
                </div>
                <div class="shrink-0">${runningPill}</div>
              </div>
              <div class="hidden md:flex items-end justify-between gap-2">
                <p class="text-xs text-theme-muted leading-relaxed line-clamp-2">
                  ${escapeHtml(d.description)}
                </p>
                ${
                  d.stats.runningCount > 0
                    ? `<span class="text-xs font-medium text-theme-muted tabular-nums shrink-0">${d.stats.count} total</span>`
                    : ""
                }
              </div>
            </button>
          `;
        })
        .join("");
    }

    if (DOM.quickLaunchStrip) {
      const targetSlugs = [
        "dvwa-basic",
        "juice-shop",
        "webgoat",
        "metasploitable2",
        "c2-sliver",
      ];
      const byName = new Map(
        state.allLabs.map((l) => [l.name.toLowerCase(), l]),
      );
      const quickTargets = targetSlugs
        .map((slug) => byName.get(slug))
        .filter(Boolean);

      if (quickTargets.length === 0) {
        DOM.quickLaunchStrip.classList.add("hidden");
        DOM.quickLaunchStrip.innerHTML = "";
      } else {
        DOM.quickLaunchStrip.classList.remove("hidden");
        const chipsHtml = quickTargets
          .map((lab) => {
            const isBusy = state.activeLabActions.has(lab.name);
            const isRunning = Boolean(lab.status && lab.status.running);
            const dotClass = isBusy
              ? "bg-[var(--warning)] status-pulse-busy"
              : isRunning
                ? "bg-[var(--running)]"
                : "bg-[var(--text-muted)]";

            const ctaBtn = isBusy
              ? `<button type="button" data-quick-action="open-drawer" data-lab="${escapeHtml(lab.name)}" class="px-2 py-0.5 rounded warning-badge text-[11px] font-medium inline-flex items-center gap-1 transition-colors" title="View Operation Console">
                  ${ICONS.spinner}
                  <span>Busy</span>
                </button>`
              : isRunning
                ? `<button type="button" data-quick-action="terminal" data-lab="${escapeHtml(lab.name)}" class="px-2 py-0.5 rounded btn-accent text-[11px] font-medium inline-flex items-center gap-1" title="Open Shell in ${escapeHtml(lab.name)}">
                    ${ICONS.terminal}
                    <span>Shell</span>
                  </button>`
                : `<button type="button" data-quick-action="start" data-lab="${escapeHtml(lab.name)}" class="px-2 py-0.5 rounded btn-ghost text-[11px] font-medium inline-flex items-center gap-1" title="Start ${escapeHtml(lab.name)}">
                    ${ICONS.play}
                    <span>Start</span>
                  </button>`;

            return `
              <div class="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border ${isRunning ? "running-badge" : "surface-card border-theme"}">
                <button type="button" data-quick-jump="${escapeHtml(lab.name)}" class="inline-flex items-center gap-1.5 text-xs font-mono text-theme-primary hover:text-theme-accent transition-colors" title="Jump to ${escapeHtml(lab.name)}">
                  <span class="w-1.5 h-1.5 rounded-full ${dotClass} shrink-0"></span>
                  <span>${escapeHtml(lab.name)}</span>
                </button>
                ${ctaBtn}
              </div>
            `;
          })
          .join("");

        DOM.quickLaunchStrip.innerHTML = `
          <span class="inline-flex items-center gap-1.5 text-xs font-medium text-theme-muted mr-1 shrink-0">
            <span class="text-theme-accent">${ICONS.zap}</span>
            <span>Quick Launch</span>
          </span>
          ${chipsHtml}
        `;
      }
    }
  }

  if (DOM.domainBentoCards) {
    DOM.domainBentoCards.addEventListener("click", (e) => {
      const card = e.target.closest("[data-overview-folder]");
      if (!card) return;
      const folder = card.dataset.overviewFolder;
      if (folder === "tools") {
        const hasToolsTree = (state.folderTree || []).some(
          (n) => n.name === "tools",
        );
        if (hasToolsTree) selectFolder("tools", true);
        else selectQuickView("tools");
      } else if (folder) {
        selectFolder(folder, true);
      }
    });
  }

  if (DOM.quickLaunchStrip) {
    DOM.quickLaunchStrip.addEventListener("click", (e) => {
      const actionBtn = e.target.closest("[data-quick-action]");
      if (actionBtn) {
        const action = actionBtn.dataset.quickAction;
        const labName = actionBtn.dataset.lab;
        if (action && labName) handleLabAction(action, labName);
        return;
      }
      const jumpBtn = e.target.closest("[data-quick-jump]");
      if (jumpBtn) {
        const labName = jumpBtn.dataset.quickJump;
        const lab = state.allLabs.find((l) => l.name === labName);
        if (lab) jumpToLabFromPalette(lab);
      }
    });
  }

  function updateToolbarControlsUI() {
    if (DOM.btnFilterCve) {
      DOM.btnFilterCve.setAttribute("aria-pressed", String(state.filterHasCve));
      DOM.btnFilterCve.className = state.filterHasCve
        ? "h-9 px-3 rounded-lg accent-badge font-semibold transition-colors flex items-center gap-1.5"
        : "h-9 px-3 rounded-lg btn-ghost font-medium flex items-center gap-1.5";
    }
    if (DOM.btnFilterCached) {
      DOM.btnFilterCached.setAttribute(
        "aria-pressed",
        String(state.filterCachedOnly),
      );
      DOM.btnFilterCached.className = state.filterCachedOnly
        ? "h-9 px-3 rounded-lg running-badge font-semibold transition-colors flex items-center gap-1.5"
        : "h-9 px-3 rounded-lg btn-ghost font-medium flex items-center gap-1.5";
    }
    if (DOM.btnFilterUnsolved) {
      DOM.btnFilterUnsolved.setAttribute(
        "aria-pressed",
        String(state.filterUnsolvedOnly),
      );
      DOM.btnFilterUnsolved.className = state.filterUnsolvedOnly
        ? "h-9 px-3 rounded-lg accent-badge font-semibold transition-colors flex items-center gap-1.5"
        : "h-9 px-3 rounded-lg btn-ghost font-medium flex items-center gap-1.5";
    }

    if (DOM.sortSelect) {
      DOM.sortSelect.value = state.sortBy;
    }

    const isGrid = state.viewMode === "grid";
    if (DOM.btnViewGrid) {
      DOM.btnViewGrid.setAttribute("aria-pressed", String(isGrid));
      DOM.btnViewGrid.className = isGrid
        ? "h-full px-2.5 rounded-md btn-accent font-medium flex items-center gap-1.5"
        : "h-full px-2.5 rounded-md text-theme-muted hover:text-theme-primary font-medium transition-colors flex items-center gap-1.5";
    }
    if (DOM.btnViewTable) {
      DOM.btnViewTable.setAttribute("aria-pressed", String(!isGrid));
      DOM.btnViewTable.className = !isGrid
        ? "h-full px-2.5 rounded-md btn-accent font-medium flex items-center gap-1.5"
        : "h-full px-2.5 rounded-md text-theme-muted hover:text-theme-primary font-medium transition-colors flex items-center gap-1.5";
    }
  }

  if (DOM.btnFilterCve) {
    DOM.btnFilterCve.addEventListener("click", () => {
      state.filterHasCve = !state.filterHasCve;
      state.currentPage = 1;
      syncUrlParams();
      updateToolbarControlsUI();
      renderResultsOnly();
    });
  }
  if (DOM.btnFilterCached) {
    DOM.btnFilterCached.addEventListener("click", () => {
      state.filterCachedOnly = !state.filterCachedOnly;
      state.currentPage = 1;
      syncUrlParams();
      updateToolbarControlsUI();
      renderResultsOnly();
    });
  }
  if (DOM.btnFilterUnsolved) {
    DOM.btnFilterUnsolved.addEventListener("click", () => {
      state.filterUnsolvedOnly = !state.filterUnsolvedOnly;
      state.currentPage = 1;
      syncUrlParams();
      updateToolbarControlsUI();
      renderResultsOnly();
    });
  }

  if (DOM.sortSelect) {
    DOM.sortSelect.addEventListener("change", (e) => {
      state.sortBy = e.target.value || "running";
      writeStorageString(STORAGE_KEYS.SORT_BY, state.sortBy);
      state.currentPage = 1;
      syncUrlParams();
      renderResultsOnly();
    });
  }

  function setViewMode(mode) {
    if (mode !== "grid" && mode !== "table") return;
    if (state.viewMode === mode) return;
    state.viewMode = mode;
    writeStorageString(STORAGE_KEYS.VIEW_MODE, mode);
    syncUrlParams();
    updateToolbarControlsUI();
    renderResultsOnly();
  }

  if (DOM.btnViewGrid) {
    DOM.btnViewGrid.addEventListener("click", () => setViewMode("grid"));
  }
  if (DOM.btnViewTable) {
    DOM.btnViewTable.addEventListener("click", () => setViewMode("table"));
  }

  function renderActiveFilterChips() {
    if (!DOM.activeFilterChips) return;

    const chips = [];
    const filterNames = {
      running: "Running Only",
      pinned: "Pinned Labs",
      recent: "Recently Used",
      solved: "Solved Labs",
      tools: "Tools Suite",
    };

    if (state.currentFilter !== "all") {
      chips.push({
        type: "filter",
        label: `View: ${filterNames[state.currentFilter] || state.currentFilter}`,
      });
    }
    if (state.currentFolder) {
      chips.push({
        type: "folder",
        label: `Folder: ${formatFolderPath(state.currentFolder)}`,
      });
    }
    if (state.filterHasCve) {
      chips.push({ type: "cve", label: "Has CVE" });
    }
    if (state.filterCachedOnly) {
      chips.push({ type: "cached", label: "Cached Only" });
    }
    if (state.filterUnsolvedOnly) {
      chips.push({ type: "unsolved", label: "Unsolved Only" });
    }
    if (state.searchQuery) {
      chips.push({
        type: "search",
        label: `Query: "${state.searchQuery}"`,
      });
    }

    chips.push(...(window.__cyberlabAddonFilters?.chips() || []));

    if (chips.length === 0) {
      DOM.activeFilterChips.classList.add("hidden");
      DOM.activeFilterChips.innerHTML = "";
      return;
    }

    DOM.activeFilterChips.classList.remove("hidden");
    DOM.activeFilterChips.innerHTML =
      `<span class="text-theme-muted mr-1">Active:</span>` +
      chips
        .map(
          (c) => `
          <button type="button" data-remove-chip="${c.type}" class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md accent-badge hover:opacity-90 transition-opacity">
            <span class="truncate max-w-[260px]">${escapeHtml(c.label)}</span>
            <span aria-hidden="true" class="font-bold">&times;</span>
          </button>
        `,
        )
        .join("") +
      `<button type="button" data-remove-chip="all" class="ml-1 px-2 py-0.5 rounded-md text-theme-muted hover:text-theme-primary surface-hover transition-colors">Clear all</button>`;
  }

  if (DOM.activeFilterChips) {
    DOM.activeFilterChips.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-chip]");
      if (!btn) return;
      const type = btn.dataset.removeChip;
      if (type === "filter") state.currentFilter = "all";
      else if (type === "tag" || type === "path")
        window.__cyberlabAddonFilters.clear(type);
      else if (type === "folder") state.currentFolder = "";
      else if (type === "cve") state.filterHasCve = false;
      else if (type === "cached") state.filterCachedOnly = false;
      else if (type === "unsolved") state.filterUnsolvedOnly = false;
      else if (type === "search") {
        state.searchQuery = "";
        if (DOM.searchInput) DOM.searchInput.value = "";
        if (DOM.clearSearch) DOM.clearSearch.classList.add("hidden");
      } else if (type === "all") {
        resetAllFilters();
        return;
      }
      state.currentPage = 1;
      syncUrlParams();
      renderCatalog();
    });
  }

  function resetAllFilters() {
    state.currentFilter = "all";
    state.currentFolder = "";
    state.searchQuery = "";
    state.filterHasCve = false;
    state.filterCachedOnly = false;
    state.filterUnsolvedOnly = false;
    window.__cyberlabAddonFilters?.clear();
    state.currentPage = 1;
    if (DOM.searchInput) DOM.searchInput.value = "";
    if (DOM.clearSearch) DOM.clearSearch.classList.add("hidden");
    syncUrlParams();
    renderCatalog();
  }

  // Manual Refresh Button
  if (DOM.btnManualRefresh) {
    DOM.btnManualRefresh.addEventListener("click", async () => {
      const icon = DOM.btnManualRefresh.querySelector("i, svg");
      if (icon) icon.classList.add("animate-spin");
      await fetchAllData(false);
      showToast("Catalog & container status refreshed.", "info", 2000);
      setTimeout(() => {
        if (icon) icon.classList.remove("animate-spin");
      }, 500);
    });
  }

  // ============================================================================
  // Filtering, Sorting & Pagination Pipeline
  // ============================================================================
  function getFilteredAndSortedLabs() {
    let list = state.allLabs;

    // 1. Quick View Filter
    if (state.currentFilter === "running") {
      list = list.filter((l) => l.status && l.status.running);
    } else if (state.currentFilter === "pinned") {
      list = list.filter((l) => state.pinnedLabs.has(l.name));
    } else if (state.currentFilter === "solved") {
      list = list.filter((l) => state.solvedLabs.has(l.name));
    } else if (state.currentFilter === "recent") {
      const recentRank = new Map();
      state.recentLabs.forEach((name, idx) => recentRank.set(name, idx));
      list = list
        .filter((l) => recentRank.has(l.name))
        .slice()
        .sort((a, b) => recentRank.get(a.name) - recentRank.get(b.name));
    } else if (state.currentFilter === "tools") {
      list = list.filter((l) => l.category === "09_tools");
    }

    // 2. Folder Prefix Filter
    if (state.currentFolder) {
      const prefix = state.currentFolder;
      list = list.filter((l) => {
        const fp =
          l.folder_path ||
          (l.rel_path ? l.rel_path.split("/").slice(0, -1).join("/") : "");
        return fp === prefix || fp.startsWith(`${prefix}/`);
      });
    }

    // 3. Attribute Filters (Has CVE / Cached / Unsolved)
    if (state.filterHasCve) {
      list = list.filter((l) => Array.isArray(l.cves) && l.cves.length > 0);
    }
    if (state.filterCachedOnly) {
      list = list.filter(
        (l) => l.status && (l.status.cached || l.status.running),
      );
    }
    if (state.filterUnsolvedOnly) {
      list = list.filter((l) => !state.solvedLabs.has(l.name));
    }
    if (typeof window.__cyberlabExtraFilter === "function") {
      list = window.__cyberlabExtraFilter(list);
    }

    // 4. Real-Time Search Query (name, description, CVE, port, folder, category)
    if (state.searchQuery) {
      const q = state.searchQuery;
      list = list.filter((l) => {
        if (l.name && l.name.toLowerCase().includes(q)) return true;
        if (l.description && l.description.toLowerCase().includes(q))
          return true;
        if (l.folder_path && l.folder_path.toLowerCase().includes(q))
          return true;
        if (l.rel_path && l.rel_path.toLowerCase().includes(q)) return true;
        if (
          Array.isArray(l.cves) &&
          l.cves.some((cve) => cve.toLowerCase().includes(q))
        ) {
          return true;
        }
        if (l.category && l.category.toLowerCase().includes(q)) return true;
        if (l.category_title && l.category_title.toLowerCase().includes(q))
          return true;
        if (l.port_info && l.port_info.toLowerCase().includes(q)) return true;
        if (l.ports && l.ports.some((p) => String(p).includes(q))) return true;
        return false;
      });
    }

    // 5. Sort
    if (state.currentFilter === "recent" && state.sortBy === "running") {
      // Preserve recency order while keeping running labs clearly visible if desired, or keep exact recency
      return list;
    }

    const sorted = list.slice();
    sorted.sort((a, b) => {
      if (state.sortBy === "name") {
        return a.name.localeCompare(b.name);
      }
      if (state.sortBy === "port") {
        const pa =
          Array.isArray(a.ports) && a.ports.length > 0 ? a.ports[0] : 999999;
        const pb =
          Array.isArray(b.ports) && b.ports.length > 0 ? b.ports[0] : 999999;
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name);
      }
      if (state.sortBy === "folder") {
        const fa = a.folder_path || a.rel_path || "";
        const fb = b.folder_path || b.rel_path || "";
        const cmp = fa.localeCompare(fb);
        return cmp !== 0 ? cmp : a.name.localeCompare(b.name);
      }
      // Default: 'running' first, then busy, then alphabetical
      const ra = a.status && a.status.running ? 1 : 0;
      const rb = b.status && b.status.running ? 1 : 0;
      if (ra !== rb) return rb - ra;
      const ba = state.activeLabActions.has(a.name) ? 1 : 0;
      const bb = state.activeLabActions.has(b.name) ? 1 : 0;
      if (ba !== bb) return bb - ba;
      return a.name.localeCompare(b.name);
    });

    return sorted;
  }

  // ============================================================================
  // Render Coordinator (Sidebar + Breadcrumbs + Results + Pagination)
  // ============================================================================
  function renderCatalog() {
    updateSidebarNavUI();
    renderFolderTree();
    renderBreadcrumbs();
    renderSubfolderChips();
    renderResultsOnly();
  }

  function renderResultsOnly() {
    updateToolbarControlsUI();
    renderActiveFilterChips();
    renderHomeOverview();

    if (!state.hasLoadedOnce && state.lastFetchError) {
      if (DOM.displayedCount) DOM.displayedCount.textContent = "0";
      if (DOM.paginationBar) DOM.paginationBar.classList.add("hidden");
      updateTopPaginationControls(0, 1, 0, 0);
      renderEmptyState("error");
      return;
    }

    if (!state.hasLoadedOnce) return;

    const filtered = getFilteredAndSortedLabs();
    if (DOM.displayedCount) DOM.displayedCount.textContent = filtered.length;

    // Summary label
    const summaryParts = [];
    if (state.currentFolder) {
      summaryParts.push(`Folder: ${formatFolderPath(state.currentFolder)}`);
    }
    if (state.currentFilter === "running") summaryParts.push("Running Only");
    else if (state.currentFilter === "pinned") summaryParts.push("Pinned");
    else if (state.currentFilter === "recent") summaryParts.push("Recent");
    else if (state.currentFilter === "tools") summaryParts.push("Tools Suite");
    if (state.filterHasCve) summaryParts.push("Has CVE");
    if (state.searchQuery) summaryParts.push(`Query: "${state.searchQuery}"`);
    if (DOM.activeFilterLabel) {
      DOM.activeFilterLabel.textContent =
        summaryParts.length > 0 ? `(${summaryParts.join(" · ")})` : "";
    }

    if (filtered.length === 0) {
      if (DOM.paginationBar) DOM.paginationBar.classList.add("hidden");
      updateTopPaginationControls(0, 1, 0, 0);
      renderEmptyState();
      return;
    }

    // Pagination calculation
    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (state.currentPage > totalPages) state.currentPage = totalPages;
    if (state.currentPage < 1) state.currentPage = 1;

    let slice = filtered;
    if (!state.showAll && totalItems > PAGE_SIZE) {
      const startIdx = (state.currentPage - 1) * PAGE_SIZE;
      slice = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    }

    renderPaginationBar(totalItems, totalPages);

    if (state.viewMode === "table") {
      if (DOM.labGrid) DOM.labGrid.classList.add("hidden");
      if (DOM.labTableContainer)
        DOM.labTableContainer.classList.remove("hidden");
      renderLabTable(slice);
    } else {
      if (DOM.labTableContainer) DOM.labTableContainer.classList.add("hidden");
      if (DOM.labGrid) DOM.labGrid.classList.remove("hidden");
      renderLabGrid(slice);
    }
  }

  function updateTopPaginationControls(
    totalItems,
    totalPages,
    startNum,
    endNum,
  ) {
    if (DOM.topRangeLabel) {
      if (totalItems === 0) {
        DOM.topRangeLabel.textContent = "";
      } else if (state.showAll || totalPages <= 1) {
        DOM.topRangeLabel.textContent = `1–${totalItems} of ${totalItems}`;
      } else {
        DOM.topRangeLabel.textContent = `${startNum}–${endNum} of ${totalItems}`;
      }
    }
    const disablePrev =
      state.showAll || totalPages <= 1 || state.currentPage <= 1;
    const disableNext =
      state.showAll || totalPages <= 1 || state.currentPage >= totalPages;
    if (DOM.btnPrevPageTop) DOM.btnPrevPageTop.disabled = disablePrev;
    if (DOM.btnNextPageTop) DOM.btnNextPageTop.disabled = disableNext;
  }

  function renderPaginationBar(totalItems, totalPages) {
    const startNum = state.showAll
      ? 1
      : (state.currentPage - 1) * PAGE_SIZE + 1;
    const endNum = state.showAll
      ? totalItems
      : Math.min(totalItems, state.currentPage * PAGE_SIZE);
    updateTopPaginationControls(totalItems, totalPages, startNum, endNum);

    if (!DOM.paginationBar) return;
    if (totalItems <= PAGE_SIZE && !state.showAll) {
      DOM.paginationBar.classList.add("hidden");
      return;
    }

    DOM.paginationBar.classList.remove("hidden");
    if (state.showAll) {
      if (DOM.pageInfo) {
        DOM.pageInfo.textContent = `Showing all ${totalItems} labs`;
      }
      if (DOM.btnPrevPage) DOM.btnPrevPage.disabled = true;
      if (DOM.btnNextPage) DOM.btnNextPage.disabled = true;
      if (DOM.btnToggleShowAll) {
        DOM.btnToggleShowAll.textContent = `Paginate (${PAGE_SIZE}/page)`;
      }
    } else {
      if (DOM.pageInfo) {
        DOM.pageInfo.textContent = `Page ${state.currentPage} of ${totalPages} (${startNum}–${endNum} of ${totalItems})`;
      }
      if (DOM.btnPrevPage) DOM.btnPrevPage.disabled = state.currentPage <= 1;
      if (DOM.btnNextPage)
        DOM.btnNextPage.disabled = state.currentPage >= totalPages;
      if (DOM.btnToggleShowAll) {
        DOM.btnToggleShowAll.textContent = `Show All (${totalItems})`;
      }
    }
  }

  function goPrevPage() {
    if (state.currentPage > 1) {
      state.currentPage -= 1;
      renderResultsOnly();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function goNextPage() {
    state.currentPage += 1;
    renderResultsOnly();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (DOM.btnPrevPage) DOM.btnPrevPage.addEventListener("click", goPrevPage);
  if (DOM.btnNextPage) DOM.btnNextPage.addEventListener("click", goNextPage);
  if (DOM.btnPrevPageTop)
    DOM.btnPrevPageTop.addEventListener("click", goPrevPage);
  if (DOM.btnNextPageTop)
    DOM.btnNextPageTop.addEventListener("click", goNextPage);

  if (DOM.btnToggleShowAll) {
    DOM.btnToggleShowAll.addEventListener("click", () => {
      state.showAll = !state.showAll;
      state.currentPage = 1;
      renderResultsOnly();
    });
  }

  // ============================================================================
  // Distinct Empty States
  // ============================================================================
  function renderEmptyState(forcedKind = null) {
    let title = "No matching labs found";
    let subtitle =
      "Try adjusting your search query, folder selection, or CVE filter.";
    let buttonLabel = "Clear All Filters";
    let buttonAction = "reset";

    const hasSearchOrSubfilter =
      Boolean(state.searchQuery) ||
      Boolean(state.currentFolder) ||
      state.filterHasCve;

    if (forcedKind === "error") {
      title = "Unable to reach CyberLab API";
      subtitle = state.lastFetchError
        ? `Backend error: ${state.lastFetchError}`
        : "Check that the CyberLab backend server is running and retry.";
      buttonLabel = "Retry Connection";
      buttonAction = "retry";
    } else if (state.currentFilter === "running" && !hasSearchOrSubfilter) {
      title = "No Running Labs";
      subtitle =
        "No Docker lab containers are currently active. Start any lab from the catalog to monitor it here.";
      buttonLabel = "Browse All Labs";
      buttonAction = "reset";
    } else if (state.currentFilter === "pinned" && !hasSearchOrSubfilter) {
      title = "No Pinned Labs Yet";
      subtitle =
        "Click the star icon on any lab card or table row to bookmark it for instant access.";
      buttonLabel = "Browse All Labs";
      buttonAction = "reset";
    } else if (state.currentFilter === "recent" && !hasSearchOrSubfilter) {
      title = "No Recently Used Labs";
      subtitle =
        "Labs you start, pull, inspect, or attach a shell to will automatically appear here.";
      buttonLabel = "Browse All Labs";
      buttonAction = "reset";
    } else if (state.searchQuery) {
      title = `No matching labs for "${state.searchQuery}"`;
      subtitle = state.currentFolder
        ? `No labs matched inside ${formatFolderPath(state.currentFolder)}.`
        : "Try a different lab name, CVE ID (e.g. CVE-2021), port number, or clear active filters.";
    }

    const html = `
      <div class="col-span-full py-16 px-4 text-center text-theme-muted flex flex-col items-center justify-center space-y-4 surface-card rounded-xl border border-theme">
        <div class="w-12 h-12 rounded-full surface-elevated border border-theme flex items-center justify-center text-theme-muted">
          <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </div>
        <div class="space-y-1.5 max-w-md">
          <p class="text-sm font-semibold text-theme-primary">${escapeHtml(title)}</p>
          <p class="text-xs text-theme-muted leading-relaxed">${escapeHtml(subtitle)}</p>
        </div>
        <button id="btnEmptyStateAction" type="button" class="px-4 py-2 btn-ghost text-theme-accent rounded-lg text-xs font-medium">
          ${escapeHtml(buttonLabel)}
        </button>
      </div>
    `;

    if (state.viewMode === "table" && DOM.labTableContainer) {
      if (DOM.labGrid) DOM.labGrid.classList.add("hidden");
      DOM.labTableContainer.classList.remove("hidden");
      DOM.labTableContainer.innerHTML = html;
    } else if (DOM.labGrid) {
      if (DOM.labTableContainer) DOM.labTableContainer.classList.add("hidden");
      DOM.labGrid.classList.remove("hidden");
      DOM.labGrid.innerHTML = html;
    }

    const actionBtn = document.getElementById("btnEmptyStateAction");
    if (actionBtn) {
      actionBtn.addEventListener("click", () => {
        if (buttonAction === "retry") fetchAllData(false);
        else resetAllFilters();
      });
    }
  }

  // ============================================================================
  // Grid Card View Rendering (renderLabGrid)
  // ============================================================================
  function renderLabGrid(labsSlice) {
    if (!DOM.labGrid) return;
    const host = window.location.hostname || "localhost";
    DOM.labGrid.innerHTML = labsSlice
      .map((lab) => renderLabCard(lab, host))
      .join("");
  }

  function renderCveBadges(lab, maxShow = 3, wrap = true) {
    const cves = Array.isArray(lab.cves) ? lab.cves : [];
    if (cves.length === 0) return "";
    const visible = cves.slice(0, maxShow);
    const extra = cves.length - visible.length;
    const badges = visible
      .map(
        (cve) =>
          `<button type="button" data-action="search-cve" data-cve="${escapeHtml(cve)}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-mono font-medium warning-badge hover:opacity-85 transition-opacity" title="Filter by ${escapeHtml(cve)}">${ICONS.shield}<span>${escapeHtml(cve)}</span></button>`,
      )
      .join("");
    const extraHtml =
      extra > 0
        ? `<span class="px-1.5 py-0.5 rounded-md text-[11px] font-mono surface-elevated text-theme-muted border border-theme">+${extra}</span>`
        : "";
    return wrap
      ? `<div class="flex items-center flex-wrap gap-1">${badges}${extraHtml}</div>`
      : `${badges}${extraHtml}`;
  }

  function renderPortsHtml(lab, host, isRunning, compact = false) {
    if (lab.ports && lab.ports.length > 0) {
      const portLinks = lab.ports
        .map((p) => {
          const url = `http://${host}:${p}`;
          if (isRunning) {
            return `
              <a href="${url}" target="_blank" rel="noopener noreferrer" class="port-badge px-2 py-0.5 rounded-md text-[11px] font-mono font-medium inline-flex items-center gap-1 tabular-nums" title="Open ${url} in new tab">
                <span>${p}</span>
                ${ICONS.externalLink}
              </a>
            `;
          }
          return `
            <span class="surface-elevated text-theme-muted border border-theme px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums" title="Lab stopped (Port ${p})">
              ${p}
            </span>
          `;
        })
        .join("");

      if (compact) {
        return `<div class="flex items-center flex-wrap gap-1">${portLinks}</div>`;
      }
      return portLinks;
    }
    if (lab.port_info && lab.port_info !== "None") {
      if (compact) {
        return `<span class="text-[11px] font-mono text-theme-muted truncate max-w-[140px] inline-block" title="${escapeHtml(lab.port_info)}">${escapeHtml(lab.port_info)}</span>`;
      }
      return `<span class="text-[11px] font-mono text-theme-muted truncate max-w-[200px]" title="${escapeHtml(lab.port_info)}">${escapeHtml(lab.port_info)}</span>`;
    }
    return compact
      ? `<span class="text-xs text-theme-muted">&mdash;</span>`
      : `<span class="text-xs text-theme-muted">No exposed ports</span>`;
  }

  function renderVideoChip(lab) {
    if (!lab || !lab.walkthrough_url) return "";
    const title = lab.walkthrough_title
      ? `Watch Walkthrough: ${lab.walkthrough_title}`
      : "Watch Video Walkthrough";
    return `<a href="${escapeHtml(lab.walkthrough_url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-theme-muted hover:text-theme-accent transition-colors" title="${escapeHtml(title)}">${ICONS.video}<span>Video</span></a>`;
  }

  function renderCardMetadataRow(lab, host, isRunning) {
    const cveHtml = renderCveBadges(lab, 2, false);
    const portsHtml = renderPortsHtml(lab, host, isRunning, false);
    const videoHtml = renderVideoChip(lab);
    const hasCves = Boolean(cveHtml);
    const hasPorts =
      (Array.isArray(lab.ports) && lab.ports.length > 0) ||
      (lab.port_info && lab.port_info !== "None");
    const hasVideo = Boolean(videoHtml);

    if (!hasCves && !hasPorts && !hasVideo) {
      return `
        <div class="flex items-center justify-between gap-2 pt-1 text-xs text-theme-muted">
          <span>No exposed ports</span>
        </div>
      `;
    }

    const portsPrefix =
      Array.isArray(lab.ports) && lab.ports.length > 0
        ? `<span class="text-[11px] text-theme-muted font-medium">${lab.ports.length === 1 ? "Port" : "Ports"}</span>`
        : hasPorts
          ? `<span class="text-[11px] text-theme-muted font-medium">Port</span>`
          : "";

    return `
      <div class="flex items-center flex-wrap gap-1.5 pt-1">
        ${cveHtml}
        ${hasCves && hasPorts ? `<span class="text-theme-muted select-none" aria-hidden="true">&middot;</span>` : ""}
        ${portsPrefix}
        ${portsHtml}
        ${hasVideo ? `${hasCves || hasPorts ? `<span class="text-theme-muted select-none" aria-hidden="true">&middot;</span>` : ""}${videoHtml}` : ""}
      </div>
    `;
  }

  function renderLabCard(lab, host) {
    const isBusy = state.activeLabActions.has(lab.name);
    const isRunning = Boolean(lab.status && lab.status.running);
    const isCached = Boolean(lab.status && lab.status.cached);
    const ttlSec =
      lab.status && typeof lab.status.ttl_remaining_sec === "number"
        ? lab.status.ttl_remaining_sec
        : null;
    const isPinned = state.pinnedLabs.has(lab.name);
    const isSolved = state.solvedLabs.has(lab.name);
    const activeContainers = (lab.status && lab.status.containers) || [];
    const containerCount = activeContainers.length;

    let statusBadge = "";
    let cardStateClass = "";

    if (isBusy) {
      cardStateClass = "is-busy";
      statusBadge = `
        <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold warning-badge status-pulse-busy">
          <span class="w-1.5 h-1.5 rounded-full bg-[var(--warning)]"></span>
          <span>Busy</span>
        </span>
      `;
    } else if (isRunning) {
      cardStateClass = "is-running";
      const countLabel = containerCount > 1 ? ` (${containerCount})` : "";
      const ttlBadge =
        ttlSec !== null && ttlSec > 0
          ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono warning-badge tabular-nums" title="Auto-stop timer remaining">${escapeHtml(formatDuration(ttlSec))}</span>`
          : "";
      statusBadge = `
        <div class="flex items-center gap-1">
          ${ttlBadge}
          <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold running-badge tabular-nums">
            <span class="w-1.5 h-1.5 rounded-full bg-[var(--running)]"></span>
            <span>Running${countLabel}</span>
          </span>
        </div>
      `;
    } else {
      cardStateClass = "";
      const cachedPill = isCached
        ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium accent-badge" title="Docker image(s) cached locally">${ICONS.hardDrive}<span>Cached</span></span>`
        : "";
      statusBadge = cachedPill
        ? `<div class="flex items-center gap-1">${cachedPill}</div>`
        : "";
    }

    const trackLabel = lab.folder_path
      ? formatCardTrackLabel(lab.folder_path)
      : lab.category_title || lab.category;

    const folderBadge = lab.folder_path
      ? `<button type="button" data-action="jump-folder" data-folder="${escapeHtml(lab.folder_path)}" class="inline-flex items-center gap-1.5 text-xs font-medium text-theme-muted hover:text-theme-accent transition-colors text-left max-w-full" title="Open folder: ${escapeHtml(lab.folder_path)}">
          ${ICONS.folder}
          <span class="leading-snug">${escapeHtml(trackLabel)}</span>
        </button>`
      : `<span class="inline-flex items-center gap-1.5 text-xs font-medium text-theme-muted">${escapeHtml(trackLabel)}</span>`;

    const metadataRowHtml = renderCardMetadataRow(lab, host, isRunning);

    // Live Operation Task Status & Expand/Collapse Log Chevron
    const task = state.labTasks.get(lab.name);
    let taskBannerHtml = "";
    if (task) {
      const isTaskRunning = !task.completed;
      const phaseColor =
        task.phase === "READY" || task.phase === "STOPPED"
          ? "text-theme-running"
          : task.phase === "FAILED"
            ? "text-theme-danger"
            : task.isPulling
              ? "text-theme-accent"
              : "text-theme-warning";

      const arrowIcon = task.cardExpanded ? ICONS.chevronUp : ICONS.chevronDown;
      const metricsSummary = [];
      if (task.totalBytes > 0) {
        const pct = Math.min(
          100,
          Math.round((task.currentBytes / task.totalBytes) * 100),
        );
        metricsSummary.push(`${pct}%`);
      }
      if (task.speedBps > 0 && isTaskRunning) {
        metricsSummary.push(formatSpeed(task.speedBps));
      }
      if (task.etaSec !== null && task.etaSec > 0 && isTaskRunning) {
        metricsSummary.push(`~${formatDuration(task.etaSec)} left`);
      } else {
        metricsSummary.push(formatDuration(task.elapsedSec));
      }

      const inlineLogHtml = task.cardExpanded
        ? `
          <div class="mt-2 surface-canvas border border-theme rounded-lg p-2 font-mono text-[11px] space-y-1.5">
            <div data-task-items="1" class="${Object.keys(task.items).length > 0 ? "space-y-1 max-h-24 overflow-y-auto border-b border-theme pb-1.5" : "hidden"}">
              ${Object.values(task.items)
                .map((it) => {
                  const pct =
                    it.total > 0
                      ? ` (${Math.min(100, Math.round((it.current / it.total) * 100))}%)`
                      : "";
                  const stColor =
                    it.status === "Done"
                      ? "text-theme-running"
                      : it.status === "Error"
                        ? "text-theme-danger"
                        : "text-theme-accent";
                  return `<div class="flex items-center justify-between gap-2 truncate"><span class="text-theme-secondary truncate">${escapeHtml(it.id)}</span><span class="${stColor} shrink-0">${escapeHtml(it.text || it.status)}${pct}</span></div>`;
                })
                .join("")}
            </div>
            <div data-task-logs="1" class="max-h-28 overflow-y-auto text-theme-muted whitespace-pre-wrap leading-snug">${escapeHtml(task.logs.slice(-25).join("\n") || "Waiting for output...")}</div>
          </div>
        `
        : "";

      const barPct =
        task.totalBytes > 0
          ? Math.min(100, Math.round((task.currentBytes / task.totalBytes) * 100))
          : 0;
      taskBannerHtml = `
        <div data-task-banner="1" class="surface-rail border border-theme rounded-lg px-2.5 py-2 space-y-1.5">
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-1.5 min-w-0">
              ${isTaskRunning ? `<span data-task-dot="1" class="w-1.5 h-1.5 rounded-full bg-[var(--accent)] status-pulse-busy shrink-0"></span>` : ""}
              <span data-task-phase="1" class="font-semibold ${phaseColor} truncate">${escapeHtml(task.phase)}</span>
              <span data-task-metrics="1" class="text-[11px] font-mono text-theme-muted shrink-0 tabular-nums">${escapeHtml(metricsSummary.join(" · "))}</span>
            </div>
            <button type="button" data-action="toggle-task-log" data-lab="${escapeHtml(lab.name)}" class="px-2 py-0.5 btn-ghost text-theme-accent rounded-md inline-flex items-center gap-1 text-[11px] font-medium shrink-0" title="Toggle Live Log">
              ${arrowIcon}
              <span>Log</span>
            </button>
          </div>
          <div data-task-bar-wrap="1" class="${task.totalBytes > 0 && isTaskRunning ? "w-full h-1 surface-canvas rounded overflow-hidden" : "hidden w-full h-1 surface-canvas rounded overflow-hidden"}"><div data-task-bar="1" class="h-full bg-[var(--accent)] transition-[width] duration-150 ease-linear will-change-[width]" style="width:${barPct}%"></div></div>
          ${inlineLogHtml}
        </div>
      `;
    }

    // Action Buttons (restrained stopped state vs prominent running Shell CTA)
    let actionsHtml = "";
    if (isBusy) {
      actionsHtml = `
        <div class="flex items-center justify-between gap-2 pt-3 border-t border-theme">
          <button type="button" disabled class="flex-1 py-1.5 px-3 rounded-lg surface-elevated text-theme-warning text-xs font-medium inline-flex items-center justify-center gap-2 cursor-not-allowed opacity-90">
            ${ICONS.spinner}
            <span data-task-btn-label="1">${task && task.isPulling ? "Pulling..." : "Processing..."}</span>
          </button>
          <button type="button" data-action="open-drawer" data-lab="${escapeHtml(lab.name)}" class="py-1.5 px-3 rounded-lg accent-badge text-xs font-medium transition-opacity hover:opacity-90" title="Open Full Operation Console">
            Console
          </button>
        </div>
      `;
    } else if (isRunning) {
      actionsHtml = `
        <div class="flex items-center justify-between gap-1.5 pt-3 border-t border-theme">
          <div class="flex items-center gap-1.5">
            <button type="button" data-action="terminal" data-lab="${escapeHtml(lab.name)}" class="btn-accent text-xs font-semibold px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5" title="Interactive Web Shell">
              ${ICONS.terminal}
              <span>Shell</span>
            </button>
            <button type="button" data-action="logs" data-lab="${escapeHtml(lab.name)}" class="btn-ghost text-xs font-medium px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1.5" title="Live Streaming Logs">
              ${ICONS.logs}
              <span>Logs</span>
            </button>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" data-action="restart" data-lab="${escapeHtml(lab.name)}" class="btn-ghost p-1.5 rounded-lg" title="Restart Lab" aria-label="Restart ${escapeHtml(lab.name)}">
              ${ICONS.restart}
            </button>
            <button type="button" data-action="reset" data-lab="${escapeHtml(lab.name)}" class="btn-ghost p-1.5 rounded-lg" title="Factory Reset Lab (down -v &amp; restart)" aria-label="Reset ${escapeHtml(lab.name)}">
              ${ICONS.reset}
            </button>
            <button type="button" data-action="stop" data-lab="${escapeHtml(lab.name)}" class="danger-badge hover:opacity-90 text-xs font-medium px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1 transition-opacity" title="Stop Container">
              ${ICONS.square}
              <span>Stop</span>
            </button>
            <button type="button" data-action="details" data-lab="${escapeHtml(lab.name)}" class="btn-ghost p-1.5 rounded-lg" title="Inspect Lab, Notes & Compose" aria-label="Inspect ${escapeHtml(lab.name)}">
              ${ICONS.info}
            </button>
          </div>
        </div>
      `;
    } else {
      actionsHtml = `
        <div class="flex items-center justify-between gap-1.5 pt-3 border-t border-theme">
          <button type="button" data-action="start" data-lab="${escapeHtml(lab.name)}" class="btn-ghost hover:border-[var(--running-border)] hover:text-theme-running text-xs font-medium px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5">
            ${ICONS.play}
            <span>Start</span>
          </button>
          <div class="flex items-center gap-1.5">
            <button type="button" data-action="pull" data-lab="${escapeHtml(lab.name)}" class="btn-ghost text-xs font-medium px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1" title="Pull Docker Images">
              ${ICONS.pull}
              <span>Pull</span>
            </button>
            <button type="button" data-action="details" data-lab="${escapeHtml(lab.name)}" class="btn-ghost p-1.5 rounded-lg" title="Inspect Lab, Notes & Compose" aria-label="Inspect ${escapeHtml(lab.name)}">
              ${ICONS.info}
            </button>
          </div>
        </div>
      `;
    }

    const containersHtml =
      isRunning && activeContainers.length > 0
        ? `
        <div class="flex items-center flex-wrap gap-1 pt-0.5">
          <span class="text-[11px] font-medium text-theme-muted mr-0.5">Containers</span>
          ${activeContainers
            .map(
              (c) =>
                `<span class="running-badge px-1.5 py-0.5 rounded-md text-[11px] font-mono">${escapeHtml(c)}</span>`,
            )
            .join("")}
        </div>
      `
        : "";

    return `
      <div class="lab-card ${cardStateClass} p-4 flex flex-col justify-between gap-3 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]" data-lab-card="${escapeHtml(lab.name)}" tabindex="0">
        <!-- Top: Star, Solved, Title (up to 2 lines), Status & Track -->
        <div class="space-y-1.5">
          <div class="flex items-start justify-between gap-2.5">
            <div class="flex items-start gap-1 min-w-0 flex-1">
              <button type="button" data-action="toggle-pin" data-lab="${escapeHtml(lab.name)}" aria-pressed="${isPinned}" class="p-1 -ml-1 mt-0.5 rounded surface-hover text-theme-muted hover:text-theme-accent transition-colors shrink-0" title="${isPinned ? "Unpin lab" : "Pin lab"}">
                ${isPinned ? ICONS.starFilled : ICONS.starOutline}
              </button>
              <button type="button" data-action="toggle-solved" data-lab="${escapeHtml(lab.name)}" aria-pressed="${isSolved}" class="p-1 mt-0.5 rounded surface-hover text-theme-muted hover:text-theme-running transition-colors shrink-0" title="${isSolved ? "Mark unsolved" : "Mark solved"}">
                ${isSolved ? ICONS.checkFilled : ICONS.checkOutline}
              </button>
              <h3 class="font-mono text-sm font-semibold text-theme-primary leading-snug line-clamp-2 break-words pt-0.5" title="${escapeHtml(lab.name)}">
                ${escapeHtml(lab.name)}
              </h3>
            </div>
            <div class="shrink-0 pt-0.5">
              ${statusBadge}
            </div>
          </div>
          <div class="pl-5">
            ${folderBadge}
          </div>
        </div>

        <!-- Middle: Description, Live Task Progress, Containers & Inline CVE+Ports Metadata -->
        <div class="space-y-2 flex-1 flex flex-col justify-between">
          <div class="space-y-2">
            <p class="text-[13px] text-theme-secondary line-clamp-2 leading-relaxed" title="${escapeHtml(lab.description)}">
              ${escapeHtml(lab.description || "No description provided for this lab.")}
            </p>
            ${taskBannerHtml}
            ${containersHtml}
          </div>
          ${metadataRowHtml}
        </div>

        <!-- Bottom: Action Controls -->
        ${actionsHtml}
      </div>
    `;
  }

  // ============================================================================
  // Dense Table View Rendering (renderLabTable)
  // ============================================================================
  function renderLabTable(labsSlice) {
    if (!DOM.labTableContainer) return;
    const host = window.location.hostname || "localhost";

    const rowsHtml = labsSlice
      .map((lab) => {
        const isBusy = state.activeLabActions.has(lab.name);
        const isRunning = Boolean(lab.status && lab.status.running);
        const isCached = Boolean(lab.status && lab.status.cached);
        const ttlSec =
          lab.status && typeof lab.status.ttl_remaining_sec === "number"
            ? lab.status.ttl_remaining_sec
            : null;
        const isPinned = state.pinnedLabs.has(lab.name);
        const isSolved = state.solvedLabs.has(lab.name);
        const activeContainers = (lab.status && lab.status.containers) || [];
        const task = state.labTasks.get(lab.name);

        let statusCell = "";
        if (isBusy) {
          statusCell = `
            <div class="flex items-center gap-1.5">
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold warning-badge">
                <span class="w-1.5 h-1.5 rounded-full bg-[var(--warning)]"></span>
                <span>${escapeHtml(task ? task.phase : "Busy")}</span>
              </span>
            </div>
          `;
        } else if (isRunning) {
          statusCell = `
            <div class="space-y-1">
              <div class="flex items-center gap-1 flex-wrap">
                <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold running-badge tabular-nums">
                  <span class="w-1.5 h-1.5 rounded-full bg-[var(--running)]"></span>
                  <span>Running${activeContainers.length > 0 ? ` (${activeContainers.length})` : ""}</span>
                </span>
                ${ttlSec !== null && ttlSec > 0 ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-mono warning-badge tabular-nums" title="Auto-stop timer">${escapeHtml(formatDuration(ttlSec))}</span>` : ""}
              </div>
              ${
                activeContainers.length > 0
                  ? `<div class="text-[11px] font-mono text-theme-running truncate max-w-[180px]" title="${escapeHtml(activeContainers.join(", "))}">${escapeHtml(activeContainers.join(", "))}</div>`
                  : ""
              }
            </div>
          `;
        } else {
          statusCell = `
            <div class="flex items-center gap-1 flex-wrap">
              <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium surface-elevated text-theme-muted border border-theme">
                <span class="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)]"></span>
                <span>Stopped</span>
              </span>
              ${isCached ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium accent-badge" title="Docker image(s) cached locally">${ICONS.hardDrive}<span>Cached</span></span>` : ""}
            </div>
          `;
        }

        const cveBadges = renderCveBadges(lab, 2);
        const portsHtml = renderPortsHtml(lab, host, isRunning, true);
        const videoChip = renderVideoChip(lab);

        let actionsCell = "";
        if (isBusy) {
          actionsCell = `
            <div class="flex items-center justify-end gap-1.5">
              <button type="button" data-action="open-drawer" data-lab="${escapeHtml(lab.name)}" class="px-2.5 py-1 rounded-lg accent-badge text-xs font-medium transition-opacity hover:opacity-90">
                Console
              </button>
            </div>
          `;
        } else if (isRunning) {
          actionsCell = `
            <div class="flex items-center justify-end gap-1">
              <button type="button" data-action="terminal" data-lab="${escapeHtml(lab.name)}" class="px-2.5 py-1 rounded-lg btn-accent text-xs font-semibold inline-flex items-center gap-1" title="Shell">
                ${ICONS.terminal}<span class="hidden sm:inline">Shell</span>
              </button>
              <button type="button" data-action="logs" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Logs">
                ${ICONS.logs}
              </button>
              <button type="button" data-action="restart" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Restart">
                ${ICONS.restart}
              </button>
              <button type="button" data-action="reset" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Factory Reset">
                ${ICONS.reset}
              </button>
              <button type="button" data-action="stop" data-lab="${escapeHtml(lab.name)}" class="px-2.5 py-1 rounded-lg danger-badge hover:opacity-90 text-xs font-medium inline-flex items-center gap-1 transition-opacity" title="Stop">
                ${ICONS.square}<span class="hidden sm:inline">Stop</span>
              </button>
              <button type="button" data-action="details" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Inspect">
                ${ICONS.info}
              </button>
            </div>
          `;
        } else {
          actionsCell = `
            <div class="flex items-center justify-end gap-1">
              <button type="button" data-action="start" data-lab="${escapeHtml(lab.name)}" class="px-2.5 py-1 rounded-lg btn-ghost hover:text-theme-running font-medium text-xs inline-flex items-center gap-1" title="Start">
                ${ICONS.play}<span>Start</span>
              </button>
              <button type="button" data-action="pull" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Pull">
                ${ICONS.pull}
              </button>
              <button type="button" data-action="details" data-lab="${escapeHtml(lab.name)}" class="p-1.5 rounded-lg btn-ghost" title="Inspect">
                ${ICONS.info}
              </button>
            </div>
          `;
        }

        const trackLabel = lab.folder_path
          ? formatCardTrackLabel(lab.folder_path)
          : lab.category_title || lab.category;

        const folderLink = lab.folder_path
          ? `<button type="button" data-action="jump-folder" data-folder="${escapeHtml(lab.folder_path)}" class="text-xs text-theme-muted hover:text-theme-accent inline-block text-left transition-colors" title="${escapeHtml(lab.folder_path)}">${escapeHtml(trackLabel)}</button>`
          : `<span class="text-xs text-theme-muted">${escapeHtml(trackLabel)}</span>`;

        return `
          <tr data-lab-row="${escapeHtml(lab.name)}" tabindex="0" class="${isRunning ? "lab-row-running" : ""} focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)]">
            <td class="px-3 py-2.5 text-center align-middle whitespace-nowrap">
              <div class="inline-flex items-center gap-0.5">
                <button type="button" data-action="toggle-pin" data-lab="${escapeHtml(lab.name)}" aria-pressed="${isPinned}" class="p-1 rounded surface-hover text-theme-muted hover:text-theme-accent transition-colors" title="${isPinned ? "Unpin lab" : "Pin lab"}">
                  ${isPinned ? ICONS.starFilled : ICONS.starOutline}
                </button>
                <button type="button" data-action="toggle-solved" data-lab="${escapeHtml(lab.name)}" aria-pressed="${isSolved}" class="p-1 rounded surface-hover text-theme-muted hover:text-theme-running transition-colors" title="${isSolved ? "Mark unsolved" : "Mark solved"}">
                  ${isSolved ? ICONS.checkFilled : ICONS.checkOutline}
                </button>
              </div>
            </td>
            <td class="px-3 py-2.5 align-middle min-w-[220px]">
              <div class="font-mono font-semibold text-theme-primary text-[13px] line-clamp-2 max-w-[340px]" title="${escapeHtml(lab.name)}">${escapeHtml(lab.name)}</div>
              <div class="flex items-center flex-wrap gap-1.5 mt-0.5">
                ${folderLink}
                ${videoChip}
              </div>
              ${cveBadges ? `<div class="mt-1">${cveBadges}</div>` : ""}
            </td>
            <td class="px-3 py-2.5 align-middle whitespace-nowrap">
              ${statusCell}
            </td>
            <td class="px-3 py-2.5 align-middle">
              ${portsHtml}
            </td>
            <td class="px-3 py-2.5 align-middle text-right whitespace-nowrap">
              ${actionsCell}
            </td>
          </tr>
        `;
      })
      .join("");

    DOM.labTableContainer.innerHTML = `
      <table class="lab-table text-xs text-left">
        <thead class="text-[11px] font-semibold uppercase tracking-wider text-theme-muted">
          <tr>
            <th class="px-3 py-2.5 w-10 text-center">Pin</th>
            <th class="px-3 py-2.5">Lab &amp; Track</th>
            <th class="px-3 py-2.5">Status / Containers</th>
            <th class="px-3 py-2.5">Ports</th>
            <th class="px-3 py-2.5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    `;
  }

  // ============================================================================
  // Event Delegation for Grid & Table Lab Actions
  // ============================================================================
  function handleResultsContainerClick(e) {
    if (e.target.closest(".port-badge, a")) return;

    const btn = e.target.closest("[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;

    if (action === "jump-folder") {
      const folder = btn.dataset.folder;
      if (folder) selectFolder(folder, true);
      return;
    }

    if (action === "search-cve") {
      const cve = btn.dataset.cve;
      if (cve) {
        state.searchQuery = cve.toLowerCase();
        state.currentPage = 1;
        if (DOM.searchInput) DOM.searchInput.value = cve;
        if (DOM.clearSearch) DOM.clearSearch.classList.remove("hidden");
        syncUrlParams();
        renderResultsOnly();
      }
      return;
    }

    const labName = btn.dataset.lab;
    if (!action || !labName) return;

    handleLabAction(action, labName);
  }

  if (DOM.labGrid) {
    DOM.labGrid.addEventListener("click", handleResultsContainerClick);
  }
  if (DOM.labTableContainer) {
    DOM.labTableContainer.addEventListener(
      "click",
      handleResultsContainerClick,
    );
  }

  async function handleLabAction(action, labName) {
    if (action === "toggle-pin") {
      togglePinLab(labName);
      return;
    }
    if (action === "toggle-solved") {
      toggleSolvedLab(labName);
      return;
    }
    if (action === "toggle-task-log") {
      const t = state.labTasks.get(labName);
      if (t) {
        t.cardExpanded = !t.cardExpanded;
        renderResultsOnly();
      }
      return;
    }
    if (action === "open-drawer") {
      state.activeDrawerLab = labName;
      state.drawerExpanded = true;
      renderTaskDrawer();
      return;
    }
    if (action === "terminal") {
      recordRecentLab(labName);
      openTerminalModal(labName);
      return;
    }
    if (action === "logs") {
      recordRecentLab(labName);
      openLogsModal(labName);
      return;
    }
    if (action === "details") {
      recordRecentLab(labName);
      openInspectorDrawer(labName);
      return;
    }

    if (state.activeLabActions.has(labName)) return;

    if (action === "reset") {
      showConfirm(
        "FACTORY RESET LAB",
        `Wipe persistent volumes (docker compose down -v) and restart '${labName}' from a clean state?`,
        () => {
          recordRecentLab(labName);
          startStreamingLabTask("reset", labName);
        },
        "Factory Reset",
      );
      return;
    }

    if (action === "start") {
      try {
        const pre = await apiFetch(
          `/api/labs/${encodeURIComponent(labName)}/preflight`,
        );
        if (pre && pre.config_error) {
          showConfirm(
            "LAB NEEDS SETUP",
            `'${labName}' will probably fail to start: ${pre.config_error}`,
            () => {
              recordRecentLab(labName);
              startStreamingLabTask("start", labName);
            },
            "Start Anyway",
          );
          return;
        }
        if (pre && Array.isArray(pre.conflicts) && pre.conflicts.length > 0) {
          const conflictSummary = pre.conflicts
            .map((c) => `:${c.port} (used by ${c.owner_lab})`)
            .join(", ");
          const uniqueOwners = [
            ...new Set(pre.conflicts.map((c) => c.owner_lab).filter(Boolean)),
          ];
          showConfirm(
            "PORT CONFLICT DETECTED",
            `'${labName}' binds port(s) already in use: ${conflictSummary}. Stop the conflicting lab(s) and start '${labName}'?`,
            async () => {
              try {
                for (const owner of uniqueOwners) {
                  await apiPost(`/api/labs/${encodeURIComponent(owner)}/stop`);
                }
                await fetchAllData(false);
              } catch (stopErr) {
                showToast(
                  `Failed stopping conflicting lab: ${stopErr.message}`,
                  "error",
                );
                return;
              }
              recordRecentLab(labName);
              startStreamingLabTask("start", labName);
            },
            "Stop Conflicting & Start",
          );
          return;
        }
      } catch (err) {
        console.warn("Preflight check skipped:", err);
      }
    }

    recordRecentLab(labName);
    startStreamingLabTask(action, labName);
  }

  // ============================================================================
  // Command Palette (Ctrl+K / Cmd+K / /)
  // ============================================================================
  function flattenFolderTree(nodes, out = []) {
    for (const node of nodes || []) {
      out.push(node);
      if (Array.isArray(node.children) && node.children.length > 0) {
        flattenFolderTree(node.children, out);
      }
    }
    return out;
  }

  function buildCommandPaletteItems(rawQuery) {
    const q = (rawQuery || "").trim().toLowerCase();
    const items = [];

    const staticActions = [
      {
        kind: "action",
        id: "act-running",
        title: "Filter: Running Labs",
        subtitle: "Show only active running Docker labs",
        badge: "VIEW",
        keywords: "running active status view",
        run: () => selectQuickView("running"),
      },
      {
        kind: "action",
        id: "act-pinned",
        title: "Filter: Pinned Labs",
        subtitle: "Show your starred labs",
        badge: "VIEW",
        keywords: "pinned starred favorites view",
        run: () => selectQuickView("pinned"),
      },
      {
        kind: "action",
        id: "act-cve",
        title: state.filterHasCve
          ? "Disable Has CVE Filter"
          : "Filter: Labs with CVEs",
        subtitle: "Toggle CVE-tagged labs filter",
        badge: "FILTER",
        keywords: "cve vulnerability filter",
        run: () => {
          state.filterHasCve = !state.filterHasCve;
          state.currentPage = 1;
          syncUrlParams();
          renderCatalog();
        },
      },
      {
        kind: "action",
        id: "act-view-toggle",
        title:
          state.viewMode === "grid"
            ? "Switch to Compact Table View"
            : "Switch to Card Grid View",
        subtitle: "Toggle catalog layout mode",
        badge: "LAYOUT",
        keywords: "table grid view layout mode",
        run: () => setViewMode(state.viewMode === "grid" ? "table" : "grid"),
      },
      {
        kind: "action",
        id: "act-bulk",
        title: "Open Bulk Operations",
        subtitle: "Batch start, stop, or pull multiple labs",
        badge: "MODAL",
        keywords: "bulk batch start stop pull",
        run: () => openBulkModal(),
      },
      {
        kind: "action",
        id: "act-stats",
        title: "Open System Telemetry & Stats",
        subtitle: "View docker system df & container resource usage",
        badge: "MODAL",
        keywords: "telemetry stats docker df cpu memory",
        run: () => openTelemetryModal(),
      },
      {
        kind: "action",
        id: "act-docker-reset",
        title: "Full Docker Reset (Wipe All)",
        subtitle:
          "Remove all containers, images, volumes, networks & build cache",
        badge: "DANGER",
        keywords:
          "docker reset wipe clean purge everything containers images volumes",
        run: () => {
          openTelemetryModal();
          if (DOM.btnResetDocker) DOM.btnResetDocker.click();
        },
      },
      {
        kind: "action",
        id: "act-reset",
        title: "Reset All Filters & Show All Labs",
        subtitle: "Clear folder, search query, and CVE filters",
        badge: "RESET",
        keywords: "all reset clear filters",
        run: () => resetAllFilters(),
      },
    ];

    if (!q) {
      // Show top quick actions + recent labs + top-level folders
      items.push(...staticActions.slice(0, 4));
      for (const recentName of state.recentLabs.slice(0, 5)) {
        const lab = state.allLabs.find((l) => l.name === recentName);
        if (!lab) continue;
        items.push({
          kind: "lab",
          id: `lab-${lab.name}`,
          title: lab.name,
          subtitle: lab.folder_path
            ? formatFolderPath(lab.folder_path)
            : lab.category_title || "",
          badge: lab.status && lab.status.running ? "RUNNING" : "RECENT",
          isRunning: Boolean(lab.status && lab.status.running),
          run: () => jumpToLabFromPalette(lab),
        });
      }
      for (const rootNode of state.folderTree || []) {
        items.push({
          kind: "folder",
          id: `folder-${rootNode.path}`,
          title: formatFolderPath(rootNode.path),
          subtitle: `${rootNode.count} labs`,
          badge: "FOLDER",
          run: () => selectFolder(rootNode.path, true),
        });
      }
      return items;
    }

    // Matching actions
    for (const act of staticActions) {
      if (
        act.title.toLowerCase().includes(q) ||
        act.subtitle.toLowerCase().includes(q) ||
        act.keywords.includes(q)
      ) {
        items.push(act);
      }
    }

    // Matching folders
    const allFolders = flattenFolderTree(state.folderTree);
    const matchingFolders = allFolders
      .filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.path.toLowerCase().includes(q) ||
          formatFolderLabel(f.name).toLowerCase().includes(q),
      )
      .slice(0, 8);
    for (const f of matchingFolders) {
      items.push({
        kind: "folder",
        id: `folder-${f.path}`,
        title: formatFolderPath(f.path),
        subtitle: `${f.count} labs · ${f.path}`,
        badge: "FOLDER",
        run: () => selectFolder(f.path, true),
      });
    }

    // Matching labs
    const matchingLabs = state.allLabs
      .filter((l) => {
        if (l.name.toLowerCase().includes(q)) return true;
        if (l.folder_path && l.folder_path.toLowerCase().includes(q))
          return true;
        if (
          Array.isArray(l.cves) &&
          l.cves.some((c) => c.toLowerCase().includes(q))
        ) {
          return true;
        }
        if (l.ports && l.ports.some((p) => String(p).includes(q))) return true;
        if (l.description && l.description.toLowerCase().includes(q))
          return true;
        return false;
      })
      .sort((a, b) => {
        const aExact = a.name.toLowerCase().startsWith(q) ? 1 : 0;
        const bExact = b.name.toLowerCase().startsWith(q) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        const aRun = a.status && a.status.running ? 1 : 0;
        const bRun = b.status && b.status.running ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 18);

    for (const lab of matchingLabs) {
      const cveTag =
        Array.isArray(lab.cves) && lab.cves.length > 0
          ? ` · ${lab.cves[0]}`
          : "";
      const portTag =
        Array.isArray(lab.ports) && lab.ports.length > 0
          ? ` · :${lab.ports.join(",")}`
          : "";
      const trackSubtitle = lab.folder_path
        ? formatFolderPath(lab.folder_path)
        : lab.category_title || "";
      items.push({
        kind: "lab",
        id: `lab-${lab.name}`,
        title: lab.name,
        subtitle: `${trackSubtitle}${cveTag}${portTag}`,
        badge: lab.status && lab.status.running ? "RUNNING" : "LAB",
        isRunning: Boolean(lab.status && lab.status.running),
        run: () => jumpToLabFromPalette(lab),
      });
    }

    return items;
  }

  function jumpToLabFromPalette(lab) {
    state.currentFilter = "all";
    state.currentFolder = lab.folder_path || "";
    if (state.currentFolder) expandFolderAncestors(state.currentFolder);
    state.filterHasCve = false;
    state.searchQuery = lab.name.toLowerCase();
    state.currentPage = 1;
    if (DOM.searchInput) DOM.searchInput.value = lab.name;
    if (DOM.clearSearch) DOM.clearSearch.classList.remove("hidden");
    recordRecentLab(lab.name);
    syncUrlParams();
    renderCatalog();
  }

  function renderCommandPaletteResults() {
    if (!DOM.cmdPaletteResults) return;
    const query = DOM.cmdPaletteInput ? DOM.cmdPaletteInput.value : "";
    state.cmdResults = buildCommandPaletteItems(query);
    if (state.cmdSelectedIndex >= state.cmdResults.length) {
      state.cmdSelectedIndex = Math.max(0, state.cmdResults.length - 1);
    }

    if (state.cmdResults.length === 0) {
      DOM.cmdPaletteResults.innerHTML = `<div class="py-8 text-center text-theme-muted text-xs">No matching labs, folders, CVEs, or commands.</div>`;
      return;
    }

    DOM.cmdPaletteResults.innerHTML = state.cmdResults
      .map((item, idx) => {
        const isSelected = idx === state.cmdSelectedIndex;
        const badgeStyle = item.isRunning
          ? "running-badge"
          : item.kind === "folder"
            ? "accent-badge"
            : item.kind === "action"
              ? "warning-badge"
              : "surface-elevated text-theme-muted border-theme";

        const titleClass =
          item.kind === "lab"
            ? "font-mono font-semibold text-theme-primary truncate"
            : "font-semibold text-theme-primary truncate";

        return `
          <button type="button" data-cmd-idx="${idx}" class="cmd-item ${isSelected ? "is-selected" : ""} w-full text-left px-3 py-2 rounded-lg border border-transparent flex items-center justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                ${item.isRunning ? `<span class="w-2 h-2 rounded-full bg-[var(--running)] shrink-0"></span>` : ""}
                <span class="${titleClass}">${escapeHtml(item.title)}</span>
              </div>
              ${item.subtitle ? `<div class="text-[11px] text-theme-muted truncate mt-0.5">${escapeHtml(item.subtitle)}</div>` : ""}
            </div>
            <span class="px-2 py-0.5 rounded-md text-[10px] font-medium border shrink-0 ${badgeStyle}">${escapeHtml(item.badge)}</span>
          </button>
        `;
      })
      .join("");

    const selectedEl = DOM.cmdPaletteResults.querySelector(
      ".cmd-item.is-selected",
    );
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: "nearest" });
    }
  }

  function openCommandPalette() {
    if (!DOM.cmdPaletteModal) return;
    state.cmdSelectedIndex = 0;
    DOM.cmdPaletteModal.classList.remove("hidden");
    if (DOM.cmdPaletteInput) {
      DOM.cmdPaletteInput.value = "";
      DOM.cmdPaletteInput.focus();
    }
    renderCommandPaletteResults();
  }

  function closeCommandPalette() {
    if (!DOM.cmdPaletteModal) return;
    DOM.cmdPaletteModal.classList.add("hidden");
  }

  function executeSelectedCommand(idx = state.cmdSelectedIndex) {
    const item = state.cmdResults[idx];
    if (!item) return;
    closeCommandPalette();
    if (typeof item.run === "function") item.run();
  }

  if (DOM.kbdShortcutHint) {
    DOM.kbdShortcutHint.addEventListener("click", openCommandPalette);
  }
  if (DOM.btnCloseCmdPalette) {
    DOM.btnCloseCmdPalette.addEventListener("click", closeCommandPalette);
  }
  if (DOM.cmdPaletteInput) {
    DOM.cmdPaletteInput.addEventListener("input", () => {
      state.cmdSelectedIndex = 0;
      renderCommandPaletteResults();
    });
    DOM.cmdPaletteInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (state.cmdResults.length > 0) {
          state.cmdSelectedIndex =
            (state.cmdSelectedIndex + 1) % state.cmdResults.length;
          renderCommandPaletteResults();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (state.cmdResults.length > 0) {
          state.cmdSelectedIndex =
            (state.cmdSelectedIndex - 1 + state.cmdResults.length) %
            state.cmdResults.length;
          renderCommandPaletteResults();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        executeSelectedCommand(state.cmdSelectedIndex);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }
  if (DOM.cmdPaletteResults) {
    DOM.cmdPaletteResults.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cmd-idx]");
      if (!btn) return;
      const idx = Number(btn.dataset.cmdIdx);
      if (!Number.isNaN(idx)) executeSelectedCommand(idx);
    });
  }

  // ============================================================================
  // Live Task Streaming Engine (Pull / Start / Stop / Restart)
  // ============================================================================
  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx++;
    }
    return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
  }

  function formatSpeed(bps) {
    if (!bps || bps <= 0) return "0 KB/s";
    return `${formatBytes(bps)}/s`;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}m ${rem < 10 ? "0" : ""}${rem}s`;
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  let _taskDrawerRaf = null;
  let _taskDrawerForceDetails = false;
  let _taskDrawerLastDetailRender = 0;
  const _taskCardRafs = new Map();
  const _taskCardLastRender = new Map();

  function scheduleTaskDrawerRender(forceDetails = false) {
    if (forceDetails) _taskDrawerForceDetails = true;
    if (_taskDrawerRaf !== null) return;
    _taskDrawerRaf = requestAnimationFrame(() => {
      _taskDrawerRaf = null;
      const force = _taskDrawerForceDetails;
      _taskDrawerForceDetails = false;
      renderTaskDrawer(force);
    });
  }

  function scheduleTaskCardUpdate(labName) {
    if (!labName || _taskCardRafs.has(labName)) return;
    const rafId = requestAnimationFrame(() => {
      _taskCardRafs.delete(labName);
      const now = performance.now();
      const last = _taskCardLastRender.get(labName) || 0;
      if (now - last < 140) return;
      _taskCardLastRender.set(labName, now);
      updateLabTaskCardInPlace(labName);
    });
    _taskCardRafs.set(labName, rafId);
  }

  function updateLabTaskCardInPlace(labName) {
    const task = state.labTasks.get(labName);
    if (!task) return;
    const escaped =
      window.CSS && typeof window.CSS.escape === "function"
        ? window.CSS.escape(labName)
        : labName.replace(/["\\]/g, "\\$&");

    if (state.viewMode === "table") {
      const row = DOM.labTableContainer
        ? DOM.labTableContainer.querySelector(`tr[data-lab-row="${escaped}"]`)
        : null;
      if (row) {
        const badge = row.querySelector(".warning-badge span:last-child");
        if (badge && badge.textContent !== task.phase) {
          badge.textContent = task.phase;
        }
      }
      return;
    }

    const card = DOM.labGrid
      ? DOM.labGrid.querySelector(`.lab-card[data-lab-card="${escaped}"]`)
      : null;
    if (!card) return;

    const isTaskRunning = !task.completed;
    const phaseEl = card.querySelector("[data-task-phase]");
    if (phaseEl) {
      const phaseColor =
        task.phase === "READY" || task.phase === "STOPPED"
          ? "text-theme-running"
          : task.phase === "FAILED"
            ? "text-theme-danger"
            : task.isPulling
              ? "text-theme-accent"
              : "text-theme-warning";
      if (phaseEl.textContent !== task.phase) phaseEl.textContent = task.phase;
      phaseEl.className = `font-semibold ${phaseColor} truncate`;
    }

    const metricsSummary = [];
    if (task.totalBytes > 0) {
      const pct = Math.min(
        100,
        Math.round((task.currentBytes / task.totalBytes) * 100),
      );
      metricsSummary.push(`${pct}%`);
    }
    if (task.speedBps > 0 && isTaskRunning) {
      metricsSummary.push(formatSpeed(task.speedBps));
    }
    if (task.etaSec !== null && task.etaSec > 0 && isTaskRunning) {
      metricsSummary.push(`~${formatDuration(task.etaSec)} left`);
    } else {
      metricsSummary.push(formatDuration(task.elapsedSec));
    }
    const metricsText = metricsSummary.join(" · ");
    const metricsEl = card.querySelector("[data-task-metrics]");
    if (metricsEl && metricsEl.textContent !== metricsText) {
      metricsEl.textContent = metricsText;
    }

    const barWrap = card.querySelector("[data-task-bar-wrap]");
    const barEl = card.querySelector("[data-task-bar]");
    if (barWrap && barEl) {
      if (task.totalBytes > 0 && isTaskRunning) {
        barWrap.classList.remove("hidden");
        const pct = Math.min(
          100,
          Math.round((task.currentBytes / task.totalBytes) * 100),
        );
        barEl.style.width = `${pct}%`;
      } else {
        barWrap.classList.add("hidden");
      }
    }

    const btnLabel = card.querySelector("[data-task-btn-label]");
    if (btnLabel) {
      const want = task.isPulling ? "Pulling..." : "Processing...";
      if (btnLabel.textContent !== want) btnLabel.textContent = want;
    }

    if (task.cardExpanded) {
      const itemsEl = card.querySelector("[data-task-items]");
      const itemVals = Object.values(task.items);
      if (itemsEl) {
        if (itemVals.length > 0) {
          itemsEl.className =
            "space-y-1 max-h-24 overflow-y-auto border-b border-theme pb-1.5";
          itemsEl.innerHTML = itemVals
            .map((it) => {
              const pct =
                it.total > 0
                  ? ` (${Math.min(100, Math.round((it.current / it.total) * 100))}%)`
                  : "";
              const stColor =
                it.status === "Done"
                  ? "text-theme-running"
                  : it.status === "Error"
                    ? "text-theme-danger"
                    : "text-theme-accent";
              return `<div class="flex items-center justify-between gap-2 truncate"><span class="text-theme-secondary truncate">${escapeHtml(it.id)}</span><span class="${stColor} shrink-0">${escapeHtml(it.text || it.status)}${pct}</span></div>`;
            })
            .join("");
        } else {
          itemsEl.className = "hidden";
        }
      }

      const logsEl = card.querySelector("[data-task-logs]");
      if (logsEl && task._cardLogSeq !== task._logSeq) {
        task._cardLogSeq = task._logSeq;
        logsEl.textContent =
          task.logs.slice(-25).join("\n") || "Waiting for output...";
        logsEl.scrollTop = logsEl.scrollHeight;
      }
    }
  }

  function startStreamingLabTask(action, labName) {
    state.activeLabActions.add(labName);

    const task = {
      lab: labName,
      action,
      phase:
        action === "pull"
          ? "CHECKING IMAGES"
          : action === "start"
            ? "PREPARING"
            : action === "reset"
              ? "RESETTING"
              : action.toUpperCase() + "ING",
      isPulling: action === "pull",
      completed: false,
      success: null,
      startTime: Date.now(),
      elapsedSec: 0,
      items: {},
      downloadLayers: {},
      currentBytes: 0,
      totalBytes: 0,
      lastSampleBytes: 0,
      lastSampleTime: Date.now(),
      speedBps: 0,
      etaSec: null,
      logs: [
        `[${new Date().toLocaleTimeString()}] Executing docker compose ${action} for '${labName}'...`,
      ],
      _logSeq: 1,
      _drawerLogSeq: 0,
      _cardLogSeq: 0,
      cardExpanded: true,
    };

    state.labTasks.set(labName, task);
    state.activeDrawerLab = labName;
    state.drawerExpanded = true;

    renderResultsOnly();
    renderTaskDrawer(true);
    ensureTaskTicker();

    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${wsProto}//${window.location.host}/ws/task/${encodeURIComponent(labName)}/${encodeURIComponent(action)}`;
    const ws = new WebSocket(wsUrl);

    function appendTaskLog(line) {
      task.logs.push(line);
      if (task.logs.length > 500) {
        task.logs = task.logs.slice(-500);
      }
      task._logSeq += 1;
    }

    ws.onmessage = async (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      const now = Date.now();
      task.elapsedSec = (now - task.startTime) / 1000;

      if (msg.type === "started") {
        appendTaskLog(`[${new Date().toLocaleTimeString()}] $ ${msg.command}`);
      } else if (msg.type === "progress" && msg.data) {
        const d = msg.data;
        const id = d.id || "compose";
        const text = d.text || d.status || "";
        const status = d.status || "";
        const details = d.details ? ` (${d.details})` : "";

        task.items[id] = {
          id,
          status,
          text,
          details: d.details || "",
          current: d.current || 0,
          total: d.total || 0,
        };

        const lowerText = text.toLowerCase();
        if (lowerText.includes("pull") || lowerText.includes("download")) {
          task.isPulling = true;
          task.phase = lowerText.includes("download")
            ? "PULLING & DOWNLOADING"
            : "PULLING IMAGES";
        } else if (lowerText.includes("extract")) {
          task.isPulling = true;
          task.phase = "EXTRACTING LAYERS";
        } else if (lowerText.includes("creat")) {
          task.isPulling = false;
          task.phase = "CREATING CONTAINERS";
        } else if (lowerText.includes("start")) {
          task.isPulling = false;
          task.phase = "STARTING CONTAINERS";
        } else if (lowerText.includes("stop") || lowerText.includes("remov")) {
          task.isPulling = false;
          task.phase = "STOPPING CONTAINERS";
        } else if (lowerText.includes("skipped")) {
          if (action === "pull") task.phase = "ALREADY CACHED";
        }

        if (typeof d.total === "number" && d.total > 0) {
          const prev = task.downloadLayers[id] || {
            current: 0,
            total: d.total,
          };
          const isExtracting = lowerText.includes("extract");
          if (!isExtracting) {
            task.downloadLayers[id] = {
              current: Math.max(
                prev.current,
                Math.min(d.current || 0, d.total),
              ),
              total: Math.max(prev.total, d.total),
            };
          } else {
            task.downloadLayers[id] = {
              current: d.total,
              total: Math.max(prev.total, d.total),
            };
          }

          let sumCur = 0;
          let sumTot = 0;
          for (const l of Object.values(task.downloadLayers)) {
            sumCur += l.current;
            sumTot += l.total;
          }
          task.currentBytes = sumCur;
          task.totalBytes = sumTot;

          const dt = (now - task.lastSampleTime) / 1000;
          if (dt >= 0.4) {
            const deltaBytes = Math.max(0, sumCur - task.lastSampleBytes);
            const instantSpeed = deltaBytes / dt;
            task.speedBps =
              task.speedBps > 0
                ? task.speedBps * 0.6 + instantSpeed * 0.4
                : instantSpeed;
            task.lastSampleBytes = sumCur;
            task.lastSampleTime = now;

            if (task.speedBps > 1024 && sumTot > sumCur) {
              task.etaSec = (sumTot - sumCur) / task.speedBps;
            } else {
              task.etaSec = null;
            }
          }
        }

        const logKey = `${id}:${text}:${status}`;
        if (
          !d.total ||
          status === "Done" ||
          status === "Error" ||
          task._lastLogKey !== logKey
        ) {
          if (!d.total || status === "Done" || status === "Error") {
            appendTaskLog(
              `[${new Date().toLocaleTimeString()}] ${id}: ${text}${details}`,
            );
          }
          task._lastLogKey = logKey;
        }
      } else if (msg.type === "log" && msg.line) {
        appendTaskLog(`[${new Date().toLocaleTimeString()}] ${msg.line}`);
      } else if (msg.type === "error") {
        appendTaskLog(`[ERROR] ${msg.message}`);
        task.phase = "FAILED";
        task.completed = true;
        task.success = false;
      } else if (msg.type === "complete") {
        task.completed = true;
        task.success = Boolean(msg.success);
        task.elapsedSec = msg.duration || task.elapsedSec;
        task.isPulling = false;
        task.etaSec = 0;
        if (task.success) {
          if (task.totalBytes > 0) task.currentBytes = task.totalBytes;
          task.phase = action === "stop" ? "STOPPED" : "READY";
          appendTaskLog(
            `[${new Date().toLocaleTimeString()}] [✓] Completed ${action} in ${task.elapsedSec.toFixed(1)}s.`,
          );
          showToast(
            `Lab '${labName}' ${action} completed in ${task.elapsedSec.toFixed(1)}s.`,
            "success",
          );
        } else {
          task.phase = "FAILED";
          appendTaskLog(
            `[${new Date().toLocaleTimeString()}] [✗] Failed with exit code ${msg.exit_code} (${task.elapsedSec.toFixed(1)}s).`,
          );
          showToast(
            `Failed to ${action} '${labName}' (exit ${msg.exit_code}). See live log.`,
            "error",
            6000,
          );
          window.dispatchEvent(
            new CustomEvent("cyberlab:task-failed", {
              detail: { lab: labName, action, exitCode: msg.exit_code },
            }),
          );
        }

        state.activeLabActions.delete(labName);
        scheduleTaskDrawerRender(true);
        await fetchAllData(false);
        return;
      }

      scheduleTaskDrawerRender(false);
      scheduleTaskCardUpdate(labName);
    };

    ws.onerror = () => {
      if (!task.completed) {
        appendTaskLog(`[!] WebSocket error occurred.`);
        scheduleTaskDrawerRender(true);
      }
    };

    ws.onclose = async () => {
      if (!task.completed) {
        task.completed = true;
        task.isPulling = false;
        state.activeLabActions.delete(labName);
        await fetchAllData(false);
        renderTaskDrawer(true);
        renderResultsOnly();
      }
    };
  }

  function ensureTaskTicker() {
    if (state.taskTimer) return;
    state.taskTimer = setInterval(() => {
      let anyRunning = false;
      const now = Date.now();
      for (const t of state.labTasks.values()) {
        if (!t.completed) {
          t.elapsedSec = (now - t.startTime) / 1000;
          anyRunning = true;
        }
      }
      if (anyRunning) {
        scheduleTaskDrawerRender(false);
      } else {
        clearInterval(state.taskTimer);
        state.taskTimer = null;
      }
    }, 1000);
  }

  function renderTaskDrawer(forceDetails = false) {
    if (!DOM.taskDrawer) return;
    const labName = state.activeDrawerLab;
    const task = labName ? state.labTasks.get(labName) : null;
    if (!task) {
      DOM.taskDrawer.classList.add("hidden");
      return;
    }

    DOM.taskDrawer.classList.remove("hidden");

    const titleText = `${task.action.toUpperCase()} // ${task.lab}`;
    if (DOM.taskTitle.textContent !== titleText) {
      DOM.taskTitle.textContent = titleText;
    }
    if (DOM.taskPhaseBadge.textContent !== task.phase) {
      DOM.taskPhaseBadge.textContent = task.phase;
    }

    let badgeCls =
      "px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider warning-badge status-pulse-busy";
    if (task.phase === "READY" || task.phase === "STOPPED") {
      badgeCls =
        "px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider running-badge";
    } else if (task.phase === "FAILED") {
      badgeCls =
        "px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider danger-badge";
    } else if (task.isPulling) {
      badgeCls =
        "px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider accent-badge status-pulse-busy";
    }
    if (DOM.taskPhaseBadge.className !== badgeCls) {
      DOM.taskPhaseBadge.className = badgeCls;
    }

    if (task.totalBytes > 0) {
      const pct = Math.min(
        100,
        Math.round((task.currentBytes / task.totalBytes) * 100),
      );
      const widthVal = `${pct}%`;
      if (DOM.taskProgressBar.style.width !== widthVal) {
        DOM.taskProgressBar.style.width = widthVal;
      }
      DOM.taskBytesBadge.classList.remove("hidden");
      const bytesText = `${formatBytes(task.currentBytes)} / ${formatBytes(task.totalBytes)} (${pct}%)`;
      if (DOM.taskBytesBadge.textContent !== bytesText) {
        DOM.taskBytesBadge.textContent = bytesText;
      }
    } else if (task.completed) {
      DOM.taskProgressBar.style.width = "100%";
      DOM.taskBytesBadge.classList.add("hidden");
    } else {
      DOM.taskProgressBar.style.width = "35%";
      DOM.taskBytesBadge.classList.add("hidden");
    }

    if (task.speedBps > 0 && !task.completed) {
      DOM.taskSpeedBadge.classList.remove("hidden");
      DOM.taskSpeedBadge.classList.add("inline-flex");
      const speedText = formatSpeed(task.speedBps);
      if (DOM.taskSpeedBadge.textContent !== speedText) {
        DOM.taskSpeedBadge.textContent = speedText;
      }
    } else {
      DOM.taskSpeedBadge.classList.add("hidden");
    }

    const elapsedText = `Elapsed: ${formatClock(task.elapsedSec)}`;
    if (DOM.taskElapsedBadge.textContent !== elapsedText) {
      DOM.taskElapsedBadge.textContent = elapsedText;
    }

    if (task.etaSec !== null && task.etaSec > 0 && !task.completed) {
      DOM.taskEtaBadge.classList.remove("hidden");
      const etaText = `ETA: ~${formatDuration(task.etaSec)}`;
      if (DOM.taskEtaBadge.textContent !== etaText) {
        DOM.taskEtaBadge.textContent = etaText;
      }
    } else {
      DOM.taskEtaBadge.classList.add("hidden");
    }

    if (state.drawerExpanded) {
      if (DOM.taskDrawerBody) DOM.taskDrawerBody.classList.remove("hidden");
      if (DOM.taskToggleIcon) DOM.taskToggleIcon.classList.remove("rotate-180");
      if (DOM.taskToggleText) DOM.taskToggleText.textContent = "Hide Log";
    } else {
      if (DOM.taskDrawerBody) DOM.taskDrawerBody.classList.add("hidden");
      if (DOM.taskToggleIcon) DOM.taskToggleIcon.classList.add("rotate-180");
      if (DOM.taskToggleText) DOM.taskToggleText.textContent = "Show Log";
      return;
    }

    const nowPerf = performance.now();
    if (!forceDetails && !task.completed && nowPerf - _taskDrawerLastDetailRender < 120) {
      return;
    }
    _taskDrawerLastDetailRender = nowPerf;

    const items = Object.values(task.items);
    if (items.length === 0) {
      if (!DOM.taskItemsList.dataset.empty) {
        DOM.taskItemsList.dataset.empty = "1";
        DOM.taskItemsList.innerHTML = `<div class="text-theme-muted italic font-sans">Waiting for Docker Compose events...</div>`;
      }
    } else {
      delete DOM.taskItemsList.dataset.empty;
      DOM.taskItemsList.innerHTML = items
        .map((it) => {
          const pct =
            it.total > 0
              ? ` (${Math.min(100, Math.round((it.current / it.total) * 100))}%)`
              : "";
          const badgeClass =
            it.status === "Done"
              ? "text-theme-running"
              : it.status === "Error"
                ? "text-theme-danger"
                : "text-theme-accent";
          return `
            <div class="flex items-center justify-between gap-2 surface-canvas px-2.5 py-1.5 rounded-lg border border-theme">
              <span class="text-theme-primary truncate" title="${escapeHtml(it.id)}">${escapeHtml(it.id)}</span>
              <span class="${badgeClass} shrink-0">${escapeHtml(it.text || it.status)}${pct}</span>
            </div>
          `;
        })
        .join("");
    }

    if (forceDetails || task._drawerLogSeq !== task._logSeq) {
      task._drawerLogSeq = task._logSeq;
      DOM.taskLogOutput.textContent = task.logs.join("\n");
      DOM.taskLogOutput.scrollTop = DOM.taskLogOutput.scrollHeight;
    }
  }

  if (DOM.btnTaskToggleExpand) {
    DOM.btnTaskToggleExpand.addEventListener("click", () => {
      state.drawerExpanded = !state.drawerExpanded;
      renderTaskDrawer(true);
    });
  }

  if (DOM.btnTaskClose) {
    DOM.btnTaskClose.addEventListener("click", () => {
      state.activeDrawerLab = null;
      DOM.taskDrawer.classList.add("hidden");
    });
  }

  // ============================================================================
  // Interactive Web Terminal (xterm.js + FitAddon + WebSockets)
  // ============================================================================
  function openTerminalModal(labName, containerName = null) {
    const lab = state.allLabs.find((l) => l.name === labName);
    if (!lab || !lab.status || !lab.status.running) {
      showToast(
        `Lab '${labName}' must be running to open an interactive shell.`,
        "warning",
      );
      return;
    }

    closeTerminalModal();

    DOM.termLabName.textContent = labName;
    DOM.termContainerBadge.textContent = "CONNECTING...";
    DOM.termContainerBadge.className =
      "text-[11px] font-mono px-2 py-0.5 rounded running-badge shrink-0";
    DOM.terminalModal.classList.remove("hidden");

    // Build container selector if >1 containers
    const containers = lab.status.containers || [];
    const containerIds = lab.status.container_ids || [];
    if (DOM.termContainerSelect) {
      if (containers.length > 1) {
        DOM.termContainerSelect.innerHTML = containers
          .map((c, i) => {
            const name =
              typeof c === "object"
                ? c.name || containerIds[i] || `container-${i}`
                : String(c);
            return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
          })
          .join("");
        if (containerName) DOM.termContainerSelect.value = containerName;
        DOM.termContainerSelect.classList.remove("hidden");
      } else {
        DOM.termContainerSelect.classList.add("hidden");
        DOM.termContainerSelect.innerHTML = "";
      }
    }

    function connectTerminal(selectedContainer) {
      if (typeof window.Terminal === "undefined") {
        showToast("xterm.js library is not available.", "error");
        return;
      }

      const isDark =
        document.documentElement.getAttribute("data-theme") !== "light";
      const term = new window.Terminal({
        cursorBlink: true,
        cursorStyle: "block",
        fontFamily: '"JetBrains Mono", "Fira Code", monospace',
        fontSize: 13,
        lineHeight: 1.25,
        theme: isDark
          ? {
              background: "#0b0d11",
              foreground: "#f4f3ef",
              cursor: "#e5852b",
              selectionBackground: "#1c212d",
              black: "#0b0d11",
              red: "#ef4444",
              green: "#10b981",
              yellow: "#f59e0b",
              blue: "#3b82f6",
              magenta: "#d946ef",
              cyan: "#06b6d4",
              white: "#f4f3ef",
              brightBlack: "#2b3140",
              brightRed: "#fca5a5",
              brightGreen: "#4ade80",
              brightYellow: "#fbbf24",
              brightBlue: "#60a5fa",
              brightMagenta: "#e879f9",
              brightCyan: "#22d3ee",
              brightWhite: "#ffffff",
            }
          : {
              background: "#f4f3ee",
              foreground: "#141518",
              cursor: "#c25e00",
              selectionBackground: "#eae8e1",
              black: "#141518",
              red: "#dc2626",
              green: "#059669",
              yellow: "#c25e00",
              blue: "#2563eb",
              magenta: "#7c3aed",
              cyan: "#0891b2",
              white: "#f4f3ee",
              brightBlack: "#6b7280",
              brightRed: "#b91c1c",
              brightGreen: "#047857",
              brightYellow: "#9a4900",
              brightBlue: "#1d4ed8",
              brightMagenta: "#6d28d9",
              brightCyan: "#0e7490",
              brightWhite: "#ffffff",
            },
      });

      state.termInstance = term;

      const FitClass =
        (window.FitAddon && window.FitAddon.FitAddon) || window.FitAddon;
      if (FitClass) {
        const fit = new FitClass();
        term.loadAddon(fit);
        state.fitAddonInstance = fit;
      }

      function safeFitTerminal(expectedTerm) {
        if (
          !state.fitAddonInstance ||
          !state.termInstance ||
          (expectedTerm && state.termInstance !== expectedTerm) ||
          !DOM.terminalModal ||
          DOM.terminalModal.classList.contains("hidden") ||
          !DOM.terminalContainer ||
          DOM.terminalContainer.offsetWidth <= 0 ||
          DOM.terminalContainer.offsetHeight <= 0
        ) {
          return false;
        }
        try {
          state.fitAddonInstance.fit();
          return true;
        } catch (_) {
          return false;
        }
      }

      term.open(DOM.terminalContainer);

      setTimeout(() => {
        safeFitTerminal(term);
      }, 60);

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const containerParam = selectedContainer
        ? `?container=${encodeURIComponent(selectedContainer)}`
        : "";
      const wsUrl = `${protocol}//${window.location.host}/ws/terminal/${encodeURIComponent(labName)}${containerParam}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      state.termWs = ws;

      ws.onopen = () => {
        DOM.termContainerBadge.textContent = "CONNECTED";
        DOM.termContainerBadge.className =
          "text-[11px] font-mono px-2 py-0.5 rounded running-badge shrink-0";

        if (safeFitTerminal(term)) {
          ws.send(
            JSON.stringify({
              type: "resize",
              cols: term.cols,
              rows: term.rows,
            }),
          );
        }
        term.focus();
      };

      ws.onmessage = (event) => {
        if (typeof event.data === "string") {
          term.write(event.data);
        } else {
          term.write(new Uint8Array(event.data));
        }
      };

      ws.onerror = (e) => {
        console.warn("Terminal WS error:", e);
        DOM.termContainerBadge.textContent = "ERROR";
        DOM.termContainerBadge.className =
          "text-[11px] font-mono px-2 py-0.5 rounded danger-badge shrink-0";
      };

      ws.onclose = () => {
        DOM.termContainerBadge.textContent = "DISCONNECTED";
        DOM.termContainerBadge.className =
          "text-[11px] font-mono px-2 py-0.5 rounded surface-elevated border border-theme text-theme-muted shrink-0";
        term.write("\r\n\x1b[33m[Shell session disconnected]\x1b[0m\r\n");
      };

      term.onData((data) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      });

      if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
          if (safeFitTerminal(term) && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: "resize",
                cols: term.cols,
                rows: term.rows,
              }),
            );
          }
        });
        ro.observe(DOM.terminalContainer);
        state.termResizeObserver = ro;
      }
    }

    // Side-by-side README split setup
    state.termActiveLab = labName;
    state.termReadmeVisible = false;
    if (DOM.termReadmePane) {
      DOM.termReadmePane.classList.add("hidden");
      DOM.termReadmePane.innerHTML = "";
      DOM.termReadmePane._loadedLab = null;
    }
    if (DOM.btnTermToggleReadme) {
      DOM.btnTermToggleReadme.setAttribute("aria-pressed", "false");
      DOM.btnTermToggleReadme.classList.remove("accent-badge");
      DOM.btnTermToggleReadme.onclick = async () => {
        state.termReadmeVisible = !state.termReadmeVisible;
        if (DOM.termReadmePane) {
          DOM.termReadmePane.classList.toggle(
            "hidden",
            !state.termReadmeVisible,
          );
        }
        DOM.btnTermToggleReadme.setAttribute(
          "aria-pressed",
          String(state.termReadmeVisible),
        );
        DOM.btnTermToggleReadme.classList.toggle(
          "accent-badge",
          state.termReadmeVisible,
        );

        if (
          state.termReadmeVisible &&
          DOM.termReadmePane &&
          DOM.termReadmePane._loadedLab !== labName
        ) {
          DOM.termReadmePane.innerHTML = `<div class="py-8 text-center text-theme-muted font-mono text-xs">${ICONS.spinner} Loading README...</div>`;
          try {
            const res = await apiFetch(
              `/api/labs/${encodeURIComponent(labName)}/readme`,
            );
            renderMarkdownInto(
              DOM.termReadmePane,
              res && res.success ? res.content : "",
              labName,
            );
            DOM.termReadmePane._loadedLab = labName;
          } catch (err) {
            DOM.termReadmePane.innerHTML = `<div class="text-theme-danger font-mono text-xs">Failed to load README: ${escapeHtml(err.message)}</div>`;
          }
        }

        requestAnimationFrame(() => {
          setTimeout(() => {
            if (state.fitAddonInstance) {
              try {
                state.fitAddonInstance.fit();
              } catch (_) {}
            }
          }, 50);
        });
      };
    }

    function disposePrimaryXtermSafely() {
      if (state.termWs) {
        try {
          state.termWs.onclose = null;
          state.termWs.close();
        } catch (_) {}
        state.termWs = null;
      }
      if (state.termResizeObserver) {
        try {
          state.termResizeObserver.disconnect();
        } catch (_) {}
        state.termResizeObserver = null;
      }
      const oldTerm = state.termInstance;
      state.termInstance = null;
      state.fitAddonInstance = null;
      if (oldTerm) {
        const oldEl = oldTerm.element;
        if (oldEl) {
          oldEl.style.position = "absolute";
          oldEl.style.inset = "8px";
          oldEl.style.visibility = "hidden";
          oldEl.style.pointerEvents = "none";
          oldEl.style.zIndex = "0";
        }
        setTimeout(() => {
          try {
            oldTerm.dispose();
          } catch (_) {}
          if (oldEl && oldEl.parentElement) {
            oldEl.parentElement.removeChild(oldEl);
          }
        }, 180);
      }
    }

    // Initial connect
    const initContainer =
      containerName ||
      (DOM.termContainerSelect && DOM.termContainerSelect.value) ||
      null;
    connectTerminal(initContainer);

    // Wire container select to reconnect
    if (DOM.termContainerSelect && containers.length > 1) {
      DOM.termContainerSelect.onchange = () => {
        disposePrimaryXtermSafely();
        DOM.termContainerBadge.textContent = "CONNECTING...";
        DOM.termContainerBadge.className =
          "text-[11px] font-mono px-2 py-0.5 rounded running-badge shrink-0";
        connectTerminal(DOM.termContainerSelect.value);
      };
    }

    window.dispatchEvent(
      new CustomEvent("cyberlab:terminal-open", {
        detail: { labName, containerName: initContainer, containers },
      }),
    );
  }

  function closeTerminalModal() {
    window.dispatchEvent(new CustomEvent("cyberlab:terminal-close"));
    if (state.termWs) {
      try {
        state.termWs.onclose = null;
        state.termWs.close();
      } catch (_) {}
      state.termWs = null;
    }
    if (state.termResizeObserver) {
      try {
        state.termResizeObserver.disconnect();
      } catch (_) {}
      state.termResizeObserver = null;
    }
    const oldTerm = state.termInstance;
    state.termInstance = null;
    state.fitAddonInstance = null;
    if (oldTerm) {
      const oldEl = oldTerm.element;
      if (oldEl) {
        oldEl.style.position = "absolute";
        oldEl.style.inset = "8px";
        oldEl.style.visibility = "hidden";
        oldEl.style.pointerEvents = "none";
      }
      setTimeout(() => {
        try {
          oldTerm.dispose();
        } catch (_) {}
        if (oldEl && oldEl.parentElement) {
          oldEl.parentElement.removeChild(oldEl);
        }
      }, 180);
    }
    state.termActiveLab = null;
    state.termReadmeVisible = false;
    if (DOM.termReadmePane) {
      DOM.termReadmePane.classList.add("hidden");
      DOM.termReadmePane.innerHTML = "";
      DOM.termReadmePane._loadedLab = null;
    }
    if (DOM.terminalModal) DOM.terminalModal.classList.add("hidden");
  }

  if (DOM.btnTermClear) {
    DOM.btnTermClear.addEventListener("click", () => {
      if (state.termInstance) state.termInstance.clear();
    });
  }
  if (DOM.btnCloseTerminal) {
    DOM.btnCloseTerminal.addEventListener("click", closeTerminalModal);
  }

  // ============================================================================
  // Live Streaming Logs Modal (WebSockets + Buffer)
  // ============================================================================
  function renderFilteredLogs() {
    if (!DOM.logsContent) return;
    const rawFilter = (state.logsFilterText || "").trim();
    const lines = state.logsBuffer || [];
    let outputText = "";

    if (!rawFilter) {
      outputText = lines.join("");
    } else {
      let matcher = null;
      if (rawFilter.startsWith("/") && rawFilter.lastIndexOf("/") > 0) {
        const lastSlash = rawFilter.lastIndexOf("/");
        const pattern = rawFilter.slice(1, lastSlash);
        const flags = rawFilter.slice(lastSlash + 1) || "i";
        try {
          const re = new RegExp(pattern, flags);
          matcher = (ln) => re.test(ln);
        } catch (_) {
          matcher = null;
        }
      }
      if (!matcher) {
        const q = rawFilter.toLowerCase();
        matcher = (ln) => ln.toLowerCase().includes(q);
      }
      const matched = [];
      for (const chunk of lines) {
        for (const subLine of chunk.split(/(?<=\n)/)) {
          if (matcher(subLine)) matched.push(subLine);
        }
      }
      outputText =
        matched.length > 0
          ? matched.join("")
          : `[No log lines match filter: "${rawFilter}"]`;
    }

    DOM.logsContent.textContent = outputText;
    if (DOM.chkAutoScroll && DOM.chkAutoScroll.checked) {
      DOM.logsContent.scrollTop = DOM.logsContent.scrollHeight;
    }
  }

  function connectLogsStream(labName, containerName = "") {
    if (state.logsWs) {
      try {
        state.logsWs.onclose = null;
        state.logsWs.close();
      } catch (_) {}
      state.logsWs = null;
    }
    state.logsBuffer = [];
    const targetLabel = containerName
      ? `${labName} (${containerName})`
      : labName;
    if (DOM.logsContent) {
      DOM.logsContent.textContent = `Connecting to live container log stream for '${targetLabel}'...\n`;
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const containerParam = containerName
      ? `?container=${encodeURIComponent(containerName)}`
      : "";
    const wsUrl = `${protocol}//${window.location.host}/ws/logs/${encodeURIComponent(labName)}${containerParam}`;
    const ws = new WebSocket(wsUrl);
    state.logsWs = ws;

    ws.onopen = () => {
      state.logsBuffer.push(`[Live stream attached to ${targetLabel}]\n\n`);
      renderFilteredLogs();
    };

    ws.onmessage = (event) => {
      const line = String(event.data).replace(ANSI_ESCAPE_RE, "");
      state.logsBuffer.push(line);
      if (state.logsBuffer.length > 2500) {
        state.logsBuffer.shift();
      }
      if (!state.logsFilterText && DOM.logsContent) {
        DOM.logsContent.textContent += line;
        if (DOM.chkAutoScroll && DOM.chkAutoScroll.checked) {
          DOM.logsContent.scrollTop = DOM.logsContent.scrollHeight;
        }
      } else {
        renderFilteredLogs();
      }
    };

    ws.onerror = (e) => {
      console.warn("Logs WS error:", e);
      state.logsBuffer.push(
        `\n[WebSocket error occurred while streaming logs]`,
      );
      renderFilteredLogs();
    };

    ws.onclose = () => {
      state.logsBuffer.push(`\n[Log stream closed]`);
      renderFilteredLogs();
    };
  }

  function openLogsModal(labName) {
    closeLogsModal();

    state.logsLabName = labName;
    state.logsFilterText = "";
    if (DOM.logsLabName) DOM.logsLabName.textContent = labName;
    if (DOM.logsSearchInput) DOM.logsSearchInput.value = "";

    const lab = state.allLabs.find((l) => l.name === labName);
    const containers = (lab && lab.status && lab.status.containers) || [];

    if (DOM.logsContainerSelect) {
      if (containers.length > 1) {
        DOM.logsContainerSelect.innerHTML =
          `<option value="">All Services (${containers.length})</option>` +
          containers
            .map((c) => {
              const cname =
                typeof c === "object"
                  ? c.name || c.id || "container"
                  : String(c);
              return `<option value="${escapeHtml(cname)}">${escapeHtml(cname)}</option>`;
            })
            .join("");
        DOM.logsContainerSelect.classList.remove("hidden");
        DOM.logsContainerSelect.onchange = () => {
          connectLogsStream(labName, DOM.logsContainerSelect.value || "");
        };
      } else {
        DOM.logsContainerSelect.classList.add("hidden");
        DOM.logsContainerSelect.innerHTML = "";
        DOM.logsContainerSelect.onchange = null;
      }
    }

    if (DOM.logsModal) DOM.logsModal.classList.remove("hidden");
    connectLogsStream(labName, "");
  }

  function closeLogsModal() {
    if (state.logsWs) {
      try {
        state.logsWs.onclose = null;
        state.logsWs.close();
      } catch (_) {}
      state.logsWs = null;
    }
    state.logsBuffer = [];
    state.logsLabName = null;
    state.logsFilterText = "";
    if (DOM.logsSearchInput) DOM.logsSearchInput.value = "";
    if (DOM.logsModal) DOM.logsModal.classList.add("hidden");
  }

  if (DOM.logsSearchInput) {
    DOM.logsSearchInput.addEventListener("input", () => {
      state.logsFilterText = DOM.logsSearchInput.value || "";
      renderFilteredLogs();
    });
  }

  if (DOM.btnCloseLogs) {
    DOM.btnCloseLogs.addEventListener("click", closeLogsModal);
  }

  if (DOM.btnCopyLogs) {
    DOM.btnCopyLogs.addEventListener("click", () => {
      const text = (DOM.logsContent && DOM.logsContent.textContent) || "";
      if (!text.trim()) {
        showToast("No logs to copy.", "warning");
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          showToast("Logs copied to clipboard!", "success");
        });
      } else {
        showToast("Clipboard API not available.", "error");
      }
    });
  }

  // ============================================================================
  // Theme Switcher (3-pill: ember / teal / light — persisted in localStorage)
  // ============================================================================
  function initTheme() {
    const THEME_KEY = "cyberlab_theme";
    const ALLOWED = ["ember", "teal", "light"];

    function applyTheme(theme) {
      const t = ALLOWED.includes(theme) ? theme : "ember";
      document.documentElement.setAttribute("data-theme", t);
      try {
        window.localStorage.setItem(THEME_KEY, t);
      } catch {}

      // Update pill aria-pressed states
      document.querySelectorAll("[data-set-theme]").forEach((btn) => {
        const isActive = btn.dataset.setTheme === t;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
      });

      // Re-theme xterm if open
      if (state.termInstance) {
        const isDark = t !== "light";
        state.termInstance.options.theme = isDark
          ? { background: "#0b0d11", foreground: "#f4f3ef", cursor: "#e5852b" }
          : { background: "#f4f3ee", foreground: "#141518", cursor: "#c25e00" };
      }
    }

    // Wire pills
    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.addEventListener("click", () => applyTheme(btn.dataset.setTheme));
    });

    // Apply saved or default on boot
    let saved = "ember";
    try {
      saved = window.localStorage.getItem(THEME_KEY) || "ember";
    } catch {}
    applyTheme(saved);
  }

  // ============================================================================
  // Inspector Drawer — Right Slide-Over (Overview & Notes / README / Compose)
  // ============================================================================
  async function loadInspectorContainerDetails(labName) {
    if (!DOM.inspectorInspectContent) return;
    DOM.inspectorInspectContent.innerHTML = `<div class="py-3 text-center text-theme-muted font-mono text-xs">${ICONS.spinner} Inspecting containers...</div>`;
    try {
      const res = await apiFetch(
        `/api/labs/${encodeURIComponent(labName)}/inspect`,
      );
      if (
        !res ||
        !res.success ||
        !Array.isArray(res.containers) ||
        res.containers.length === 0
      ) {
        DOM.inspectorInspectContent.innerHTML = `<div class="text-theme-muted italic text-xs py-2">No live container inspection details available.</div>`;
        return;
      }

      DOM.inspectorInspectContent.innerHTML = res.containers
        .map((c) => {
          const netsHtml =
            Array.isArray(c.networks) && c.networks.length > 0
              ? c.networks
                  .map(
                    (n) =>
                      `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md surface-card border border-theme font-mono text-[11px] text-theme-secondary"><strong class="text-theme-primary">${escapeHtml(n.name)}</strong> ${escapeHtml(n.ip || "no-ip")}${n.gateway ? ` <span class="text-theme-muted">(gw ${escapeHtml(n.gateway)})</span>` : ""}</span>`,
                  )
                  .join("")
              : `<span class="text-theme-muted text-[11px]">No bridge network attached</span>`;

          const envs = Array.isArray(c.env) ? c.env.slice(0, 12) : [];
          const envHtml =
            envs.length > 0
              ? `<details class="mt-1.5">
                  <summary class="text-[11px] font-medium text-theme-muted hover:text-theme-primary cursor-pointer select-none">Environment (${c.env.length} vars)</summary>
                  <div class="mt-1.5 max-h-36 overflow-y-auto surface-canvas border border-theme rounded-lg p-2 space-y-1 font-mono text-[11px]">
                    ${envs
                      .map(
                        (e) =>
                          `<div class="truncate"><span class="text-theme-accent">${escapeHtml(e.key)}</span>=<span class="text-theme-secondary">${escapeHtml(e.value)}</span></div>`,
                      )
                      .join("")}
                    ${c.env.length > 12 ? `<div class="text-theme-muted italic">+${c.env.length - 12} more variables</div>` : ""}
                  </div>
                </details>`
              : "";

          const statusTone =
            c.health && c.health !== "none"
              ? `${c.status} (${c.health})`
              : c.status || "running";
          return `
            <div class="surface-elevated border border-theme rounded-lg p-2.5 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono text-xs font-semibold text-theme-primary truncate">${escapeHtml(c.name)}</span>
                <span class="running-badge px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0">${escapeHtml(statusTone)}</span>
              </div>
              <div class="text-[11px] font-mono text-theme-muted truncate" title="${escapeHtml(c.image || "")}">${escapeHtml(c.image || "")}</div>
              <div class="flex flex-wrap gap-1.5 pt-0.5">${netsHtml}</div>
              ${envHtml}
            </div>
          `;
        })
        .join("");
    } catch (err) {
      DOM.inspectorInspectContent.innerHTML = `<div class="text-theme-danger font-mono text-xs py-2">Inspect failed: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openInspectorDrawer(labName) {
    const lab = state.allLabs.find((l) => l.name === labName);
    if (!lab) return;

    const isBusy = state.activeLabActions.has(labName);
    const isRunning = Boolean(lab.status && lab.status.running);
    const ttlSec =
      lab.status && typeof lab.status.ttl_remaining_sec === "number"
        ? lab.status.ttl_remaining_sec
        : null;

    // Populate header
    if (DOM.detailsLabTitle) DOM.detailsLabTitle.textContent = labName;
    if (DOM.detailsLabPath)
      DOM.detailsLabPath.textContent = lab.rel_path || lab.folder_path || "";

    // Video walkthrough quick-launch link
    if (DOM.inspectorWalkthroughLink) {
      const hasVideo = Boolean(lab.walkthrough_url);
      DOM.inspectorWalkthroughLink.href = lab.walkthrough_url || "#";
      DOM.inspectorWalkthroughLink.title =
        lab.walkthrough_title || "Watch Verified Video Walkthrough";
      DOM.inspectorWalkthroughLink.classList.toggle("hidden", !hasVideo);
      DOM.inspectorWalkthroughLink.classList.toggle("inline-flex", hasVideo);
    }

    // Status badge in summary box
    if (DOM.inspectorStatusBadge) {
      if (isBusy) {
        DOM.inspectorStatusBadge.textContent = "Busy";
        DOM.inspectorStatusBadge.className =
          "text-[11px] font-semibold px-2 py-0.5 rounded-full warning-badge status-pulse-busy";
      } else if (isRunning) {
        DOM.inspectorStatusBadge.textContent = "Running";
        DOM.inspectorStatusBadge.className =
          "text-[11px] font-semibold px-2 py-0.5 rounded-full running-badge";
      } else {
        DOM.inspectorStatusBadge.textContent = "Stopped";
        DOM.inspectorStatusBadge.className =
          "text-[11px] font-medium px-2 py-0.5 rounded-full surface-elevated text-theme-muted border border-theme";
      }
    }

    // Populate Overview tab
    if (DOM.inspectorDescription) {
      DOM.inspectorDescription.textContent =
        lab.description || "No description available for this lab.";
    }

    // Quick Controls inside Inspector
    if (DOM.inspectorQuickActions) {
      if (isBusy) {
        DOM.inspectorQuickActions.innerHTML = `
          <button type="button" data-inspector-action="open-drawer" class="px-3 py-1.5 rounded-lg accent-badge text-xs font-medium inline-flex items-center gap-1.5">
            ${ICONS.spinner}
            <span>View Console</span>
          </button>
        `;
      } else if (isRunning) {
        DOM.inspectorQuickActions.innerHTML = `
          <button type="button" data-inspector-action="terminal" class="px-3 py-1.5 rounded-lg btn-accent text-xs font-semibold inline-flex items-center gap-1.5">
            ${ICONS.terminal}<span>Open Shell</span>
          </button>
          <button type="button" data-inspector-action="logs" class="px-3 py-1.5 rounded-lg btn-ghost text-xs font-medium inline-flex items-center gap-1.5">
            ${ICONS.logs}<span>Live Logs</span>
          </button>
          <button type="button" data-inspector-action="restart" class="px-3 py-1.5 rounded-lg btn-ghost text-xs font-medium inline-flex items-center gap-1.5">
            ${ICONS.restart}<span>Restart</span>
          </button>
          <button type="button" data-inspector-action="reset" class="px-3 py-1.5 rounded-lg btn-ghost text-xs font-medium inline-flex items-center gap-1.5" title="Factory Reset (down -v & restart)">
            ${ICONS.reset}<span>Reset</span>
          </button>
          <button type="button" data-inspector-action="stop" class="px-3 py-1.5 rounded-lg danger-badge hover:opacity-90 text-xs font-medium inline-flex items-center gap-1.5">
            ${ICONS.square}<span>Stop</span>
          </button>
        `;
      } else {
        DOM.inspectorQuickActions.innerHTML = `
          <button type="button" data-inspector-action="start" class="px-3 py-1.5 rounded-lg btn-accent text-xs font-semibold inline-flex items-center gap-1.5">
            ${ICONS.play}<span>Start Lab</span>
          </button>
          <button type="button" data-inspector-action="pull" class="px-3 py-1.5 rounded-lg btn-ghost text-xs font-medium inline-flex items-center gap-1.5">
            ${ICONS.pull}<span>Pull Images</span>
          </button>
        `;
      }
    }

    // Auto-Stop TTL selector
    if (DOM.inspectorTtlWrap) {
      DOM.inspectorTtlWrap.classList.toggle("hidden", !isRunning);
      if (isRunning && DOM.inspectorTtlSelect) {
        if (ttlSec !== null && ttlSec > 0) {
          const mins = Math.ceil(ttlSec / 60);
          const matchedPreset = ["30", "60", "120"].find(
            (v) => Math.abs(Number(v) - mins) <= 2,
          );
          DOM.inspectorTtlSelect.value = matchedPreset || "60";
          if (DOM.inspectorTtlRemaining) {
            DOM.inspectorTtlRemaining.textContent = `${formatDuration(ttlSec)} left`;
            DOM.inspectorTtlRemaining.classList.remove("hidden");
          }
        } else {
          DOM.inspectorTtlSelect.value = "0";
          if (DOM.inspectorTtlRemaining) {
            DOM.inspectorTtlRemaining.textContent = "";
            DOM.inspectorTtlRemaining.classList.add("hidden");
          }
        }

        DOM.inspectorTtlSelect.onchange = async () => {
          const minutes = Number(DOM.inspectorTtlSelect.value) || 0;
          try {
            const res = await apiPost(
              `/api/labs/${encodeURIComponent(labName)}/ttl`,
              { minutes },
            );
            if (DOM.inspectorTtlRemaining) {
              if (res && res.ttl_remaining_sec) {
                DOM.inspectorTtlRemaining.textContent = `${formatDuration(res.ttl_remaining_sec)} left`;
                DOM.inspectorTtlRemaining.classList.remove("hidden");
              } else {
                DOM.inspectorTtlRemaining.textContent = "";
                DOM.inspectorTtlRemaining.classList.add("hidden");
              }
            }
            showToast(
              minutes > 0
                ? `Auto-stop timer set to ${minutes}m for '${labName}'.`
                : `Auto-stop timer cleared for '${labName}'.`,
              "success",
              2500,
            );
            await fetchAllData(false);
          } catch (err) {
            showToast(`Failed to update TTL: ${err.message}`, "error");
          }
        };
      }
    }

    // Attackbox Pairing (attach tools suite container onto lab network)
    if (DOM.inspectorAttachBox) {
      const isToolsLab =
        lab.category === "09_tools" ||
        (lab.folder_path || "").startsWith("tools");
      const showAttach = isRunning && !isToolsLab;
      DOM.inspectorAttachBox.classList.toggle("hidden", !showAttach);
      if (showAttach && DOM.inspectorToolSelect && DOM.btnAttachTool) {
        // Host-network tools cannot join a lab network; list offensive ones first.
        const offensive = (l) => Number((l.folder_path || "").includes("offensive"));
        const toolLabs = state.allLabs
          .filter(
            (l) =>
              (l.category === "09_tools" ||
                (l.folder_path || "").startsWith("tools")) &&
              !/host mode/i.test(l.port_info || ""),
          )
          .sort((a, b) => offensive(b) - offensive(a));
        const options =
          toolLabs.length > 0 ? toolLabs : [{ name: "attackbox-kali" }];
        DOM.inspectorToolSelect.innerHTML = options
          .map(
            (t) =>
              `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`,
          )
          .join("");

        DOM.btnAttachTool.disabled = false;
        DOM.btnAttachTool.onclick = async () => {
          const toolName = DOM.inspectorToolSelect.value || "attackbox-kali";
          DOM.btnAttachTool.disabled = true;
          const prevText = DOM.btnAttachTool.textContent;
          DOM.btnAttachTool.textContent = "Attaching...";
          try {
            const res = await apiPost(
              `/api/labs/${encodeURIComponent(labName)}/attach-tool`,
              { tool: toolName },
            );
            showToast(
              `Attached '${toolName}' to '${res.network}' (${(res.targets || []).join(", ") || "ready"})`,
              "success",
              4000,
            );
            await fetchAllData(false);
            closeInspectorDrawer();
            openTerminalModal(toolName, res.tool_container || null);
          } catch (err) {
            showToast(`Attach failed: ${err.message}`, "error");
          } finally {
            DOM.btnAttachTool.disabled = false;
            DOM.btnAttachTool.textContent = prevText || "Attach & Open Shell";
          }
        };
      }
    }

    // Network, Env & File Inspector
    if (DOM.inspectorNetworkBox) {
      DOM.inspectorNetworkBox.classList.toggle("hidden", !isRunning);
      if (DOM.inspectorFilesOutput) {
        DOM.inspectorFilesOutput.classList.add("hidden");
        DOM.inspectorFilesOutput.textContent = "";
      }
      if (isRunning) {
        loadInspectorContainerDetails(labName);
        if (DOM.btnRefreshInspect) {
          DOM.btnRefreshInspect.onclick = () =>
            loadInspectorContainerDetails(labName);
        }
        if (DOM.btnInspectFiles) {
          DOM.btnInspectFiles.onclick = async () => {
            const targetPath =
              (DOM.inspectorFilePath && DOM.inspectorFilePath.value.trim()) ||
              "/app";
            if (DOM.inspectorFilesOutput) {
              DOM.inspectorFilesOutput.classList.remove("hidden");
              DOM.inspectorFilesOutput.textContent = `Listing ${targetPath}...`;
            }
            try {
              const res = await apiFetch(
                `/api/labs/${encodeURIComponent(labName)}/files?path=${encodeURIComponent(targetPath)}`,
              );
              if (DOM.inspectorFilesOutput) {
                DOM.inspectorFilesOutput.textContent =
                  (res && res.output) || "(empty output)";
              }
            } catch (err) {
              if (DOM.inspectorFilesOutput) {
                DOM.inspectorFilesOutput.textContent = `Error: ${err.message}`;
              }
            }
          };
        }
      }
    }

    // CLI quick-copy commands
    // `./lab` only knows the labs listed in its script.
    const compose = lab.discovered
      ? `cd ${lab.rel_path} && docker compose ${lab.project ? `-p ${lab.project} ` : ""}`
      : "";
    const startCmd = lab.discovered ? `${compose}up -d` : `./lab start ${labName}`;
    const shellCmd = lab.discovered ? `${compose}exec SERVICE sh` : `./lab shell ${labName}`;
    if (DOM.inspectorStartCmdLabel)
      DOM.inspectorStartCmdLabel.textContent = startCmd;
    if (DOM.inspectorShellCmdLabel)
      DOM.inspectorShellCmdLabel.textContent = shellCmd;

    if (DOM.btnCopyStartCmd) {
      DOM.btnCopyStartCmd.onclick = () =>
        copyToClipboard(startCmd, "Start command copied!");
    }
    if (DOM.btnCopyShellCmd) {
      DOM.btnCopyShellCmd.onclick = () =>
        copyToClipboard(shellCmd, "Shell command copied!");
    }

    // Running containers list with direct multi-container shell launch
    if (DOM.inspectorContainersList) {
      const containers =
        lab.status && lab.status.containers ? lab.status.containers : [];
      const containerIds =
        lab.status && lab.status.container_ids ? lab.status.container_ids : [];
      if (containers.length === 0) {
        DOM.inspectorContainersList.innerHTML = `<div class="text-theme-muted italic text-xs py-2">Lab is not currently running.</div>`;
      } else {
        DOM.inspectorContainersList.innerHTML = containers
          .map((c, idx) => {
            const name =
              typeof c === "object" ? c.name || c.id || "container" : String(c);
            const rawId =
              typeof c === "object" && c.id ? c.id : containerIds[idx] || "";
            const shortId = rawId ? String(rawId).slice(0, 12) : "";
            return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 surface-elevated border border-theme rounded-lg">
              <div class="min-w-0 flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full bg-[var(--running)] shrink-0"></span>
                <span class="font-mono text-xs text-theme-primary truncate">${escapeHtml(name)}</span>
                ${shortId ? `<span class="font-mono text-[10px] text-theme-muted shrink-0">${escapeHtml(shortId)}</span>` : ""}
              </div>
              <button type="button" data-inspector-shell="${escapeHtml(name)}" class="px-2 py-0.5 rounded btn-ghost text-[11px] font-medium inline-flex items-center gap-1 shrink-0" title="Open shell in ${escapeHtml(name)}">
                ${ICONS.terminal}<span>Shell</span>
              </button>
            </div>`;
          })
          .join("");
      }
    }

    // Published ports list
    if (DOM.inspectorPortsList) {
      const ports = Array.isArray(lab.ports) ? lab.ports : [];
      if (ports.length === 0) {
        DOM.inspectorPortsList.innerHTML = `<div class="text-theme-muted italic text-xs py-2">No published ports for this lab.</div>`;
      } else {
        const host = window.location.hostname;
        DOM.inspectorPortsList.innerHTML = ports
          .map((p) => {
            const url = `http://${host}:${p}`;
            return `
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs accent-badge px-2 py-1 rounded-md">:${escapeHtml(String(p))}</span>
              <a href="${escapeHtml(url)}" target="_blank" rel="noopener" class="text-xs text-theme-accent hover:underline truncate">${escapeHtml(url)}</a>
            </div>`;
          })
          .join("");
      }
    }

    // Personal scratchpad — load saved notes
    if (DOM.labNotesTextarea) {
      const noteKey = `cyberlab_notes_${labName}`;
      let savedNote = "";
      try {
        savedNote = window.localStorage.getItem(noteKey) || "";
      } catch {}
      DOM.labNotesTextarea.value = savedNote;
      if (DOM.labNotesStatus) {
        DOM.labNotesStatus.textContent = savedNote
          ? "Saved locally"
          : "Nothing saved yet";
      }

      // Auto-save on input (debounced)
      DOM.labNotesTextarea._notesDebounce = null;
      DOM.labNotesTextarea.oninput = () => {
        if (DOM.labNotesStatus) DOM.labNotesStatus.textContent = "Saving...";
        clearTimeout(DOM.labNotesTextarea._notesDebounce);
        DOM.labNotesTextarea._notesDebounce = setTimeout(() => {
          try {
            window.localStorage.setItem(noteKey, DOM.labNotesTextarea.value);
          } catch {}
          if (DOM.labNotesStatus) {
            DOM.labNotesStatus.textContent = DOM.labNotesTextarea.value
              ? "Saved locally"
              : "Cleared";
          }
        }, 450);
      };
    }

    // Activate Overview tab and reset lazy-load flags for the newly selected lab
    setInspectorTab("overview");
    if (DOM.detailsReadmeContent) {
      DOM.detailsReadmeContent._loaded = false;
      DOM.detailsReadmeContent.innerHTML = `<div class="py-8 text-center text-theme-muted text-xs">Loading README...</div>`;
    }
    if (DOM.detailsComposeContent) {
      DOM.detailsComposeContent._loaded = false;
      DOM.detailsComposeContent.textContent = "";
    }

    // Track which lab is open (for lazy load tabs)
    DOM.inspectorDrawer._currentLab = labName;

    // Show drawer + backdrop
    if (DOM.inspectorBackdrop) DOM.inspectorBackdrop.classList.remove("hidden");
    if (DOM.inspectorDrawer) DOM.inspectorDrawer.classList.remove("hidden");
    window.dispatchEvent(
      new CustomEvent("cyberlab:inspector-open", {
        detail: { labName, lab },
      }),
    );
  }

  function closeInspectorDrawer() {
    if (DOM.inspectorBackdrop) DOM.inspectorBackdrop.classList.add("hidden");
    if (DOM.inspectorDrawer) DOM.inspectorDrawer.classList.add("hidden");
  }

  function setInspectorTab(tab) {
    const tabs = ["overview", "readme", "compose"];
    const btnMap = {
      overview: DOM.tabOverviewBtn,
      readme: DOM.tabReadmeBtn,
      compose: DOM.tabComposeBtn,
    };
    const panelMap = {
      overview: DOM.detailsOverviewContent,
      readme: DOM.detailsReadmeContent,
      compose: DOM.detailsComposePanel,
    };

    for (const t of tabs) {
      const btn = btnMap[t];
      const panel = panelMap[t];
      if (btn) btn.classList.toggle("active", t === tab);
      if (panel) panel.classList.toggle("hidden", t !== tab);
    }
    const scrollBody = document.getElementById("inspectorScrollBody");
    if (scrollBody) scrollBody.scrollTop = 0;
    window.dispatchEvent(
      new CustomEvent("cyberlab:inspector-tab", { detail: { tab } }),
    );
  }

  async function lazyLoadInspectorTab(tab) {
    const labName = DOM.inspectorDrawer && DOM.inspectorDrawer._currentLab;
    if (!labName) return;

    if (tab === "readme") {
      if (DOM.detailsReadmeContent && !DOM.detailsReadmeContent._loaded) {
        DOM.detailsReadmeContent.innerHTML = `<div class="py-8 text-center text-theme-muted font-mono text-xs">${ICONS.spinner} Loading README...</div>`;
        try {
          const res = await apiFetch(
            `/api/labs/${encodeURIComponent(labName)}/readme`,
          );
          renderMarkdownInto(
            DOM.detailsReadmeContent,
            res && res.success ? res.content : "",
            labName,
          );
        } catch (err) {
          DOM.detailsReadmeContent.innerHTML = `<div class="text-theme-danger font-mono text-xs">Failed to load README: ${escapeHtml(err.message)}</div>`;
        }
        DOM.detailsReadmeContent._loaded = true;
      }
    } else if (tab === "compose") {
      if (DOM.detailsComposeContent && !DOM.detailsComposeContent._loaded) {
        DOM.detailsComposeContent.textContent =
          "Loading docker-compose configuration...";
        try {
          const res = await apiFetch(
            `/api/labs/${encodeURIComponent(labName)}/compose`,
          );
          if (res.success && res.content) {
            DOM.detailsComposeContent.textContent = res.content;
          } else {
            DOM.detailsComposeContent.textContent = `# No docker-compose.yml found in this lab.\n${res.error || ""}`;
          }
        } catch (err) {
          DOM.detailsComposeContent.textContent = `Error loading compose: ${err.message}`;
        }
        DOM.detailsComposeContent._loaded = true;
      }
    }
  }

  // Wire inspector drawer events
  if (DOM.tabOverviewBtn) {
    DOM.tabOverviewBtn.addEventListener("click", () =>
      setInspectorTab("overview"),
    );
  }
  if (DOM.tabReadmeBtn) {
    DOM.tabReadmeBtn.addEventListener("click", async () => {
      setInspectorTab("readme");
      await lazyLoadInspectorTab("readme");
    });
  }
  if (DOM.tabComposeBtn) {
    DOM.tabComposeBtn.addEventListener("click", async () => {
      setInspectorTab("compose");
      await lazyLoadInspectorTab("compose");
    });
  }
  if (DOM.btnCloseDetails) {
    DOM.btnCloseDetails.addEventListener("click", closeInspectorDrawer);
  }
  if (DOM.inspectorBackdrop) {
    DOM.inspectorBackdrop.addEventListener("click", closeInspectorDrawer);
  }
  if (DOM.btnCopyCompose) {
    DOM.btnCopyCompose.addEventListener("click", () => {
      const text = DOM.detailsComposeContent
        ? DOM.detailsComposeContent.textContent
        : "";
      if (!text.trim() || text.startsWith("Loading")) {
        showToast("No compose content to copy.", "warning");
        return;
      }
      copyToClipboard(text, "docker-compose.yml copied!");
    });
  }
  if (DOM.inspectorDrawer) {
    DOM.inspectorDrawer.addEventListener("click", (e) => {
      const labName = DOM.inspectorDrawer._currentLab;
      if (!labName) return;

      const shellBtn = e.target.closest("[data-inspector-shell]");
      if (shellBtn) {
        const targetContainer = shellBtn.dataset.inspectorShell;
        closeInspectorDrawer();
        recordRecentLab(labName);
        openTerminalModal(labName, targetContainer || null);
        return;
      }

      const actBtn = e.target.closest("[data-inspector-action]");
      if (actBtn) {
        const action = actBtn.dataset.inspectorAction;
        if (action) {
          closeInspectorDrawer();
          handleLabAction(action, labName);
        }
      }
    });
  }

  function copyToClipboard(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(successMsg || "Copied!", "success"))
        .catch(() => showToast("Copy failed.", "error"));
    } else {
      showToast("Clipboard not available.", "error");
    }
  }

  // ============================================================================
  // Bulk Operations Modal
  // ============================================================================
  function openBulkModal() {
    DOM.bulkModal.classList.remove("hidden");
    populateBulkCategoryDropdown();
    renderBulkChecklist();
    DOM.bulkProgressStatus.textContent = "Ready.";
  }

  function populateBulkCategoryDropdown() {
    let options = `<option value="all">All Categories (${state.allLabs.length})</option>`;
    for (const cat of state.categories) {
      options += `<option value="${escapeHtml(cat.id)}">${escapeHtml(cat.title)} (${cat.count})</option>`;
    }
    DOM.bulkCategorySelect.innerHTML = options;
    DOM.bulkCategorySelect.value = state.bulkCategory;
  }

  function getBulkFilteredLabs() {
    if (state.bulkCategory === "all") {
      return state.allLabs;
    }
    return state.allLabs.filter((l) => l.category === state.bulkCategory);
  }

  function renderBulkChecklist() {
    const list = getBulkFilteredLabs();
    if (list.length === 0) {
      DOM.bulkChecklist.innerHTML = `<div class="p-8 text-center text-theme-muted font-mono text-xs">No labs found in this category.</div>`;
      updateBulkCount();
      return;
    }

    const items = list
      .map((lab) => {
        const isChecked = state.selectedBulkLabs.has(lab.name);
        const isRunning = Boolean(lab.status && lab.status.running);
        return `
          <label class="flex items-center justify-between p-2.5 rounded-lg surface-card surface-hover border border-theme cursor-pointer transition-colors select-none">
            <div class="flex items-center gap-3 min-w-0">
              <input type="checkbox" data-lab="${escapeHtml(lab.name)}" class="bulk-item-chk rounded surface-canvas border-theme text-[var(--accent)] focus:ring-0 w-4 h-4 cursor-pointer shrink-0" ${isChecked ? "checked" : ""}>
              <span class="font-mono text-xs font-semibold text-theme-primary truncate">${escapeHtml(lab.name)}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="text-[11px] text-theme-muted surface-canvas px-2 py-0.5 rounded border border-theme">${escapeHtml(lab.category_title || lab.category)}</span>
              ${
                isRunning
                  ? '<span class="text-[11px] running-badge font-semibold px-2 py-0.5 rounded-full">Running</span>'
                  : '<span class="text-[11px] surface-elevated text-theme-muted px-2 py-0.5 rounded-full border border-theme">Stopped</span>'
              }
            </div>
          </label>
        `;
      })
      .join("");

    DOM.bulkChecklist.innerHTML = items;
    updateBulkCount();
  }

  function updateBulkCount() {
    DOM.bulkSelectedCount.textContent = state.selectedBulkLabs.size;
  }

  if (DOM.bulkCategorySelect) {
    DOM.bulkCategorySelect.addEventListener("change", (e) => {
      state.bulkCategory = e.target.value;
      renderBulkChecklist();
    });
  }

  if (DOM.bulkChecklist) {
    DOM.bulkChecklist.addEventListener("change", (e) => {
      if (e.target.classList.contains("bulk-item-chk")) {
        const name = e.target.dataset.lab;
        if (e.target.checked) {
          state.selectedBulkLabs.add(name);
        } else {
          state.selectedBulkLabs.delete(name);
        }
        updateBulkCount();
      }
    });
  }

  if (DOM.btnBulkSelectAll) {
    DOM.btnBulkSelectAll.addEventListener("click", () => {
      const list = getBulkFilteredLabs();
      for (const lab of list) {
        state.selectedBulkLabs.add(lab.name);
      }
      renderBulkChecklist();
    });
  }

  if (DOM.btnBulkSelectNone) {
    DOM.btnBulkSelectNone.addEventListener("click", () => {
      const list = getBulkFilteredLabs();
      for (const lab of list) {
        state.selectedBulkLabs.delete(lab.name);
      }
      renderBulkChecklist();
    });
  }

  if (DOM.btnOpenBulk) {
    DOM.btnOpenBulk.addEventListener("click", openBulkModal);
  }
  if (DOM.btnCloseBulk) {
    DOM.btnCloseBulk.addEventListener("click", () =>
      DOM.bulkModal.classList.add("hidden"),
    );
  }

  if (DOM.btnExecuteBulk) {
    DOM.btnExecuteBulk.addEventListener("click", async () => {
      if (state.isBulkRunning) return;

      const count = state.selectedBulkLabs.size;
      if (count === 0) {
        showToast(
          "Please select at least one lab to perform bulk action.",
          "warning",
        );
        return;
      }

      const action = DOM.bulkActionSelect.value;
      const labList = Array.from(state.selectedBulkLabs);

      state.isBulkRunning = true;
      DOM.btnExecuteBulk.disabled = true;
      DOM.btnExecuteBulk.classList.add("opacity-60", "cursor-not-allowed");
      DOM.bulkProgressStatus.innerHTML = `<span class="text-theme-accent flex items-center space-x-1.5">${ICONS.spinner} <span>Executing Bulk ${action.toUpperCase()} on ${count} labs...</span></span>`;

      try {
        const res = await apiPost(`/api/bulk/${action}`, { labs: labList });
        const succeeded = (res.results || []).filter((r) => r.success).length;
        const failed = (res.results || []).length - succeeded;

        DOM.bulkProgressStatus.textContent = `Completed! Succeeded: ${succeeded}, Failed: ${failed}.`;
        showToast(
          `Bulk ${action.toUpperCase()} finished: ${succeeded} succeeded, ${failed} failed.`,
          succeeded > 0 ? "success" : "warning",
        );
        await fetchAllData(false);
        renderBulkChecklist();
      } catch (err) {
        DOM.bulkProgressStatus.textContent = `Bulk execution failed: ${err.message}`;
        showToast(`Bulk action failed: ${err.message}`, "error");
      } finally {
        state.isBulkRunning = false;
        DOM.btnExecuteBulk.disabled = false;
        DOM.btnExecuteBulk.classList.remove("opacity-60", "cursor-not-allowed");
      }
    });
  }

  // ============================================================================
  // System Telemetry Modal (docker system df & docker stats)
  // ============================================================================
  async function openTelemetryModal() {
    DOM.systemModal.classList.remove("hidden");
    if (
      state.systemStats &&
      ((state.systemStats.docker_df &&
        state.systemStats.docker_df.length > 0) ||
        (state.systemStats.container_stats &&
          state.systemStats.container_stats.length > 0))
    ) {
      renderTelemetryTables(state.systemStats);
    } else {
      DOM.dockerDfTable.innerHTML = `<div class="p-6 text-center text-theme-muted font-mono text-xs">${ICONS.spinner} Loading docker system df...</div>`;
      DOM.dockerStatsTable.innerHTML = `<div class="p-6 text-center text-theme-muted font-mono text-xs">${ICONS.spinner} Loading container stats...</div>`;
    }

    await loadTelemetryData();
  }

  function renderTelemetryTables(stats) {
    const df = stats.docker_df || [];
    if (df.length === 0) {
      DOM.dockerDfTable.innerHTML = `<div class="p-4 text-center text-theme-muted font-mono text-xs">No docker system df data returned.</div>`;
    } else {
      let dfHtml = `
        <table class="lab-table text-left font-mono text-xs tabular-nums">
          <thead>
            <tr>
              <th class="p-3">TYPE</th>
              <th class="p-3">TOTAL COUNT</th>
              <th class="p-3">ACTIVE</th>
              <th class="p-3">SIZE</th>
              <th class="p-3">RECLAIMABLE</th>
            </tr>
          </thead>
          <tbody>
      `;
      for (const item of df) {
        dfHtml += `
          <tr>
            <td class="p-3 font-semibold text-theme-primary">${escapeHtml(item.Type || "")}</td>
            <td class="p-3 text-theme-secondary">${escapeHtml(item.TotalCount || item.Count || "0")}</td>
            <td class="p-3 text-theme-running font-medium">${escapeHtml(item.Active || "0")}</td>
            <td class="p-3 text-theme-accent font-medium">${escapeHtml(item.Size || "")}</td>
            <td class="p-3 text-theme-warning">${escapeHtml(item.Reclaimable || "0B")}</td>
          </tr>
        `;
      }
      dfHtml += `</tbody></table>`;
      DOM.dockerDfTable.innerHTML = dfHtml;
    }

    const containerStats = stats.container_stats || [];
    if (containerStats.length === 0) {
      DOM.dockerStatsTable.innerHTML = `<div class="p-6 text-center text-theme-muted font-mono text-xs">No active Docker containers currently running.</div>`;
    } else {
      let statsHtml = `
        <table class="lab-table text-left font-mono text-xs tabular-nums">
          <thead>
            <tr>
              <th class="p-3">CONTAINER / NAME</th>
              <th class="p-3">CPU %</th>
              <th class="p-3">MEM USAGE / LIMIT</th>
              <th class="p-3">MEM %</th>
              <th class="p-3">NET I/O</th>
              <th class="p-3">BLOCK I/O</th>
              <th class="p-3">PIDS</th>
            </tr>
          </thead>
          <tbody>
      `;
      for (const c of containerStats) {
        statsHtml += `
          <tr>
            <td class="p-3">
              <div class="font-bold text-theme-primary">${escapeHtml(c.Name || c.Container || "")}</div>
              <div class="text-[10px] text-theme-muted font-mono">${escapeHtml(c.Container || "")}</div>
            </td>
            <td class="p-3 font-semibold text-theme-running">${escapeHtml(c.CPUPerc || "0%")}</td>
            <td class="p-3 text-theme-secondary">${escapeHtml(c.MemUsage || "0B / 0B")}</td>
            <td class="p-3 text-theme-accent">${escapeHtml(c.MemPerc || "0%")}</td>
            <td class="p-3 text-theme-muted">${escapeHtml(c.NetIO || "--")}</td>
            <td class="p-3 text-theme-muted">${escapeHtml(c.BlockIO || "--")}</td>
            <td class="p-3 text-theme-secondary">${escapeHtml(c.PIDs || "--")}</td>
          </tr>
        `;
      }
      statsHtml += `</tbody></table>`;
      DOM.dockerStatsTable.innerHTML = statsHtml;
    }
  }

  function updateDockerImagesSelectionUI() {
    const images = Array.isArray(state.systemImages) ? state.systemImages : [];
    const idleRefs = [];
    let selectedBytes = 0;

    for (const img of images) {
      const ref = img.image || img.id || "";
      if (isIdleLabImage(img) && ref) {
        idleRefs.push(ref);
        if (state.selectedDockerImages.has(ref)) {
          selectedBytes += Number(img.size_bytes) || 0;
        }
      }
    }

    const selCount = state.selectedDockerImages.size;
    if (DOM.btnRemoveSelectedImages) {
      DOM.btnRemoveSelectedImages.disabled = selCount === 0;
      const sizeStr =
        selCount > 0 && selectedBytes > 0
          ? ` · ${formatBytes(selectedBytes)}`
          : "";
      DOM.btnRemoveSelectedImages.textContent = `Remove Selected (${selCount}${sizeStr})`;
    }
    if (DOM.btnSelectAllIdleImages) {
      DOM.btnSelectAllIdleImages.disabled = idleRefs.length === 0;
    }
    if (DOM.btnClearSelectedImages) {
      DOM.btnClearSelectedImages.disabled = selCount === 0;
    }
    const masterChk = document.getElementById("chkSelectAllIdleImages");
    if (masterChk) {
      masterChk.disabled = idleRefs.length === 0;
      masterChk.checked =
        idleRefs.length > 0 &&
        idleRefs.every((r) => state.selectedDockerImages.has(r));
      masterChk.indeterminate = selCount > 0 && selCount < idleRefs.length;
    }
  }

  function renderDockerImagesTable(images) {
    if (!DOM.dockerImagesTable) return;
    if (!Array.isArray(images) || images.length === 0) {
      state.selectedDockerImages.clear();
      updateDockerImagesSelectionUI();
      DOM.dockerImagesTable.innerHTML = `<div class="p-4 text-center text-theme-muted font-mono text-xs">No local Docker images found.</div>`;
      return;
    }

    // Drop stale or now-active selections
    const validIdleRefs = new Set(
      images
        .filter((img) => !img.in_use && (img.image || img.id))
        .map((img) => img.image || img.id),
    );
    for (const ref of Array.from(state.selectedDockerImages)) {
      if (!validIdleRefs.has(ref)) state.selectedDockerImages.delete(ref);
    }

    let html = `
      <table class="lab-table text-left font-mono text-xs tabular-nums">
        <thead>
          <tr>
            <th class="p-3 w-10 text-center">
              <input id="chkSelectAllIdleImages" type="checkbox" aria-label="Select all idle CyberLab images" class="rounded cursor-pointer accent-[var(--accent)]" />
            </th>
            <th class="p-3">IMAGE</th>
            <th class="p-3">ID</th>
            <th class="p-3">SIZE</th>
            <th class="p-3">LABS</th>
            <th class="p-3">STATUS</th>
            <th class="p-3 text-right">ACTION</th>
          </tr>
        </thead>
        <tbody>
    `;

    for (const img of images) {
      const imageRef = img.image || img.id || "";
      const labsList = Array.isArray(img.labs) ? img.labs : [];
      const labsDisplay =
        labsList.length > 0
          ? labsList.slice(0, 2).join(", ") +
            (labsList.length > 2 ? ` +${labsList.length - 2}` : "")
          : "unreferenced";
      const statusBadge = img.in_use
        ? `<span class="running-badge px-2 py-0.5 rounded-full text-[10px] font-semibold">In Use</span>`
        : `<span class="surface-elevated border border-theme text-theme-muted px-2 py-0.5 rounded-full text-[10px] font-medium">Idle</span>`;
      const disableAttr = img.in_use ? "disabled" : "";
      const checkedAttr =
        !img.in_use && state.selectedDockerImages.has(imageRef)
          ? "checked"
          : "";
      const btnCls = img.in_use
        ? "px-2 py-1 rounded-md surface-elevated text-theme-muted text-[11px] opacity-50 cursor-not-allowed"
        : "px-2 py-1 rounded-md danger-badge hover:opacity-90 text-[11px] font-medium transition-opacity";

      html += `
        <tr>
          <td class="p-3 text-center">
            <input type="checkbox" data-select-image="${escapeHtml(imageRef)}" ${disableAttr} ${checkedAttr} aria-label="Select image ${escapeHtml(imageRef)}" class="rounded cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed accent-[var(--accent)]" />
          </td>
          <td class="p-3 font-semibold text-theme-primary max-w-[240px] truncate" title="${escapeHtml(img.image || "")}">${escapeHtml(img.image || "<none>")}</td>
          <td class="p-3 text-theme-muted">${escapeHtml(String(img.id || "").slice(0, 12))}</td>
          <td class="p-3 text-theme-accent">${escapeHtml(img.size || "--")}</td>
          <td class="p-3 text-theme-secondary max-w-[160px] truncate" title="${escapeHtml(labsList.join(", "))}">${escapeHtml(labsDisplay)}</td>
          <td class="p-3">${statusBadge}</td>
          <td class="p-3 text-right">
            <button type="button" data-remove-image="${escapeHtml(imageRef)}" ${disableAttr} class="${btnCls}" title="${img.in_use ? "Stop running containers before removing this image" : "Remove local image (docker rmi)"}">Remove</button>
          </td>
        </tr>
      `;
    }
    html += `</tbody></table>`;
    DOM.dockerImagesTable.innerHTML = html;
    updateDockerImagesSelectionUI();
  }

  // Bulk selection stays inside CyberLab: images no lab references (other projects) need an explicit tick.
  function isIdleLabImage(img) {
    return !img.in_use && Array.isArray(img.labs) && img.labs.length > 0;
  }

  function selectAllIdleDockerImages(selected) {
    state.selectedDockerImages.clear();
    if (selected && Array.isArray(state.systemImages)) {
      for (const img of state.systemImages) {
        const ref = img.image || img.id || "";
        if (isIdleLabImage(img) && ref) state.selectedDockerImages.add(ref);
      }
    }
    if (DOM.dockerImagesTable) {
      DOM.dockerImagesTable
        .querySelectorAll("input[data-select-image]")
        .forEach((chk) => {
          chk.checked = state.selectedDockerImages.has(chk.dataset.selectImage);
        });
    }
    updateDockerImagesSelectionUI();
  }

  if (DOM.btnSelectAllIdleImages) {
    DOM.btnSelectAllIdleImages.addEventListener("click", () =>
      selectAllIdleDockerImages(true),
    );
  }
  if (DOM.btnClearSelectedImages) {
    DOM.btnClearSelectedImages.addEventListener("click", () =>
      selectAllIdleDockerImages(false),
    );
  }
  if (DOM.btnRemoveSelectedImages) {
    DOM.btnRemoveSelectedImages.addEventListener("click", () => {
      const selected = Array.from(state.selectedDockerImages);
      if (selected.length === 0) return;
      showConfirm(
        `REMOVE ${selected.length} DOCKER IMAGE${selected.length === 1 ? "" : "S"}`,
        `Delete ${selected.length} selected local Docker image(s) from disk? You can re-pull them later with Pull.`,
        async () => {
          DOM.btnRemoveSelectedImages.disabled = true;
          DOM.btnRemoveSelectedImages.textContent = "Removing...";
          try {
            const res = await apiPost("/api/system/images/remove-bulk", {
              images: selected,
            });
            const removed = Array.isArray(res.removed) ? res.removed : [];
            const failed = Array.isArray(res.failed) ? res.failed : [];
            for (const r of removed) state.selectedDockerImages.delete(r);
            if (failed.length > 0) {
              showToast(
                `Removed ${removed.length} image(s); ${failed.length} failed (${failed[0].error || "in use"}).`,
                removed.length > 0 ? "warning" : "error",
                5000,
              );
            } else {
              showToast(
                `Removed ${removed.length} local Docker image(s).`,
                "success",
                3500,
              );
            }
            await Promise.all([loadTelemetryData(), fetchAllData(false)]);
          } catch (err) {
            showToast(`Bulk image remove failed: ${err.message}`, "error");
          } finally {
            updateDockerImagesSelectionUI();
          }
        },
        `Remove ${selected.length} Image${selected.length === 1 ? "" : "s"}`,
      );
    });
  }

  if (DOM.dockerImagesTable) {
    DOM.dockerImagesTable.addEventListener("change", (e) => {
      const target = e.target;
      if (!target || target.tagName !== "INPUT") return;
      if (target.id === "chkSelectAllIdleImages") {
        selectAllIdleDockerImages(Boolean(target.checked));
        return;
      }
      if (target.dataset && target.dataset.selectImage) {
        const ref = target.dataset.selectImage;
        if (target.checked) state.selectedDockerImages.add(ref);
        else state.selectedDockerImages.delete(ref);
        updateDockerImagesSelectionUI();
      }
    });

    DOM.dockerImagesTable.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-image]");
      if (!btn || btn.disabled) return;
      const imageRef = btn.dataset.removeImage;
      if (!imageRef) return;
      showConfirm(
        "REMOVE DOCKER IMAGE",
        `Delete local Docker image '${imageRef}' from disk? You can re-pull it later with Pull.`,
        async () => {
          try {
            await apiPost("/api/system/images/remove", { image: imageRef });
            state.selectedDockerImages.delete(imageRef);
            showToast(`Removed image '${imageRef}'.`, "success", 3000);
            await Promise.all([loadTelemetryData(), fetchAllData(false)]);
          } catch (err) {
            showToast(`Remove image failed: ${err.message}`, "error");
          }
        },
        "Remove Image",
      );
    });
  }

  async function loadTelemetryData() {
    try {
      const [stats, imagesRes] = await Promise.all([
        apiFetch("/api/system/stats"),
        apiFetch("/api/system/images").catch(() => ({ images: [] })),
      ]);
      state.systemStats = stats;
      state.systemImages = (imagesRes && imagesRes.images) || [];
      updateTelemetryHUD();
      renderTelemetryTables(stats);
      renderDockerImagesTable(state.systemImages);
    } catch (err) {
      DOM.dockerDfTable.innerHTML = `<div class="p-4 text-theme-danger font-mono text-xs">Failed to load df: ${escapeHtml(err.message)}</div>`;
      DOM.dockerStatsTable.innerHTML = `<div class="p-4 text-theme-danger font-mono text-xs">Failed to load stats: ${escapeHtml(err.message)}</div>`;
      if (DOM.dockerImagesTable) {
        DOM.dockerImagesTable.innerHTML = `<div class="p-4 text-theme-danger font-mono text-xs">Failed to load images: ${escapeHtml(err.message)}</div>`;
      }
    }
  }

  if (DOM.btnOpenTelemetry) {
    DOM.btnOpenTelemetry.addEventListener("click", openTelemetryModal);
  }
  if (DOM.btnCloseSystem) {
    DOM.btnCloseSystem.addEventListener("click", () =>
      DOM.systemModal.classList.add("hidden"),
    );
  }

  if (DOM.btnPruneSystem) {
    DOM.btnPruneSystem.addEventListener("click", () => {
      showConfirm(
        "PRUNE DOCKER NETWORKS & BUILD CACHE",
        "Are you sure you want to prune unused Docker networks and build cache? This will safely reclaim host disk space without deleting running containers.",
        async () => {
          DOM.btnPruneSystem.disabled = true;
          DOM.btnPruneSystem.textContent = "Pruning...";
          try {
            const res = await apiPost("/api/system/prune");
            showToast(
              res.summary || res.output || "Cleaned unused caches.",
              "success",
              5000,
            );
            await loadTelemetryData();
          } catch (err) {
            showToast(`Prune failed: ${err.message}`, "error");
          } finally {
            DOM.btnPruneSystem.disabled = false;
            DOM.btnPruneSystem.textContent = "Run Prune";
          }
        },
      );
    });
  }

  if (DOM.btnClearResetLog) {
    DOM.btnClearResetLog.addEventListener("click", () => {
      if (DOM.dockerResetOutput) DOM.dockerResetOutput.classList.add("hidden");
    });
  }

  if (DOM.btnResetDocker) {
    DOM.btnResetDocker.addEventListener("click", () => {
      showConfirm(
        "FULL DOCKER RESET (WIPE EVERYTHING)",
        "WARNING: This will DELETE EVERYTHING in Docker:\n" +
          "  • Active lab Compose projects (down -v --remove-orphans)\n" +
          "  • All containers (running and stopped)\n" +
          "  • All images\n" +
          "  • All volumes\n" +
          "  • All custom networks\n" +
          "  • Build cache\n\n" +
          "This cannot be undone.",
        async () => {
          DOM.btnResetDocker.disabled = true;
          DOM.btnResetDocker.textContent = "Resetting...";
          if (
            DOM.dockerResetOutput &&
            DOM.dockerResetSummary &&
            DOM.dockerResetLog
          ) {
            DOM.dockerResetOutput.classList.remove("hidden");
            DOM.dockerResetSummary.textContent = "Running full Docker reset...";
            DOM.dockerResetLog.textContent =
              "[docker-reset] Tearing down Compose projects and wiping Docker resources...";
          }
          try {
            const res = await apiPost("/api/system/reset", { confirm: "YES" });
            const logLines = Array.isArray(res.logs) ? [...res.logs] : [];
            logLines.push(
              "",
              "=== Docker reset complete ===",
              `  Containers removed : ${res.containers_removed ?? 0}`,
              `  Images removed     : ${res.images_removed ?? 0}`,
              `  Volumes removed    : ${res.volumes_removed ?? 0}`,
              `  Networks removed   : ${res.networks_removed ?? 0}`,
              `  Build cache        : ${res.build_cache_pruned ? `pruned (${res.reclaimed_space || "0B"})` : "issues reported"}`,
            );
            if (res.controller_preserved) {
              logLines.push(
                "  Web controller     : preserved (running inside container)",
              );
            }
            if (DOM.dockerResetSummary) {
              DOM.dockerResetSummary.textContent =
                res.summary || "Docker reset complete.";
            }
            if (DOM.dockerResetLog) {
              DOM.dockerResetLog.textContent = logLines.join("\n");
            }
            showToast(
              res.summary || "Docker reset complete.",
              Array.isArray(res.warnings) && res.warnings.length > 0
                ? "warning"
                : "success",
              6000,
            );
            await Promise.all([loadTelemetryData(), fetchAllData(false)]);
          } catch (err) {
            if (DOM.dockerResetSummary) {
              DOM.dockerResetSummary.textContent = "Docker reset failed";
            }
            if (DOM.dockerResetLog) {
              DOM.dockerResetLog.textContent = `[docker-reset] ERROR: ${err.message}`;
            }
            showToast(
              `Full Docker reset failed: ${err.message}`,
              "error",
              6000,
            );
          } finally {
            DOM.btnResetDocker.disabled = false;
            DOM.btnResetDocker.textContent = "Reset All Docker";
          }
        },
        "Wipe All Docker",
        {
          requireText: "YES",
          inputLabel: "Type YES to confirm full Docker reset:",
        },
      );
    });
  }

  // ============================================================================
  // Emergency Stop All
  // ============================================================================
  if (DOM.btnStopAll) {
    DOM.btnStopAll.addEventListener("click", () => {
      showConfirm(
        "EMERGENCY STOP ALL LABS",
        'Stop every running CyberLab lab? This runs "docker compose down" in each running lab folder. Other Docker projects are not touched.',
        async () => {
          showToast(
            "Shutting down all active CyberLab containers...",
            "info",
            4000,
          );
          try {
            const res = await apiPost("/api/system/stop-all");
            showToast(
              `Emergency shutdown completed. Stopped ${res.stopped_count || 0} active lab(s).`,
              "success",
            );
            await fetchAllData(false);
          } catch (err) {
            showToast(`Emergency Stop All failed: ${err.message}`, "error");
          }
        },
      );
    });
  }

  // ============================================================================
  // Modal Backdrop Click & Global Keyboard Shortcuts
  // ============================================================================
  const ALL_MODALS = [
    { el: DOM.cmdPaletteModal, close: closeCommandPalette },
    { el: DOM.terminalModal, close: closeTerminalModal },
    { el: DOM.logsModal, close: closeLogsModal },
    {
      el: DOM.inspectorDrawer,
      close: closeInspectorDrawer,
    },
    {
      el: DOM.bulkModal,
      close: () => DOM.bulkModal && DOM.bulkModal.classList.add("hidden"),
    },
    {
      el: DOM.systemModal,
      close: () => DOM.systemModal && DOM.systemModal.classList.add("hidden"),
    },
    { el: DOM.confirmModal, close: hideConfirm },
  ];

  for (const item of ALL_MODALS) {
    if (item.el) {
      item.el.addEventListener("click", (e) => {
        if (e.target === item.el) {
          item.close();
        }
      });
    }
  }

  function isAnyModalOpen() {
    return ALL_MODALS.some(
      (item) => item.el && !item.el.classList.contains("hidden"),
    );
  }

  document.addEventListener("keydown", (e) => {
    // Ctrl+K / Cmd+K opens Command Palette
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (
        DOM.cmdPaletteModal &&
        !DOM.cmdPaletteModal.classList.contains("hidden")
      ) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
      return;
    }

    // '/' opens Command Palette when not typing in an input/select/textarea
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement
        ? document.activeElement.tagName.toUpperCase()
        : "";
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (document.activeElement && document.activeElement.isContentEditable);
      if (!isEditable && !isAnyModalOpen()) {
        e.preventDefault();
        openCommandPalette();
        return;
      }
    }

    // Escape closes topmost open modal
    if (e.key === "Escape") {
      for (const item of ALL_MODALS) {
        if (item.el && !item.el.classList.contains("hidden")) {
          item.close();
          break;
        }
      }
      return;
    }

    // Focused Lab Card / Row single-key shortcuts (s, t, l, i, x)
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !isAnyModalOpen()) {
      const activeEl = document.activeElement;
      const tag = activeEl ? activeEl.tagName.toUpperCase() : "";
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (activeEl && activeEl.isContentEditable);
      if (!isEditable && activeEl) {
        const cardEl = activeEl.closest("[data-lab-card], [data-lab-row]");
        if (cardEl) {
          const labName = cardEl.dataset.labCard || cardEl.dataset.labRow;
          const lab = state.allLabs.find((l) => l.name === labName);
          if (labName && lab) {
            const k = e.key.toLowerCase();
            const isRunning = Boolean(lab.status && lab.status.running);
            if (k === "s") {
              e.preventDefault();
              handleLabAction(isRunning ? "stop" : "start", labName);
            } else if (k === "t" && isRunning) {
              e.preventDefault();
              handleLabAction("terminal", labName);
            } else if (k === "l" && isRunning) {
              e.preventDefault();
              handleLabAction("logs", labName);
            } else if (k === "i") {
              e.preventDefault();
              handleLabAction("details", labName);
            } else if (k === "x") {
              e.preventDefault();
              handleLabAction("toggle-solved", labName);
            }
          }
        }
      }
    }
  });

  // ============================================================================
  // Auto-Polling Interval (Every 5 Seconds)
  // ============================================================================
  function startAutoPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (!document.hidden) {
        fetchAllData(true);
      }
    }, 5000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.hasLoadedOnce) {
      fetchAllData(true);
    }
  });

  // ============================================================================
  // Public Addon Bridge (for modular addon_*.js scripts)
  // ============================================================================
  window.CyberLabBridge = {
    state,
    DOM,
    ICONS,
    apiFetch,
    apiPost,
    escapeHtml,
    showToast,
    showConfirm,
    renderMarkdownInto,
    fetchAllData,
    handleLabAction,
    openTerminalModal,
    closeTerminalModal,
    getTerminalWs: () => state.termWs,
    getTerminal: () => state.termInstance,
    sendTerminalInput: (text) => {
      if (state.termWs && state.termWs.readyState === WebSocket.OPEN) {
        state.termWs.send(text);
        return true;
      }
      return false;
    },
    setInspectorTab,
    selectFolder,
    selectQuickView,
    renderCatalog,
    renderResultsOnly,
    resetAllFilters,
    markLabSolved: (labName) => {
      if (!labName) return;
      if (!state.solvedLabs.has(labName)) {
        state.solvedLabs.add(labName);
        writeStorageJson(STORAGE_KEYS.SOLVED, Array.from(state.solvedLabs));
        updateSidebarCounts();
        renderHomeOverview();
        renderResultsOnly();
      }
    },
    refreshIcons: refreshLucideIcons,
  };

  // ============================================================================
  // Application Entry Point
  // ============================================================================
  async function init() {
    initTheme();
    loadStateFromUrl();
    updateSidebarNavUI();
    updateSidebarCounts();
    updateToolbarControlsUI();
    renderBreadcrumbs();
    refreshLucideIcons();
    await fetchAllData(false);
    startAutoPolling();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
