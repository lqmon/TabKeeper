# Architecture

Status: covers what exists after Phase 2. Finalized in Phase 6.

```
extension/ (WXT, MV3)            apps/desktop/src-tauri/ (Rust)            apps/desktop/src/ (React)
  background/tracker.ts  ──HTTP──► server/      axum on 127.0.0.1   ──events──►  App.tsx
  background/snapshot.ts           db/          SQLite + migrations  ◄─commands─  backend/tauri.ts
  lib/transport.ts                 core/        normalize, hash                   backend/mock.ts (web mode)
  popup/                           protocol.rs  serde mirror of schema
                         packages/shared/  JSON schema, TS types, fixtures
```

## Data flow

1. A tab event fires in the browser. The service worker debounces for 1.5 s, reads every normal window with `windows.getAll({populate:true})`, drops junk and private tabs, flags broken ones, adds favicons the app has not seen and the recently-closed list if it changed, flushes its offline buffer, and POSTs a full snapshot. If the app is unreachable the snapshot goes to the buffer (decisions.md D19). Heartbeats also refresh the app-owned settings (D20).
2. The server checks Host, Origin, rate limit and token, validates limits, applies the ingest policy (`core::policy`: excluded patterns, private windows, query stripping) and hands the snapshot to `db::snapshots::ingest` on a blocking thread.
3. `ingest` normalizes URLs, hashes the content, and either bumps `last_seen_at` on the latest snapshot for the same client and session, or inserts a new snapshot with its tabs and favicons. When a new browser session appears it recomputes which snapshot of each earlier session is the pre-close one.
4. The server broadcasts a `ServerEvent`; the Tauri shell forwards it to the UI as `server-event`, and the UI refetches.

## Why the Rust crate is split

`core`, `db`, `protocol` and `server` do not use Tauri. They are unit-tested with an in-memory database and `tower::oneshot`, and `examples/headless_server.rs` runs the server without a GUI for the extension end-to-end test. `lib.rs` and `commands.rs` are the only Tauri-aware files.

## Retention

`core::prune::plan` is a pure function over snapshot metadata: keep pinned snapshots, the latest pre-close and the latest snapshot per extension install; delete what was last seen before the retention window, then oldest-first above the count cap. `core::scheduler` runs it on launch and every 24 hours; `prune_preview` answers "what would be deleted" for the settings screen.

## Storage

See `apps/desktop/src-tauri/src/db/sql/001_initial.sql`. Timestamps are ms since the Unix epoch, UTC. Tab flags: bit 0 discarded, bit 1 broken, bit 2 loading. FTS5 index `tab_fts` mirrors tab title and url through triggers.

## Not built yet

Recovery engine, settle detection, notifications, reopen via extension or OS (Phase 3); the real UI (Phase 4); running apps, tray, autostart (Phase 5); packaging and CI (Phase 6).
