// Protocol fixtures shared by the TS and Rust test suites.
// `valid` entries are typed with `satisfies`, so tsc checks them against src/protocol.ts.
// `invalid` entries must be rejected by the schema (and by Rust serde or validation).
// Run `pnpm --filter @tabkeeper/shared fixtures:write` after editing; a test checks the JSON is in sync.
import type {
  ErrorResponse,
  HelloResponse,
  PairRequest,
  PairResponse,
  SnapshotAck,
  SnapshotPush,
  PauseRequest,
  StatusResponse,
  WsClientMessage,
  WsServerMessage,
} from "../src/protocol.ts";

const PNG_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const seven: SnapshotPush = {
  protocol: 1,
  clientId: "client-abc12345",
  browser: "chrome",
  browserSessionId: "sess-aaaa1111",
  trigger: "change",
  capturedAt: 1763800000000,
  buffered: false,
  closing: false,
  windows: [
    { id: 1, order: 0, focused: true, incognito: false },
    { id: 2, order: 1, focused: false, incognito: false, bounds: { left: -1440, top: 25, width: 720, height: 875 } },
  ],
  tabs: [
    { windowId: 1, index: 0, url: "https://mail.example.com/inbox", title: "Inbox", active: false, pinned: true, groupId: null, groupTitle: null, groupColor: null, discarded: false, status: "complete", broken: false },
    { windowId: 1, index: 1, url: "https://github.com/tauri-apps/tauri?utm_source=x", title: "tauri-apps/tauri", active: true, pinned: false, groupId: 7, groupTitle: "Work", groupColor: "blue", discarded: false, status: "complete", broken: false },
    { windowId: 1, index: 2, url: "https://docs.rs/rusqlite/latest/rusqlite/", title: "rusqlite - Rust", active: false, pinned: false, groupId: 7, groupTitle: "Work", groupColor: "blue", discarded: true, status: "unloaded", broken: false },
    { windowId: 1, index: 3, url: "https://news.ycombinator.com/", title: "Hacker News", active: false, pinned: false, discarded: false, status: "complete", broken: false },
    { windowId: 2, index: 0, url: "https://en.wikipedia.org/wiki/Time_machine#History", title: "Time machine - Wikipedia", active: true, pinned: false, discarded: false, status: "complete", broken: false },
    { windowId: 2, index: 1, url: "https://example.org/a", title: "Example A", active: false, pinned: false, discarded: false, status: "loading", broken: false },
    { windowId: 2, index: 2, url: "https://example.org/a", title: "Example A (again)", active: false, pinned: false, discarded: false, status: "complete", broken: false },
  ],
  favicons: [{ domain: "github.com", dataUrl: PNG_1PX }],
  recentlyClosed: [{ url: "https://example.net/closed", title: "Closed one", closedAt: 1763799990000 }],
};

// Favicons omitted: Rust drops an empty favicon list when re-serializing, so [] would not round-trip.
function sevenNoFaviconsRef(): SnapshotPush {
  const { favicons: _omit, ...rest } = seven;
  return rest;
}

export const valid = {
  "HelloResponse.basic": { app: "tabkeeper", protocol: 1, version: "0.1.0" } satisfies HelloResponse,
  "PairRequest.basic": { code: "K7MXQ4", clientId: "client-abc12345", browser: "firefox", extensionVersion: "0.1.0" } satisfies PairRequest,
  "PairResponse.basic": { token: "a".repeat(64), serverKey: "c".repeat(64) } satisfies PairResponse,
  "HelloResponse.with-proof": { app: "tabkeeper", protocol: 1, version: "0.1.0", proof: "d".repeat(64) } satisfies HelloResponse,
  "SnapshotPush.seven-tabs": seven,
  "SnapshotPush.editor": {
    protocol: 1,
    clientId: "vscode-0123456789abcdef-w89abcdef",
    browser: "unknown",
    browserSessionId: "sess-vscode-0001",
    trigger: "change",
    capturedAt: 1763800000000,
    buffered: false,
    closing: false,
    source: { kind: "editor", app: "vscode", name: "Visual Studio Code · TabKeeper" },
    windows: [{ id: 1, order: 0, focused: true, incognito: false }],
    tabs: [
      { windowId: 1, index: 0, url: "file:///Users/me/code/tabkeeper/README.md", title: "README.md", active: true, pinned: true, groupId: 1, groupTitle: null, groupColor: null, discarded: false, status: "complete", broken: false },
      { windowId: 1, index: 1, url: "untitled:Untitled-1", title: "Untitled-1", active: false, pinned: false, groupId: 2, groupTitle: null, groupColor: null, discarded: false, status: "complete", broken: false },
    ],
  } satisfies SnapshotPush,
  "SnapshotPush.editor-state": {
    protocol: 1,
    clientId: "vscode-0123456789abcdef-w89abcdef",
    browser: "unknown",
    browserSessionId: "sess-vscode-0001",
    trigger: "change",
    capturedAt: 1763800000000,
    buffered: false,
    closing: false,
    source: {
      kind: "editor",
      app: "vscode",
      name: "Visual Studio Code · api",
      project: { uris: ["file:///Users/me/code/api"], view: '{"layout":{"orientation":0,"groups":[{},{}]},"columns":2,"focused":2}' },
    },
    windows: [{ id: 1, order: 0, focused: true, incognito: false }],
    tabs: [
      { windowId: 1, index: 0, url: "file:///Users/me/code/api/main.rs", title: "main.rs", active: true, pinned: true, groupId: 2, discarded: false, status: "complete", broken: false, position: { line: 41, character: 7, top: 30 } },
    ],
  } satisfies SnapshotPush,
  "WsServerMessage.reopen-editor": {
    type: "reopen",
    commandId: 4,
    newWindow: false,
    view: '{"columns":2,"focused":2}',
    tabs: [{ url: "file:///Users/me/code/api/main.rs", pinned: true, windowKey: 0, column: 2, index: 0, active: true, position: { line: 41, character: 7, top: 30 } }],
  } satisfies WsServerMessage,
  "PairRequest.editor": { code: "K7MXQ4", clientId: "vscode-0123456789abcdef", browser: "unknown", extensionVersion: "0.2.0", source: { kind: "editor", app: "vscode", name: "Visual Studio Code" } } satisfies PairRequest,
  "WsClientMessage.auth-sub-client": { type: "auth", token: "b".repeat(64), clientId: "vscode-0123456789abcdef-w89abcdef" } satisfies WsClientMessage,
  "SnapshotPush.minimal": {
    protocol: 1,
    clientId: "client-abc12345",
    browser: "unknown",
    browserSessionId: "sess-bbbb2222",
    trigger: "startup",
    capturedAt: 0,
    buffered: true,
    closing: false,
    windows: [],
    tabs: [],
  } satisfies SnapshotPush,
  "SnapshotAck.stored": { snapshotId: 42, deduped: false, paused: false } satisfies SnapshotAck,
  "SnapshotAck.paused": { snapshotId: null, deduped: false, paused: true } satisfies SnapshotAck,
  "StatusResponse.basic": { paused: false, clientId: "client-abc12345", includeInternalPages: false, includePrivateWindows: true, heartbeatSeconds: 60 } satisfies StatusResponse,
  "PauseRequest.basic": { paused: true } satisfies PauseRequest,
  "SnapshotPush.recently-closed-cleared": { ...sevenNoFaviconsRef(), recentlyClosed: [] } satisfies SnapshotPush,
  "WsServerMessage.ready": { type: "ready" } satisfies WsServerMessage,
  "WsServerMessage.snapshot-now": { type: "snapshotNow" } satisfies WsServerMessage,
  "WsServerMessage.reopen": {
    type: "reopen",
    commandId: 3,
    newWindow: true,
    tabs: [
      { url: "https://a.com", pinned: true, windowKey: 0, groupTitle: null, groupColor: null },
      { url: "https://b.com", pinned: false, windowKey: 1, groupTitle: "Work", groupColor: "blue", index: 2, active: true, bounds: { left: 720, top: 25, width: 720, height: 875 } },
      { url: "https://c.com", pinned: false, windowKey: 2, index: 0, windowId: 1234 },
    ],
  } satisfies WsServerMessage,
  "WsClientMessage.auth": { type: "auth", token: "b".repeat(64) } satisfies WsClientMessage,
  "WsClientMessage.result": {
    type: "result",
    commandId: 3,
    results: [{ url: "https://a.com", ok: true }, { url: "https://b.com", ok: false, error: "No tab with id" }],
  } satisfies WsClientMessage,
  "ErrorResponse.unauthorized": { error: "unauthorized", detail: "missing token" } satisfies ErrorResponse,
} as const;

const { favicons: _f, ...sevenNoFavicons } = seven;
const tooMany = { ...sevenNoFavicons, tabs: Array.from({ length: 5001 }, (_, i) => ({ ...seven.tabs[0]!, index: i })) };

export const invalid: Record<string, unknown> = {
  "SnapshotPush.unknown-field": { ...seven, extra: true },
  "SnapshotPush.bad-browser": { ...seven, browser: "netscape" },
  "SnapshotPush.missing-tabs": { ...sevenNoFavicons, tabs: undefined },
  "SnapshotPush.wrong-protocol": { ...seven, protocol: 2 },
  "SnapshotPush.negative-index": { ...seven, tabs: [{ ...seven.tabs[0]!, index: -1 }] },
  "SnapshotPush.empty-url": { ...seven, tabs: [{ ...seven.tabs[0]!, url: "" }] },
  "SnapshotPush.too-many-tabs": tooMany,
  "SnapshotPush.bad-session-id": { ...seven, browserSessionId: "x" },
  "SnapshotPush.favicon-not-data-url": { ...seven, favicons: [{ domain: "a.com", dataUrl: "https://a.com/favicon.ico" }] },
  "PairRequest.short-code": { code: "K7M", clientId: "client-abc12345", browser: "chrome", extensionVersion: "0.1.0" },
  "PairResponse.short-token": { token: "abc", serverKey: "c".repeat(64) },
  "PairResponse.missing-server-key": { token: "a".repeat(64) },
  "StatusResponse.heartbeat-too-fast": { paused: false, clientId: "client-abc12345", includeInternalPages: false, includePrivateWindows: false, heartbeatSeconds: 5 },
  "PauseRequest.not-bool": { paused: "yes" },
  "WsClientMessage.unknown-type": { type: "shell", cmd: "rm" },
  "SnapshotPush.bad-source-kind": { ...seven, source: { kind: "spyware", app: "x", name: "x" } },
  "SnapshotPush.bad-source-app": { ...seven, source: { kind: "editor", app: "VS Code!", name: "x" } },
  "SnapshotPush.bad-position": { ...seven, tabs: [{ ...seven.tabs[0]!, position: { line: -1, character: 0, top: 0 } }] },
  "SnapshotPush.bad-bounds": { ...seven, windows: [{ ...seven.windows[0]!, bounds: { left: 0.5, top: 0, width: 1, height: 1 } }] },
  "WsClientMessage.auth-bad-token": { type: "auth", token: "nope" },
  "WsServerMessage.reopen-missing-window-key": { type: "reopen", commandId: 1, newWindow: false, tabs: [{ url: "https://a.com", pinned: false }] },
};
