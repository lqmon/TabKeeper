# Architecture

Status: covers what exists after Phase 5. Finalized in Phase 6.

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

## Recovery

1. `snapshots::ingest` reports `new_session` when a snapshot arrives with a browser session id this install has not used before, and recomputes which snapshot of each earlier session is the pre-close one.
2. `server::recovery::on_snapshot` starts a `core::settle::Settle` for that install. The extension sends follow-up snapshots 2, 5, 10 and 20 s after its session starts; two identical ones in a row (a deduped snapshot) settle it, or a 20 s timer does.
3. `db::recovery::evaluate` compares the pre-close baseline with the newest snapshot (`core::recovery::compare`). If anything is missing or broken it stores a `recovery` row and `ServerEvent::RecoveryAvailable` goes out; the Tauri shell turns it into a native notification and the UI opens the recovery sheet.
4. "Bring them back" calls `server::restore::restore`, which sends a reopen command over the extension's live WebSocket (`server::ws`) or, if none is connected, asks `platform::Platform` to open the URLs. Each tab's outcome goes to `restore_event`. The extension's next snapshot makes the reopened tabs drop out of the live comparison.

## Retention

`core::prune::plan` is a pure function over snapshot metadata: keep pinned snapshots, the latest pre-close and the latest snapshot per extension install; delete what was last seen before the retention window, then oldest-first above the count cap. `core::scheduler` runs it on launch and every 24 hours; `prune_preview` answers "what would be deleted" for the settings screen.

## Storage

See `apps/desktop/src-tauri/src/db/sql/001_initial.sql`. Timestamps are ms since the Unix epoch, UTC. Tab flags: bit 0 discarded, bit 1 broken, bit 2 loading. FTS5 index `tab_fts` mirrors tab title and url through triggers.

## UI

```
apps/desktop/src/
  backend/      Backend interface; tauri.ts (invoke) and mock.ts + seed.ts (web mode, tests)
  store/        one Zustand store: timeline, selection, favicons, sheets, toasts
  styles/       tokens.css (both themes), index.css (Tailwind layers, glass, grain)
  components/   Art (mark, tray icons, empty state), Favicon/glyph, Ambient, LivePulse, Toasts, Skeleton
  features/
    timeline/   Scrubber (slider semantics), TabGrid (virtualized), TabCard, TimelineView
    compare/    CompareView, RewindCard (ghost -> solid)
    recovery/   RecoverySheet, RecoveryBanner, notification wording
    palette/    CommandPalette (FTS search + actions)
    settings/   SettingsView (grouped panels, retention preview)
    onboarding/ three-step first run with live pairing detection
    tray/       TrayPopover view (?view=tray); the tray window itself is Phase 5
```

Every data call goes through `Backend`, so the same components run in Tauri and in the browser harness. Motion uses `lib/motion.ts` (stiff springs; plain fades under `prefers-reduced-motion`).

## Desktop shell

`shell.rs` holds everything that needs a Tauri handle: the tray icon (badge while a recovery waits), its menu, the popover window (`index.html#tray`), close-to-tray, global shortcuts and launch at login. `platform/` holds the per-OS adapters behind `Platform` (open URLs, list running apps, launch an app). `db/transfer.rs` exports, imports and wipes.

## Not built yet

Packaging and CI (Phase 6).
