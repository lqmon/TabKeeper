# Extension-to-app protocol (v1)

Used by the browser extension and the editor extension (VS Code and forks). The editor extension's additions (a `source`, per-window sub-clients) are optional fields, so v1 browser extensions are unaffected.

The source of truth is [`packages/shared/schema/protocol.schema.json`](../packages/shared/schema/protocol.schema.json). This page explains it; if the two disagree, the schema wins and this page is a bug.

## Transport

- HTTP/1.1 on `127.0.0.1`, first free port in 47653–47663. The app writes the chosen port to `<data dir>/port`.
- The extension finds the app by calling `GET /v1/hello` on each port in the range (the last working port first).
- JSON bodies, `content-type: application/json`.

## Request checks (every route)

| Check | Rejection |
| --- | --- |
| `Host` is `127.0.0.1:<port>` or `localhost:<port>` | 403 `forbidden_host` |
| `Origin`, if present, is `chrome-extension://…`, `moz-extension://…` or `vscode-extension://<publisher.name>`; if absent, the method is GET | 403 `forbidden_origin` |
| Global rate limit (burst 60, 20/s) | 429 `rate_limited` |

Why a missing `Origin` is allowed on GET: see decisions.md D3. The editor extension runs in Node, whose `fetch` sends no Origin, so it sets one itself (D46).

Errors always have the shape `{"error": "<code>", "detail": "..."}` (`ErrorResponse`).

## Routes

### `GET /v1/hello` (no auth)

`{"app":"tabkeeper","protocol":1,"version":"0.1.0"}`

With `?nonce=<32-128 lowercase hex chars>` the response also has `"proof"`: hex HMAC-SHA256(server key, `"tabkeeper-hello:" + nonce`). A paired extension sends a fresh nonce on every probe and only uses a port whose proof matches the `serverKey` it received when pairing, so a program squatting on the port range never receives the token or any tabs (SECURITY.md, M1).

### `POST /v1/pair` (no auth, rate limited to 5 then 1 per 2s)

Request `PairRequest`: `{"code":"K7MXQ4","clientId":"client-…","browser":"chrome","extensionVersion":"0.1.0"}`

Response `PairResponse`: `{"token":"<64 hex chars>","serverKey":"<64 hex chars>"}`. The server key is the same for every paired extension and changes when all data is deleted.

Client ids `local-apps` and `native-…` belong to sources the app reads itself (decisions.md D47, D51); pairing with one is refused (400).

An editor adds `"source":{"kind":"editor","app":"vscode","name":"Visual Studio Code"}` (`app` is `[a-z0-9-]{1,32}`: `vscode`, `vscode-insiders`, `cursor`, `windsurf`, `vscodium`; `name` up to 120 characters). `kind:"apps"` is refused: that source is the app's own.

The code is shown in the app, case-insensitive, single-use, valid for 5 minutes, and replaced after 5 wrong attempts. The app stores only SHA-256 of the token. Pairing again from the same `clientId` replaces its token.

### Authenticated routes

Send the token in `x-tabkeeper-token`. Missing or unknown token: 401 `unauthorized`.

#### `GET /v1/status`

`{"paused":false,"clientId":"client-…","includeInternalPages":false,"includePrivateWindows":false,"heartbeatSeconds":60}`

The app owns these settings; the extension fetches them on every heartbeat and startup (decisions.md D20).

#### `POST /v1/pause`

Request `{"paused":true}`, response as `/v1/status`. Pausing from the extension popup pauses the app and every other paired browser.

#### `POST /v1/snapshot`

Request `SnapshotPush`: a full snapshot of every normal window and its tabs, not a delta. Key fields:

| Field | Meaning |
| --- | --- |
| `clientId` | Per-install id. Must match the token's client, else 403. An editor window writes as `<token's client>-w<suffix>` (one history per workspace, decisions.md D45). |
| `browserSessionId` | Random id kept in `storage.session`; a new one means the browser restarted. |
| `trigger` | `startup` (first snapshot of a session), `change` (debounced tab event), `heartbeat` (alarm), `manual`. |
| `capturedAt` | Capture time, ms since epoch. Stored as the snapshot time (clamped to now). |
| `buffered` | Sent late from the extension's offline buffer. |
| `closing` | The debounce window included tabs removed because their window closed. Never a recovery baseline. |
| `tabs[].broken` | Extension's broken-tab detection (error page, blank after a real URL, …). |
| `favicons` | Optional 32px images as data URLs, sent once per domain (again after a week, or after re-pairing). |
| `recentlyClosed` | The browser's recently closed tabs, newest first. Omitted when unchanged; `[]` means empty. |
| `source` | Optional, as in pairing. Editors send it; absent means a browser. `kind:"apps"` is refused. |
| `tabs[].appId` | Only TabKeeper's own "This computer" snapshots use it. Stripped from anything an extension sends. |

Editors send `browser:"unknown"`, one window, and one tab per file-backed editor (`file:`, `vscode-remote:`, `vscode-vfs:`, `vscode-notebook:`), with the editor column as `groupId`. `untitled:` buffers are left out: their text isn't stored, so they couldn't come back.

Limits: body 8 MiB (413 `too_large`), 5000 tabs, 500 windows, URL 32 KiB, title 4 KiB, favicon data URL 64 KiB. Violations: 400 `bad_request`.

Before storing, the app drops tabs in private windows (unless enabled), tabs/favicons/closed tabs matching excluded patterns, and strips query strings if that setting is on.

Response `SnapshotAck`: `{"snapshotId":42,"deduped":false,"paused":false}`. When tracking is paused the app stores nothing and replies `{"snapshotId":null,"paused":true,…}`.

### `GET /v1/ws` (WebSocket, live channel)

Used by the app to ask the extension to reopen tabs (decisions.md D26). Message shapes: `WsClientMessage` and `WsServerMessage` in the schema.

1. The extension connects (its `Origin`, if any, must be an extension origin) and sends `{"type":"auth","token":"<token>"}` as the first frame, within 5 seconds. An editor window adds `"clientId":"<install>-w<suffix>"`, under the same rule as snapshots, and receives the reopen commands for that window. Anything else closes the socket.
2. The app answers `{"type":"ready"}`, then sends `{"type":"ping"}` every 20 seconds; the extension replies `{"type":"pong"}`.
3. To reopen tabs the app sends `{"type":"reopen","commandId":3,"newWindow":false,"tabs":[{"url":"…","pinned":true,"windowKey":0,"groupTitle":"Work","groupColor":"blue"}]}`. The extension opens them one at a time and replies `{"type":"result","commandId":3,"results":[{"url":"…","ok":true},{"url":"…","ok":false,"error":"…"}]}`, results in the same order as `tabs`.

One live socket per client (install, or editor window); a new connection replaces the old one. The app may also send `{"type":"snapshotNow"}`, which asks for a snapshot right away.

## Changing the protocol

1. Edit the schema.
2. Mirror it in `packages/shared/src/protocol.ts` and `apps/desktop/src-tauri/src/protocol.rs`.
3. Add fixtures in `packages/shared/fixtures/fixtures.ts`, run `pnpm --filter @tabkeeper/shared fixtures:write`.
4. `pnpm test` runs both sides against the fixtures.

Breaking changes bump `protocol`.

## Window positions

Browsers add `windows[].bounds` (`left`, `top`, `width`, `height`, whole numbers in the browser's own units). An app that is 0.4.1 or older answers 400 to it, and the extension then leaves it out.

`reopen` may carry, per tab, `windowId` (the open window that has the rest of the tab's old window), `bounds` (where the old window was, for a new one), `index` and `active`. All are optional.

## Editor state

Editors may add these to a snapshot; browsers never send them. An app that is 0.3.0 or older answers 400 to them, and the extension then leaves them out.

- `source.project`: `uris` (the workspace file or the folders, at most 20) and `view` (JSON the extension writes and reads: `layout`, `columns`, `focused`; at most 8192 characters). The app stores `view` without looking inside.
- `tabs[].position`: `line`, `character` and `top` (first visible line), zero-based.

`reopen` sends them back: `view`, and per tab `column`, `index`, `active` and `position`. All are optional.
