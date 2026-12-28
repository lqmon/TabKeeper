// Hand-written mirror of schema/protocol.schema.json. Tests validate fixtures typed with these
// interfaces against the schema, so a field added here but not in the schema (or vice versa) fails.

export type Browser = "chrome" | "edge" | "brave" | "firefox" | "arc" | "opera" | "safari" | "unknown";
export type Trigger = "heartbeat" | "change" | "startup" | "manual";
export type GroupColor = "grey" | "blue" | "red" | "yellow" | "green" | "pink" | "purple" | "cyan" | "orange";
export type TabStatus = "loading" | "complete" | "unloaded";

/** What is sending. Absent means a browser. */
export interface Source {
  kind: "browser" | "editor" | "apps";
  /** Short id, e.g. "vscode", "cursor", "windsurf", "vscodium". */
  app: string;
  /** Display name, e.g. "Visual Studio Code · TabKeeper". */
  name: string;
  /** Editors only: what the window has open as its project. */
  project?: Project;
}

export interface Project {
  /** The workspace file, or the folders. Empty for a window without a project. */
  uris: string[];
  /** Split layout and focused column; only the editor extension reads it. */
  view?: string | null;
}

/** Cursor and first visible line in an editor's file, zero-based. */
export interface Position {
  line: number;
  character: number;
  top: number;
}

/** Where a browser window is on the screen, in the browser's own units. */
export interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface WindowInfo {
  id: number;
  order: number;
  focused: boolean;
  incognito: boolean;
  /** Browsers only. */
  bounds?: Bounds | null;
}

export interface TabInfo {
  windowId: number;
  index: number;
  url: string;
  title: string;
  active: boolean;
  pinned: boolean;
  groupId?: number | null;
  groupTitle?: string | null;
  groupColor?: GroupColor | null;
  discarded: boolean;
  status: TabStatus;
  broken: boolean;
  /** Only TabKeeper sets this (documents it samples itself); extensions leave it out. */
  appId?: string | null;
  /** Editors only. */
  position?: Position | null;
}

export interface Favicon {
  domain: string;
  dataUrl: string;
}

export interface ClosedTab {
  url: string;
  title: string;
  closedAt: number;
}

export interface HelloResponse {
  app: "tabkeeper";
  protocol: 1;
  version: string;
  /** HMAC-SHA256(serverKey, "tabkeeper-hello:" + nonce), present when /v1/hello?nonce= was used. */
  proof?: string;
}

export const HELLO_PROOF_PREFIX = "tabkeeper-hello:";

export interface PairRequest {
  code: string;
  clientId: string;
  browser: Browser;
  extensionVersion: string;
  source?: Source;
}

export interface PairResponse {
  token: string;
  /** Kept by the extension to verify the app's /v1/hello proof before sending anything. */
  serverKey: string;
}

export interface SnapshotPush {
  protocol: 1;
  clientId: string;
  browser: Browser;
  browserSessionId: string;
  trigger: Trigger;
  capturedAt: number;
  buffered: boolean;
  closing: boolean;
  windows: WindowInfo[];
  tabs: TabInfo[];
  source?: Source;
  favicons?: Favicon[];
  /** Omitted when unchanged since the last accepted snapshot. */
  recentlyClosed?: ClosedTab[];
}

export interface SnapshotAck {
  snapshotId: number | null;
  deduped: boolean;
  paused: boolean;
}

export interface StatusResponse {
  paused: boolean;
  clientId: string;
  includeInternalPages: boolean;
  includePrivateWindows: boolean;
  heartbeatSeconds: number;
}

export interface PauseRequest {
  paused: boolean;
}

export interface ReopenTab {
  url: string;
  pinned: boolean;
  /** Tabs with the same key were in the same window. */
  windowKey: number;
  groupTitle?: string | null;
  groupColor?: GroupColor | null;
  /** The open window the tab belongs in, when the rest of its old window is still there. */
  windowId?: number | null;
  /** Where its old window was, for a new one. */
  bounds?: Bounds | null;
  /** Editors: the column the file was in. */
  column?: number | null;
  /** Its place in the window (editors: in the column), and whether it was the one showing. */
  index?: number | null;
  active?: boolean;
  position?: Position | null;
}

export interface OpenResult {
  url: string;
  ok: boolean;
  error?: string;
}

/** App to extension over the /v1/ws WebSocket. */
export type WsServerMessage =
  | { type: "ready" }
  | { type: "ping" }
  | { type: "snapshotNow" }
  | { type: "reopen"; commandId: number; tabs: ReopenTab[]; newWindow: boolean; view?: string | null };

/** Extension to app over /v1/ws. The first message must be `auth`. */
export type WsClientMessage =
  /** `clientId`: a sub-client of the token's install (one per VS Code window); see docs/protocol.md. */
  | { type: "auth"; token: string; clientId?: string }
  | { type: "pong" }
  | { type: "result"; commandId: number; results: OpenResult[] };

export type ErrorCode =
  | "unauthorized"
  | "forbidden_origin"
  | "forbidden_host"
  | "bad_request"
  | "too_large"
  | "rate_limited"
  | "bad_pairing_code"
  | "internal";

export interface ErrorResponse {
  error: ErrorCode;
  detail?: string;
}
