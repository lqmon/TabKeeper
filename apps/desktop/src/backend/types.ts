// Shapes returned by the Tauri commands in src-tauri/src/commands.rs (serde camelCase).

export interface PairingCode {
  code: string;
  expiresInSecs: number;
}

export interface Client {
  id: string;
  browser: string;
  extensionVersion: string;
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
}

export const FLAG_DISCARDED = 1;
export const FLAG_BROKEN = 2;
export const FLAG_LOADING = 4;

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
}

export interface SnapshotWithTabs {
  snapshot: SnapshotRow;
  tabs: TabRow[];
}

export type ServerEvent =
  | { type: "snapshotStored"; snapshotId: number; clientId: string; deduped: boolean; newSession: boolean; tabCount: number }
  | { type: "paired"; clientId: string; browser: string }
  | { type: "pausedChanged"; paused: boolean }
  | { type: "settingsChanged" };

export interface Backend {
  getStatus(): Promise<Status>;
  latestSnapshot(): Promise<SnapshotWithTabs | null>;
  rotatePairingCode(): Promise<PairingCode>;
  setPaused(paused: boolean): Promise<boolean>;
  getFavicon(id: number): Promise<string | null>;
  onServerEvent(cb: (e: ServerEvent) => void): Promise<() => void>;
}
