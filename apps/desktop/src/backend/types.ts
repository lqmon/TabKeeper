// Shapes returned by the Tauri commands in src-tauri/src/commands.rs (serde camelCase).

export interface PairingCode {
  code: string;
  expiresInSecs: number;
}

export interface Client {
  id: string;
  browser: string;
  extensionVersion: string;
  /** "browser" or "editor"; `name` is what the extension called itself when pairing. */
  kind: "browser" | "editor";
  name: string | null;
  pairedAt: number;
  lastSeenAt: number | null;
}

export interface Status {
  port: number;
  pairing: PairingCode;
  clients: Client[];
  paused: boolean;
  dataDir: string;
  dbSizeBytes: number;
}

export interface SnapshotRow {
  id: number;
  createdAt: number;
  lastSeenAt: number;
  source: "extension" | "manual" | "buffered";
  browser: string;
  clientId: string;
  browserSessionId: string;
  trigger: string;
  tabCount: number;
  windowCount: number;
  contentHash: string;
  isPinned: boolean;
  isPreClose: boolean;
  isClosing: boolean;
  note: string | null;
  /** "browser", "editor" (VS Code and forks) or "apps" (documents on this computer). */
  sourceKind: "browser" | "editor" | "apps";
  sourceName: string | null;
  sourceApp: string | null;
}

export const FLAG_DISCARDED = 1;
export const FLAG_BROKEN = 2;

export interface TabRow {
  id: number;
  snapshotId: number;
  browserWindowId: number;
  windowOrder: number;
  tabIndex: number;
  url: string;
  normalizedUrl: string;
  title: string;
  isActive: boolean;
  isPinnedTab: boolean;
  groupId: number | null;
  groupTitle: string | null;
  groupColor: string | null;
  flags: number;
  faviconId: number | null;
  /** "This computer" documents: the app that had it open (key into the snapshot's apps). */
  appId: string | null;
}

export interface SnapshotWithTabs {
  snapshot: SnapshotRow;
  tabs: TabRow[];
}

export type ServerEvent =
  | { type: "snapshotStored"; snapshotId: number; clientId: string; deduped: boolean; newSession: boolean; tabCount: number }
  | { type: "paired"; clientId: string; browser: string }
  | { type: "pausedChanged"; paused: boolean }
  | { type: "settingsChanged" }
  | {
      type: "recoveryAvailable";
      recoveryId: number;
      clientId: string;
      browser: string;
      sourceKind: "browser" | "editor" | "apps";
      sourceName: string | null;
      tabsBefore: number;
      tabsNow: number;
      missing: number;
      suspect: number;
    }
  | { type: "restoreFinished"; recoveryId: number | null; opened: number; failed: number; via: string }
  | { type: "extensionLink"; clientId: string; connected: boolean };

export interface RecoveryRow {
  id: number;
  createdAt: number;
  clientId: string;
  browser: string;
  sessionId: string;
  status: "open" | "dismissed" | "resolved";
}

export interface RecoveryView {
  recovery: RecoveryRow;
  baseline: SnapshotRow;
  current: SnapshotRow;
  missing: TabRow[];
  suspect: TabRow[];
  extra: TabRow[];
  dismissed: TabRow[];
  matched: [number, number][];
}

export interface RestoreRequest {
  what: "missing" | "tabs" | "snapshot";
  recoveryId?: number;
  snapshotId?: number;
  tabIds?: number[];
  openAnyway?: boolean;
  newWindow?: boolean;
}

export interface RestoreOutcome {
  via: "extension" | "system" | "simulated" | "none";
  opened: number[];
  failed: { tabId: number; url: string; error: string }[];
  skipped: number[];
}

export interface TimelineEntry {
  id: number;
  createdAt: number;
  lastSeenAt: number;
  browser: string;
  clientId: string;
  sourceKind: "browser" | "editor" | "apps";
  sourceName: string | null;
  sourceApp: string | null;
  tabCount: number;
  windowCount: number;
  isPinned: boolean;
  isPreClose: boolean;
  note: string | null;
  added: number;
  removed: number;
  topDomains: string[];
}

export interface SearchHit {
  tabId: number;
  snapshotId: number;
  createdAt: number;
  browser: string;
  title: string;
  url: string;
  faviconId: number | null;
  titleMatches: [number, number][];
  urlMatches: [number, number][];
  seenIn: number;
}

export interface CompareView {
  old: SnapshotRow;
  new: SnapshotRow;
  oldTabs: TabRow[];
  newTabs: TabRow[];
  missing: number[];
  extra: number[];
  suspect: number[];
  matched: [number, number][];
}

export interface FaviconData {
  id: number;
  domain: string;
  dataUrl: string;
  dominantColor: string | null;
}

export interface Settings {
  paused: boolean;
  retentionDays: number;
  /** Per-source "remember for", in days: browser client id, editor install id, or "local-apps". */
  retentionBySource: Record<string, number>;
  maxSnapshots: number;
  heartbeatSeconds: number;
  notifications: boolean;
  trackApps: boolean;
  /** Record documents open in other apps ("This computer"). macOS asks for Accessibility. */
  trackDocuments: boolean;
  /** macOS: browsers read without the extension ("safari", "chrome", "edge", "brave", "arc", "vivaldi"). */
  nativeBrowsers: string[];
  launchAtLogin: boolean;
  excludedPatterns: string[];
  stripQueryStrings: boolean;
  includeInternalPages: boolean;
  includePrivateWindows: boolean;
  shortcutPalette: string;
  shortcutSnapshot: string;
  /** The small always-on-top control at the top of the screen. */
  island: boolean;
}

export interface RunningApp {
  exePath: string;
  displayName: string;
  appId: string | null;
  foreground: boolean;
}

export interface AppEntry extends RunningApp {
  id: number;
  snapshotId: number;
}

export interface ImportReport {
  snapshotsAdded: number;
  snapshotsSkipped: number;
  tabsAdded: number;
  tabsExcluded: number;
  /** Over the retention limits, so the next cleanup deletes them. */
  snapshotsExpiring: number;
}

/** Same identity rule as RunningApp::key in Rust. */
export const appKey = (a: RunningApp) => a.appId ?? a.exePath.toLowerCase();

export interface PruneReport {
  snapshots: number;
  tabs: number;
  oldestKept: number | null;
  totalSnapshots: number;
}

export interface ClosedRow {
  clientId: string;
  browser: string;
  url: string;
  title: string;
  closedAt: number;
}

/** granted / needsPermission (macOS, not yet allowed) / limited (Windows, Linux: files passed at app launch only). */
export type NativeState = "off" | "notRunning" | "denied" | "failed" | "ok" | "extension" | "waiting";

export interface NativeReport {
  /** macOS and Windows can read browsers without the extension. */
  supported: boolean;
  /** macOS asks the browser over Apple Events; Windows reads the browser's session files. */
  method: "appleEvents" | "sessionFiles";
  browsers: { id: string; name: string; enabled: boolean; state: NativeState; tabs: number | null; checkedAt: number | null }[];
}

export type DocumentsAccess = "granted" | "needsPermission" | "limited" | "recentFiles";

/** What the main window opens on when asked from the tray popover or the island. */
export type OpenTarget = { type: "snapshot"; id: number } | { type: "recovery"; id: number } | { type: "search" };

/** What the island would be on this computer. "wayland": it can't work, so the option is greyed out. */
export type IslandFit = "notch" | "menuBar" | "topEdge" | "wayland";

/** The top edge of the screen the island hangs from, in CSS pixels. No notch: width and height 0. */
export interface IslandPlace {
  notchWidth: number;
  notchHeight: number;
  barHeight: number;
}

export interface Backend {
  getStatus(): Promise<Status>;
  rotatePairingCode(): Promise<PairingCode>;
  setPaused(paused: boolean): Promise<boolean>;
  onServerEvent(cb: (e: ServerEvent) => void): Promise<() => void>;
  listRecoveries(): Promise<RecoveryRow[]>;
  getRecovery(id: number): Promise<RecoveryView | null>;
  dismissRecovery(id: number): Promise<void>;
  dismissMissing(recoveryId: number, tabId: number): Promise<RecoveryView | null>;
  restore(request: RestoreRequest): Promise<RestoreOutcome>;
  /** Debug builds and web mode only. */
  simulateBadRestore(): Promise<RecoveryView>;
  timeline(): Promise<TimelineEntry[]>;
  getSnapshot(id: number): Promise<SnapshotWithTabs | null>;
  search(query: string, limit?: number): Promise<SearchHit[]>;
  setSnapshotPinned(id: number, pinned: boolean): Promise<void>;
  setSnapshotNote(id: number, note: string | null): Promise<void>;
  deleteSnapshot(id: number): Promise<boolean>;
  compareSnapshots(oldId: number, newId: number): Promise<CompareView | null>;
  getFavicons(ids: number[]): Promise<FaviconData[]>;
  setFaviconColor(id: number, color: string): Promise<void>;
  getSettings(): Promise<Settings>;
  updateSettings(settings: Settings): Promise<Settings>;
  prunePreview(retentionDays: number, maxSnapshots: number, retentionBySource?: Record<string, number>): Promise<PruneReport>;
  recentlyClosed(): Promise<ClosedRow[]>;
  reopenClosed(clientId: string, url: string): Promise<void>;
  snapshotApps(id: number): Promise<AppEntry[]>;
  runningApps(): Promise<RunningApp[]>;
  launchApp(entryId: number): Promise<void>;
  /** Whether documents open in other apps can be seen (macOS: Accessibility permission). */
  documentsAccess(): Promise<DocumentsAccess>;
  /** macOS: shows the system prompt. Returns the state right after. */
  requestDocumentsAccess(): Promise<DocumentsAccess>;
  /** Browsers read without the extension and the result of their last read. */
  nativeBrowsers(): Promise<NativeReport>;
  /** Asks every connected browser for a snapshot; returns how many were asked. */
  snapshotNow(): Promise<number>;
  showMainWindow(open?: OpenTarget): Promise<void>;
  /** Checked on this computer each time: a Mac may have been docked with its lid closed. */
  islandFit(): Promise<IslandFit>;
  /** Sizes the island window and reports what it hangs from. */
  islandResize(width: number, height: number): Promise<IslandPlace>;
  hideTrayPopover(): Promise<void>;
  quitApp(): Promise<void>;
  /** null when the save dialog was cancelled. */
  exportHistory(): Promise<number | null>;
  importHistory(): Promise<ImportReport | null>;
  deleteAllData(confirm: "delete"): Promise<void>;
  /** The global "open palette" shortcut fired. */
  onOpenPalette(cb: () => void): Promise<() => void>;
  /** The tray popover or the island asked this window to show something. */
  onOpenTarget(cb: (t: OpenTarget) => void): Promise<() => void>;
}
