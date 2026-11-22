# Architecture

TabKeeper has three parts in one pnpm workspace:

```
extension/            Browser extension (WXT, Manifest V3, Chrome and Firefox builds). The only part that reads tabs.
apps/desktop/         Tauri 2 app: Rust core in src-tauri/, React UI in src/.
packages/shared/      The extension-to-app protocol: JSON schema (source of truth), TS types, fixtures.
```

```
  Browser                              127.0.0.1:47653-47663              Desktop app
 ┌──────────────────────────┐   HTTP: pair, status, pause, snapshot   ┌───────────────────────────────┐
 │ extension                │ ───────────────────────────────────────►│ server/   axum, auth, ws      │
 │  background/tracker.ts   │                                         │ db/       SQLite, migrations  │
 │  background/reopen.ts    │ ◄───────────────────────────────────────│ core/     recovery, settle,   │
 │  lib/live.ts (WebSocket) │   WS: reopen tabs, snapshot now         │           normalize, prune    │
 │  popup/                  │                                         │ platform/ per-OS adapters     │
 └──────────────────────────┘                                         │ shell.rs  tray, shortcuts     │
                                                                      │ commands.rs ◄─ IPC ─► React UI│
                                                                      └───────────────────────────────┘
```

Why this shape: reading tabs is the one thing that differs badly between operating systems, and the WebExtensions API makes it the same everywhere. Storage, recovery logic and UI are written once. Only a thin set of OS adapters (running apps, launching apps and URLs) sits behind a Rust trait. The reasons behind each choice are in [`decisions.md`](decisions.md); the wire format is in [`protocol.md`](protocol.md).

## Extension

- `background/tracker.ts` sends a full snapshot (not a delta) after tab events (1.5 s debounce), on a heartbeat alarm (default 60 s), at startup, and on request. Snapshots that include window-closing removals are flagged `closing`. After a browser restart it sends follow-ups at 2, 5, 10 and 20 s so the app can see the tab count settle.
- A browser session id lives in `storage.session`, which the browser clears on restart; a missing id means a new session. A per-install `clientId` lives in `storage.local`.
- If the app is unreachable, snapshots go to an offline buffer (20, protecting each session's last snapshot) and are flushed oldest-first later.
- `lib/live.ts` keeps a WebSocket to the app for reopen commands and "snapshot now"; `background/reopen.ts` opens tabs one by one, recreating windows, pinned state and Chromium tab groups.
- Favicons come from the browser's own cache (`_favicon/` on Chromium), 32 px PNGs, once per domain.

Everything that must survive the MV3 service worker being killed is in `storage.*`; the only in-memory state is the debounce timer.

## Desktop core (Rust)

| Module | Responsibility |
| --- | --- |
| `protocol.rs` | serde types mirroring the JSON schema; tested against the shared fixtures. |
| `server/` | Loopback HTTP + WebSocket (`axum`): Host/Origin checks, pairing, token auth, rate limits, body caps. `recovery.rs` (settle tracking), `restore.rs` (reopen via extension or OS), `ws.rs` (live channel). |
| `db/` | SQLite with versioned migrations (`sql/`), snapshot ingest with dedupe, history reads and FTS5 search, recovery records, apps, retention, export/import/wipe. |
| `core/` | Pure logic: URL normalization, content hashing, exclusion patterns and ingest policy, retention planner, recovery comparison, settle detection, running-app dedupe, `.desktop` parsing. |
| `platform/` | `Platform` trait with macOS, Windows and Linux implementations: open URLs in a browser, list running apps, launch an app. Nothing goes through a shell. |
| `shell.rs` | Tauri-only glue: tray icon, menu and popover window, close-to-tray, global shortcuts, launch at login. |
| `commands.rs` | Tauri commands the UI calls. Thin wrappers over the modules above. |

`core`, `db`, `protocol`, `server` and `platform` do not depend on Tauri, so they are tested with an in-memory database and real sockets (`tests/recovery_flow.rs`), and `examples/headless_server.rs` runs the server without a GUI for the extension's end-to-end tests.

### Snapshot flow

1. The server checks Host, Origin, rate limit and token, validates limits and applies the ingest policy (excluded sites, private windows, query stripping) before anything is written.
2. `db::snapshots::ingest` normalizes URLs, hashes the content, and either bumps `last_seen_at` on the latest snapshot of the same install and session or inserts a new one with its tabs and favicons. When a new browser session appears it recomputes which snapshot of each earlier session is the pre-close one (ignoring `closing` snapshots).
3. Running apps are sampled (outside the database lock) and stored if the set changed.
4. A `ServerEvent` goes out; the Tauri shell forwards it to the UI, refreshes the tray and shows notifications.

### Recovery flow

1. A snapshot from a new browser session starts a settle tracker. Two identical snapshots in a row, or 20 s, settle it.
2. `db::recovery::evaluate` compares the pre-close baseline with the newest snapshot (`core::recovery::compare`, a multiset comparison on normalized URLs, exact URLs paired first). Missing or broken tabs create a recovery; a native notification and the in-app sheet follow. Nothing reopens on its own.
3. "Bring them back" sends a reopen command over the extension's live channel; with no channel it asks the OS to open the URLs in that browser. Every tab's outcome is logged in `restore_event`. The comparison is recomputed live, so reopened tabs drop out and the recovery resolves itself.

### Storage

SQLite in the user's data directory (mode 0700, files 0600), WAL mode, `auto_vacuum = INCREMENTAL`. Tables: `snapshot`, `tab` (with FTS5 `tab_fts`), `favicon`, `app_entry`, `restore_event`, `recovery`, `dismissed_missing`, `recently_closed`, `client` (paired installs, token hashes only), `kv` (settings JSON). Timestamps are ms since the Unix epoch, UTC. Retention runs at launch and daily and always keeps pinned snapshots, the latest pre-close snapshot and the latest snapshot per install.

## UI (React)

```
apps/desktop/src/
  backend/      Backend interface; tauri.ts (IPC) and mock.ts + seed.ts (web harness and tests only)
  store/        one Zustand store: timeline, selection, favicons, sheets, toasts
  styles/       tokens.css (both themes, WCAG-checked), index.css (Tailwind layers, glass, grain)
  components/   artwork, favicon/glyph, ambient gradient, live pulse, toasts, skeletons
  features/     timeline (scrubber, virtualized grid, cards), compare, recovery, palette, settings,
                onboarding, tray popover, apps
```

Every data call goes through `Backend`, so the same components run in the Tauri window and in the browser harness (`pnpm dev:web`). Motion uses stiff springs and becomes plain fades under `prefers-reduced-motion`.

## Privacy guarantees and how they are checked

- No outbound network requests: `scripts/check-privacy.mjs` (part of `pnpm lint`) fails on any HTTP client crate in the desktop dependency tree for every desktop target, outbound sockets or non-loopback binds in Rust, any network API in the UI, non-loopback URLs or host permissions in the extension, and a CSP that allows more than IPC.
- No URLs or titles in logs: the same script rejects URL, title and domain fields in info/warn/error logs, and an end-to-end test checks the real server output.
- Loopback only, token-authenticated, origin-checked: `server::tests` and `tests/recovery_flow.rs`.
