# Decisions

Each entry: what was decided, why, and what it costs. Newest at the bottom of each section.

## Transport

### D1. Loopback HTTP + WebSocket instead of native messaging (v1)

The extension talks to the desktop app over `http://127.0.0.1:<port>` (HTTP for snapshots, WebSocket for app-to-extension commands).

Why: native messaging needs a host manifest per browser, per OS, in browser-specific locations (and registry keys on Windows), plus the browser launching our binary. That is a lot of install friction and a lot of places to get wrong. A loopback server needs nothing beyond the extension's `host_permissions` for `http://127.0.0.1/*`.

Cost: any local process can reach the port. Mitigations: bind to `127.0.0.1` only, pairing code + long random token, `Origin` must be `chrome-extension://` or `moz-extension://`, `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding from web pages), body size cap, tab count cap, rate limit.

Later hardening: native messaging, behind the same `Transport` interface (`extension/src/lib/transport.ts`). The Rust side keeps the server in `server/` with the recovery and storage code unaware of HTTP.

### D2. Port discovery by probing

Default port 47653, fallback through 47663. The app writes the chosen port to `<data dir>/port` (for humans and scripts). Extensions cannot read files, so the extension probes `GET /v1/hello` on each port in the range and caches the first one that answers with `{"app":"tabkeeper"}`.

### D3. A present `Origin` must be an extension; a missing one is allowed for GET only

The spec says reject any `Origin` that is not `chrome-extension://` or `moz-extension://`. The first version also rejected requests with no `Origin`. The end-to-end test showed that breaks Chrome: a service worker `fetch` GET to a host the extension has permission for carries **no** `Origin` header (POSTs do carry it). So the port probe (`GET /v1/hello`) was rejected and pairing never started.

Rule now: if `Origin` is present it must be an extension origin; if it is absent the method must be GET. This still blocks web pages, because browsers always attach `Origin` to cross-origin requests from pages. `/v1/hello` reveals only that TabKeeper is running; `/v1/status` needs the token. Origin was never a defense against other local processes (they can forge any header); the token is. Covered by `server::tests::missing_origin_allowed_for_get_only` and `extension/e2e`.

### D4. WebSocket auth is the first message, not a header

Browsers cannot set custom headers on `new WebSocket()`. Putting the token in the URL would put it in places URLs end up. The client sends `{"type":"auth","token":...}` as its first frame; the server closes the socket if that does not arrive within 5 seconds or is wrong.

### D5. Pairing

The app shows a 6-character code (no ambiguous characters: no 0/O/1/I) valid for 5 minutes. The extension sends it with its `client_id`; the app replies with a 32-byte random token (hex). Only a SHA-256 of the token is stored. 5 wrong codes invalidate the current code and a new one is shown, and pairing requests are rate limited (burst 5, then one per 2 seconds), so the 32^6 (about 10^9) code space cannot be brute forced in the window.

## Data model

### D6. `client_id` per extension install (spec addition)

The spec keys dedupe and session detection on `browser`. Two Chrome profiles run two independent copies of the extension, each with its own `storage.session` id. Keyed only on `browser`, their snapshots would alternate, every arrival would look like a browser restart, and dedupe would never hit.

Each extension install generates a random `client_id` in `storage.local` and sends it with every snapshot. The `snapshot` table has a `client_id` column; dedupe compares with the latest snapshot for that `client_id`, and pre-close marking happens when the `browser_session_id` changes for that `client_id`. `browser` is still stored for display and for picking the executable on OS fallback.

### D7. Snapshots taken while windows close are never a recovery baseline (spec addition)

When a browser quits, the extension may see `tabs.onRemoved` with `isWindowClosing: true` for each tab and, if the service worker lives long enough, send a shrinking snapshot just before dying. If that snapshot became "the last snapshot of the session", recovery would compare against an already-half-empty list.

The extension sets `closing: true` on any snapshot whose debounce window contained window-closing removals. Those snapshots are stored (they are real history) but the pre-close baseline is the latest non-closing snapshot of the previous session.

Closing one window looks the same as quitting. If the same tabs are reported again 10 seconds or more later, the browser is still running and the mark is removed; otherwise that window's closing would hide everything opened just before it.

### D8. Dedupe hash includes the broken flag (spec deviation)

The spec hashes (window_order, tab_index, normalized_url, pinned, group). With that hash a tab going from fine to "This site can't be reached" would not create a new snapshot, and the stored flags would be stale, so the recovery engine could not report it as suspect. `broken` is added to the tuple. `discarded` and `loading` are not: they flip constantly (memory saver, page loads) and would defeat dedupe.

Group identity in the hash is the group title + color, not the numeric `groupId`, because Chrome assigns new group ids after a restart.

### D9. Timestamps are integer milliseconds since the Unix epoch, UTC

No date crate is needed, sorting and range queries are cheap, and the UI formats them.

### D10. Settings live in a key-value table, one JSON blob under key `settings`

One place to back up, exported with the history, migrated with the same migration runner. Unknown keys are kept; missing keys take defaults (serde `default`).

## Protocol types

### D11. JSON Schema is the source of truth, both sides validate against it

`packages/shared/schema/*.schema.json` defines the protocol. TypeScript types in `packages/shared/src/protocol.ts` and Rust serde types in `apps/desktop/src-tauri/src/protocol.rs` are hand-written. Drift is caught by tests on both sides, run against the same fixtures in `packages/shared/fixtures/`:

- TS: every fixture validates against the schema with ajv; invalid fixtures must fail; fixtures are typed with `satisfies` so `tsc` checks them against the TS types.
- Rust: every valid fixture deserializes into the Rust types, re-serializes, and the output validates against the schema (`jsonschema` crate, dev-dependency only, default features off so it has no HTTP resolver). Invalid fixtures must fail serde or schema validation.

Code generation (json-schema-to-typescript, typify) was considered. Generated Rust types from schemas are awkward to use (anonymous structs, `Option<Box<..>>` noise), and generation adds a build step to both packages. Test-based validation gives the same guarantee with less machinery.

## Extension

### D12. Favicons come from the browser's own cache

On Chromium the extension reads `chrome-extension://<id>/_favicon/?pageUrl=<url>&size=32` (needs the `favicon` permission). That is served from the browser's local favicon database, so neither the extension nor the app fetches anything from the site. On Firefox, `tab.favIconUrl` is used when it is a `data:` URL; otherwise the extension fetches it (usually a cache hit); failures fall back to the generated glyph.

### D13. Startup settle uses short timers, not alarms

`chrome.alarms` has a 30-second minimum period. After a new browser session starts, the extension sends follow-up snapshots at roughly 2, 5, 10 and 20 seconds with `setTimeout` (startup events keep the service worker alive for this long). The app considers the tab count settled when two consecutive snapshots in the new session have the same content hash, or 20 seconds pass.

### D14. Browser detection is best effort

Edge and Opera are identified from `navigator.userAgentData.brands`, Brave from `navigator.brave`, Firefox from `browser.runtime.getBrowserInfo`. Arc does not expose anything distinguishable from Chrome inside a service worker, so Arc reports as `chrome` unless the user picks the browser in the popup. This only matters for the display name and the OS fallback launcher.

### D15. Extension reload looks like a browser restart, and that is fine

`storage.session` is also cleared when the extension is reloaded, updated or re-enabled. The app then sees a new session id with all the same tabs. The recovery engine finds nothing missing and stays silent.

### D19. The offline buffer protects each session's last snapshot

The extension keeps up to 20 undelivered snapshots in `storage.local`. Consecutive identical snapshots collapse into the earliest one, so hours of identical heartbeats while the app is closed take one slot. When the buffer is full, the oldest entry goes, except the last non-closing snapshot of each browser session: that one is the app's future recovery baseline, and losing it would make the "app was closed when the browser crashed" case unrecoverable. Favicons are not buffered; they are re-sent once the app is reachable. A buffered snapshot the app rejects as invalid is dropped so it cannot block the queue.

### D20. The app owns pause and the filter settings

Pause, "include internal pages", "include private windows" and the heartbeat interval live in the app's settings. The extension keeps a copy, refreshes it from `GET /v1/status` on every heartbeat and startup, and pushes a popup pause with `POST /v1/pause`. A pause made in the popup while the app is unreachable takes effect locally at once and is sent when the app is back (`pausePending`). A paused extension still heartbeats `/v1/status`, which is how it learns it was resumed from the app (within one heartbeat).

### D21. Excluded patterns apply to new snapshots only

Patterns are applied on ingest, so excluded URLs never reach the database. Adding a pattern does not rewrite history already stored; deleting matching history is a separate, explicit action (Phase 4 settings UI). Patterns: plain domain (matches subdomains), host glob, host/path glob, or `re:` regex. The `regex` crate is used because user patterns must not be able to hang ingest: it guarantees linear-time matching.

### D22. "about:blank after a real URL" is tracked per tab id within a browser session

The extension stores the last real URL per tab id in `storage.session`. Tab ids are reset when the browser restarts, as is `storage.session`, so this catches tabs that go blank during a session (crashed renderer, failed restore of a single tab). Tabs that come back blank after a full browser restart are caught by the recovery engine instead: their old URL is missing from the new session.

### D23. Chromium's generic globe is not a favicon

`_favicon/` returns a generic globe for any page it has no icon for. The extension fetches the globe once (for `https://tabkeeper.invalid/`) and treats identical results as "no favicon", so the UI shows its generated glyph rather than a column of globes.

## Recovery

### D24. Recovery compares against the latest non-closing snapshot of the previous session, live

The baseline is the newest `is_pre_close` snapshot of the same extension install from an earlier browser session (by capture time, so late buffered snapshots are placed correctly). The comparison is recomputed every time the sheet asks, against that install's newest snapshot, so tabs reopened by any means drop out, and a recovery with nothing left becomes `resolved` on its own. Only the recovery row (client, new session, status) and "I already have this" choices (per baseline snapshot and normalized URL) are stored.

### D25. Duplicate matching: exact URL first, then normalized URL

Missing tabs are a multiset difference on normalized URLs. When several copies share a normalized URL, copies with the exact same original URL are paired first (preferring the same window and index), then the rest by normalized URL. Without the first pass, `page?utm_source=x` could pair with the plain `page` that came back and report the plain one as missing, which looks wrong to the user even though the count is right.

### D26. Reopen goes through the extension when its live channel is up, otherwise the OS, never both

The extension keeps a WebSocket to `/v1/ws` (opened after each delivered snapshot, on every heartbeat and whenever the service worker starts). The app pings it every 20 s; in Chromium that traffic keeps the MV3 service worker alive while connected. A reopen command goes over the socket and waits for per-tab results. If no socket is connected at click time, the app opens the URLs itself (`platform::Platform`). If a socket took the command but did not answer (timeout or disconnect), the app reports those tabs as failed instead of falling back, because some may already be open and a fallback would open them twice. The failed tabs stay in the missing list.

The OS fallback cannot recreate windows, pinned state or tab groups, and the sheet says so when it was used. It only accepts http(s) and file URLs and never runs a shell: `open -a <App>` on macOS, the browser's executable (or `rundll32 url.dll,FileProtocolHandler`) on Windows, the browser binary on PATH (or `xdg-open`) on Linux. Windows and Linux paths are not verified on real hardware yet.

### D27. Notifications never act

The native notification and the in-app banner only describe what happened ("Chrome reopened with 3 tabs. You had 7. 4 are missing."). Tauri's desktop notifications do not deliver click events reliably on all three OSes, so the notification has no buttons; the app shows the recovery sheet the next time its window is opened (or immediately, if it is open). Turned off with the Notifications setting.

### D28. "Simulate bad restore" uses a fake client that never opens a browser

Available in debug builds and in web mode. It records a 7-tab session and a 3-tab session (one tab broken) for a client called `simulated-client` and evaluates recovery. Reopening for that client records a snapshot with the tabs added instead of contacting a browser, so the whole flow can be clicked through safely.

## UI

### D29. Design tokens are CSS variables holding RGB channels; Tailwind reads them

`src/styles/tokens.css` defines every color for both themes; Tailwind maps names to `rgb(var(--x) / <alpha-value>)` so opacity modifiers work. The two themes are drawn separately, not inverted. `src/styles/contrast.test.ts` checks WCAG AA (4.5:1) for every text/background pair in both. What the colors and shapes mean is in D55.

### D30. Dominant favicon colors are measured in the UI and stored once

The `favicon.dominant_color` column is filled by the UI: it already has the image and a canvas, while doing it in Rust would need an image-decoding crate. The UI measures an icon the first time it loads it and stores the color with `set_favicon_color` (validated `#rrggbb`), so it is computed once per icon.

### D31. Search results are capped at 100 pages instead of virtualized

The palette shows distinct pages, not tab rows: 100k tab rows collapse to the pages that match, grouped in SQL. cmdk's keyboard navigation only works over rendered items, so virtualizing would break arrow keys. 100 distinct pages is more than anyone scans; more specific words narrow it. The snapshot grid, which can hold hundreds of cards, is virtualized (`@tanstack/react-virtual`).

### D32. The mock backend is a dev-only module

`pnpm dev:web` runs the real UI against `src/backend/mock.ts` and a deterministic seed (60 days, 7- and 40-tab sessions, restarts, missing favicons). It is loaded with a dynamic import only in web mode, so release builds do not contain it. The same mock backs the component tests and the Playwright screenshot pass.

### D33. "Snapshot now" in the app asks the extensions over the live channel

Only the extension reads tabs (D1). The app, tray and global shortcut send `{"type":"snapshotNow"}` over each connected extension's WebSocket (Phase 5); the extension answers with a manual snapshot. With no extension connected, the app says so and the next heartbeat covers it.

## Apps and platform

### D34. Running apps: one adapter per OS, apps stored only when the set changes

- macOS: `NSWorkspace.runningApplications` with the regular activation policy (apps with a Dock icon), through `objc2-app-kit`. No `osascript`: System Events would trigger an Automation permission prompt. Relaunch: `open -b <bundle id>`, else `open <bundle path>`. `exe_path` holds the `.app` bundle path on macOS.
- Windows: processes that own a visible, unowned, titled top-level window (`EnumWindows` via `windows-sys`), named and located with `sysinfo`; shell processes (explorer and friends) are skipped. Relaunch starts the executable directly (CreateProcess) rather than ShellExecute, which needs no extra API surface and does the same for an `.exe`.
- Linux: processes matched against installed `.desktop` entries (XDG data dirs, Flatpak exports). This is the same on X11 and Wayland and is best effort: there is no window list, no foreground app, and apps without a `.desktop` file are not listed. Relaunch: `gtk-launch <id>`, else the executable.

Apps are machine-wide but attached to whichever browser's snapshot arrives (`app_entry.snapshot_id`). They are sampled with every snapshot, outside the database lock, and written only when the set of apps changed; a deduplicated snapshot gets its set replaced. Turned off with "Record running apps" (nothing is enumerated then). Launching logs a `restore_event` of kind `app`. The UI says plainly that only the app starts, not its documents.

The Windows and Linux adapters cannot be built from macOS as part of the full crate (bundled SQLite needs the target's C headers), so they were type-checked and linted for both targets by including the real source files in a stub crate. CI builds them natively (Phase 6).

### D35. The tray popover is an opaque, borderless window

Window transparency on macOS needs Tauri's `macos-private-api`, which uses private Apple APIs. (Since D56 the island uses it; the popover still doesn't need it.) The popover is therefore a borderless, always-on-top window whose content fills it edge to edge (`TrayPopover fill`). It is placed centered on the tray icon, below it when the tray is at the top of the screen and above it otherwise, clamped to the monitor, and hides on blur. Linux has no popover (D16).

### D36. Closing the window keeps TabKeeper running

Tracking only works while the app runs, so closing the main window hides it; the tray menu's Quit exits. On macOS a Dock click reopens the window. A second launch focuses the running app (single-instance plugin) and exits.

### D37. Global shortcuts are settings, applied before saving

Defaults: `CmdOrCtrl+Alt+K` opens the app with the palette, `CmdOrCtrl+Alt+S` asks for a snapshot. `update_settings` registers new shortcuts with the OS first and restores the old ones if that fails, so a shortcut that cannot be registered is never saved. Empty disables one. Launch at login works the same way (autostart plugin, LaunchAgent on macOS).

### D38. Export holds history, not settings; import merges

The export is JSON (`format: "tabkeeper-export", version: 1`) with snapshots, tabs, apps and favicons, written with user-only permissions. Settings are left out so importing a file never silently changes exclusions or retention. Import skips snapshots already present (same install, time and content hash), applies the current excluded-site patterns, maps unknown enum values to safe defaults and recomputes pre-close markers.

### D39. Delete all also forgets paired browsers

"Delete all data" closes the database and removes `tabkeeper.db`, `-wal` and `-shm` (favicons are stored in the database), then opens a fresh one. Paired browsers' tokens lived in that database, so their live channels are dropped and they must pair again; settings, shortcuts and launch at login go back to defaults. The UI requires typing "delete".

### D40. The `fs` plugin is not used

File access for export and import happens in Rust after the dialog plugin returns a path, so the webview gets no file-system permissions at all.

### D41. The app proves its identity to paired extensions

Found in the security review (SECURITY.md, M1): any local process could squat the port range and receive the token and tabs. Pairing now also returns a server key, and `/v1/hello?nonce=` answers with an HMAC-SHA256 proof. HMAC is implemented over `sha2` (RFC 4231 vectors in `core::hash` tests) instead of adding a crate; the extension uses WebCrypto. Pairing itself remains trust-on-first-use.

### D42. Imported data is never executable

Also from the review (H1, H2): the OS fallback opens only `http`/`https` URLs, import drops recorded apps (an app entry is a path "Launch" executes), Windows launch refuses UNC paths, and the extension reopens only known-safe schemes.

## Sources beyond browsers (v0.2)

### D43. One history model for browsers, editors and this computer

Editors and documents are stored as snapshots like browser tabs, with `snapshot.source_kind` (`browser`, `editor`, `apps`), a display name and an app id (migration `004_sources.sql`). That way the timeline, search, compare, settle detection, recovery and one-click reopen all work for them without a second code path. A source's "tabs" are files: `file:` (or `vscode-remote:` …) URLs with the file name as title.

### D44. VS Code and its forks through an extension, not by reading their state files

VS Code keeps open editors in a SQLite `state.vscdb` whose layout is internal and changes between versions; reading it would break silently and needs no consent. A small extension (`editor-extension/`) uses the stable `window.tabGroups` API instead, works the same in Cursor, Windsurf and VSCodium, and can reopen files in the running editor. It pairs like the browser extension and reuses its transport (`packages/client`).

### D45. Editor windows are sub-clients of one install

A token belongs to an install (`vscode-…`). Each window writes as `<install>-w<hash of its workspace>`, so each project keeps its own history and recovery across restarts, and two windows never overwrite each other. The server accepts a write when the client id equals the token's client or is that client plus `-w` and a suffix (`server::may_write_as`); nothing else, so one install can't write as another. The live channel authenticates the same way, with an optional `clientId`.

### D46. Node sends the extension Origin explicitly

The extension host's `fetch` sends no `Origin`, and the server only accepts writes that carry an extension origin (D3). The editor extension sets `Origin: vscode-extension://<publisher.name>`, which the server now accepts. As before, the Origin check is against web pages, not local programs; the token is what authenticates.

### D47. "This computer" is sampled by the app itself

Documents open in other apps are read by TabKeeper (client `local-apps`, never received over the network), every heartbeat, with the boot id as the session so a reboot reads as a restart and triggers recovery. Only this source may carry `tab.app_id` (the app to reopen a document in); the server strips it from extension pushes and it is never exported or imported (same reason as D42).

- macOS: the Accessibility API (`AXWindows` → `AXDocument`), the same signal as a window's title-bar file icon. It needs the one-time Accessibility permission. Alternatives were considered: `proc_pidinfo`/`lsof` (apps rarely keep documents open, so the list is mostly caches), Spotlight and recent-items lists (recent, not open; often need Full Disk Access) and window titles (need Screen Recording and give no path). Accessibility is the least privilege that answers "which file is open now". Raw FFI to ApplicationServices, no new crate; calls time out after 250 ms per app.
- Windows and Linux: files passed on each app's command line, through `sysinfo`, which is already a dependency. This misses files opened from inside an app. The UI says so.

### D48. Reopening a document is checked like a launch

A document reopens only if the path exists, is a regular file, and has no program or script extension. The opener must not be a terminal, script runner or installer (`core::documents`), and the app is located by bundle id or executable as recorded in the same snapshot. Commands are run without a shell (`open -b`, the exe, `gtk-launch`). Editor files whose extension isn't connected open through the editor's own program (`code`, `cursor`, …), never through the OS default handler (H1 still holds: the OS fallback opens only web pages).

### D49. Retention per source

`Settings.retention_by_source` maps a client id to days (1–3650, at most 200 entries); everything else uses `retention_days`. An editor install's setting covers all its windows (prefix rule in `core::prune::Retention::days_for`). The protections are unchanged: pinned snapshots, each source's newest snapshot and the last one before a restart are always kept.

### D50. Shared client package

`packages/client` holds the loopback transport, the hello proof and the live channel, moved out of the browser extension so the editor extension uses the same code. It has no dependencies beyond `@tabkeeper/shared`. The privacy check (`scripts/check-privacy.mjs`) covers it and the editor extension: network calls only in the listed files, loopback URLs only.

### D51. Browsers without the extension on macOS, over Apple Events

Safari and the Chromium browsers (Chrome, Edge, Brave, Arc, Vivaldi) answer Apple Events with every window's tabs, so on macOS the app can read them itself and no extension is needed. A native rewrite (Swift on macOS, .NET on Windows) was considered and rejected: the language grants no extra access. What an app may read is decided by OS permissions, and Rust calls the same APIs. Windows has no equivalent: UI Automation exposes only the active tab's address per window, so the extension stays necessary there and for Firefox.

- `osascript -l JavaScript` with a fixed script (`core::native_browsers::SCRIPT`). The bundle id and dialect are arguments, never script text. No new crate; `NSAppleScript` in-process would need more `objc2` features for the same result. 10 s timeout.
- A browser is read only if NSWorkspace lists it as running, and the script checks `running()` before sending any event, so TabKeeper never launches a browser.
- Off for every browser by default; each is turned on in Settings, and macOS asks for the Automation permission at that moment (the read happens immediately). `NSAppleEventsUsageDescription` in `src-tauri/Info.plist` says why. A signed build with the hardened runtime also needs the `com.apple.security.automation.apple-events` entitlement (docs/release.md).
- Every 15 s, as client `native-<id>`, with the browser's process id (plus boot id) as the session, so quitting and relaunching the browser is a restart and starts recovery. Identical reads are deduplicated as usual, so the database only grows when tabs change.
- If the browser's extension was heard from in the last 10 minutes, the browser is skipped, so its tabs are not recorded twice. (Arc's extension reports itself as Chrome, so Arc can't be matched this way.)
- Reopening goes to the same browser by bundle id (`open -b`), web pages only (H1). When tabs belong to a known window, a second fixed script (`REOPEN_SCRIPT`) puts them back in it, or in a new window at the old place; the tabs are one JSON argument, never script text, and `open -b` stays the fallback. Pinned state and groups can't be set this way, and reading scroll positions would need "Allow JavaScript from Apple Events", which lets the app run code in every page.
- `local-apps` and `native-*` are the app's own client ids. Pairing with one is refused (`server::is_own_client`), so no extension can write into those histories.

### D52. Browsers without the extension on Windows, from session files

Windows has no Apple Events, but every browser writes its open windows and tabs to disk so it can restore them after a crash. On Windows TabKeeper reads those files (`core::session_files`): Chrome, Edge, Brave, Vivaldi and Opera (`<profile>\Sessions\Session_*`, Chromium's SNSS command log, replayed) and Firefox (`<profile>\sessionstore-backups\recovery.jsonlz4`, JSON in Mozilla's LZ4 wrapper). Accessibility (UI Automation) was rejected because it only exposes the active tab's address; the remote debugging port because Chrome 136 blocks it on the default profile and it would hand any local program control of the browser (docs/no-extension-options.md).

- Same settings, client ids (`native-<id>`), 15 s loop and "extension connected, skip" rule as D51. No prompt: the files are the user's own and are only read.
- The browser's main process (named like the browser, with a parent that isn't) gives the session id and its start time. Files last written before that start belong to the previous run and are ignored, so a relaunch isn't recorded with the old tabs; until the browser writes, the state is "waiting".
- Every Chromium profile with a fresh file is read; for Firefox, the profile in `profiles.ini` whose file changed last. If `recovery.jsonlz4` can't be parsed, `recovery.baklz4` is tried.
- Parsing is bounds-checked, files over 64 MB are refused, and an unchanged file (same modified time) isn't parsed again.
- Our own LZ4 block decoder (about 40 lines) instead of a crate: the format is small and fixed, and it keeps the dependency list as it is.
- Reopening starts the running browser's own executable with the pages (it opens them in its front window), else its usual install path, else the default browser. Web pages only (H1).
- Chromium's format is undocumented and can change; parsers are tested against a real Chromium 147 file. Chromium sometimes saves a tab before its title. Not run on Windows hardware yet.

### D53. Documents in other apps on Windows, from window titles and Recent items

Windows has no equivalent of the macOS Accessibility document attribute that every app fills in. Two things it gives any program of the same user: window titles, which most apps start with the document's name ("Budget.xlsx - Excel", "*notes.txt - Notepad", "Report - Word"), and the Recent folder (`%APPDATA%\Microsoft\Windows\Recent`), a shortcut with the full path for every file opened through Explorer or a common Open dialog. `core::recent_docs` parses the shortcuts ([MS-SHLLINK] LinkInfo, local targets only) and matches title parts to their file names.

- A title part must equal the file name; the name without its extension counts only for office documents and PDFs, whose apps often hide it. Unsaved markers and notes like "[Read-Only]" are ignored. Two recent files with the same name: the one opened last.
- Browser and editor windows are skipped: their titles name web pages or their own files (the editor extension covers those).
- Files an app was started with are still read from its arguments; both lists are merged. Every path still passes `is_safe_document_path` and reopening goes through `vet_documents` as before.
- The newest 300 shortcuts are read, each parsed once until it changes. No new crate.
- Rejected: UI Automation (adds little over titles for most apps), Office automation (Office only; could be added for exact paths), open file handles (most apps close the file after loading it; slow, sometimes needs admin), jump lists (OLE compound files; the Recent folder holds the same paths).

### D54. Bundle identifier `dev.tabkeeper.desktop`, not `dev.tabkeeper.app`

Tauri and WebKit name folders after the identifier (`~/Library/Application Support/dev.tabkeeper.app`, `~/Library/WebKit/dev.tabkeeper.app`, `~/Library/Caches/dev.tabkeeper.app`). macOS treats any folder ending in `.app` as an app; these have no executable, so macOS 27 counted them as a TabKeeper component without Apple silicon code and warned "App Update Required ... will not open in macOS 28". The app itself was already universal (arm64 and x86_64).

- The identifier is now `dev.tabkeeper.desktop`. Tauri's own docs advise against one ending in `.app`.
- On macOS, `core::paths::move_old_identifier_dirs` runs first at launch and moves those folders to the new name, keeping window position and theme; if a new folder already exists the old one is removed. The database is unaffected (D18 keeps it in `TabKeeper`).
- macOS keys permissions to the identifier, so after updating, the Automation prompt for each browser and the notifications prompt appear once more. The Preferences plist under the old name is left alone; it isn't a folder.

### D55. One look for the app and the popup: a filing drawer

The design starts from the word "tab": an index tab in a drawer of folders. Each browser window is a folder with a real index tab, the timeline is the drawer seen from above, and the selected snapshot is a divider that sticks up.

The colors are purple and blue: blue-indigo surfaces and violet ink, close to the v0.1 palette. The first version of this look was a painted-steel green.

Rules that carry meaning:

- **A dashed outline is an empty slot.** A tab that is open is a plain line in its folder. Only a tab that is missing gets an outline.
- **Violet is for dates and actions.** Red only means missing, green only means back, amber means not loading. Text or an icon always says the same thing.
- **Shadow only on things lifted off the drawer**: dialogs, menus, previews. Folders lie flat.
- **One typeface, Archivo**, using its width axis: wide for dates and titles, normal for text, narrow for labels. The system's monospace font is only for codes, commands and paths.

The thin bars in a folder's tab are its browser tabs seen edge-on, in their sites' colors (D30). The glass panels, the ambient gradient and the tilting cards from v0.1 are gone.

The site has its own look (D57). The extension popup uses the system font, so it opens at once and the extension stays small. Their colors are copied from `tokens.css` by hand; change them together.

### D56. The island: an optional control at the top of the screen

Off by default (Settings › Appearance). `src-tauri/src/island.rs` opens a borderless, transparent, always-on-top window labeled `island` that loads `index.html#island`.

- **Place.** On a Mac with a notch it is centered on the notch, from the screen's top edge, black, with an "ear" on each side for the status dot and the count. On other Macs it is a pill in the menu bar's row. On Windows and Linux it is a pill 6 px below the top of the work area, so it can cover part of a maximized window's title bar. Wayland does not let apps place windows or keep them on top, so the island is off there: `island_fit` checks how our windows are opened (`GDK_BACKEND`, then `WAYLAND_DISPLAY`), the setting is greyed out with the reason, and the window is never created. The saved setting is left alone, because the next login may be X11. The same check words the setting for a notch, a menu bar or a plain top edge.
- **Size.** The window is exactly as large as the shape in it, so the area around it stays clickable. The UI asks for a size with `island_resize`; the window grows before the shape does and shrinks after it. Rust clamps the size and sets size and position in one step.
- **Attention.** It grows by itself only when tabs didn't come back, and it doesn't take the keyboard focus. "Not now" makes it small again, with a red dot and the number missing. Everything else needs a click, because hover is unreliable in a webview that doesn't have focus.
- **macOS.** Transparency needs `macOSPrivateApi` (private Apple APIs), which D35 avoided. The rounded corners can't be done without it. The cost: this build could not go in the Mac App Store. The window sits at the status window level, above the menu bar, and does not appear over full-screen apps.
- **Main window.** Each window has its own UI state, so "Open this snapshot", "Review" and "Search" send an `open-target` event to the main window. The tray popover now uses it too; before, clicking a snapshot there opened the app without selecting it.

### D57. The website opens with a film

The front page (`website/`) starts with a 25-second film: seven tabs, a Word document and a code file are open, a restart, three tabs come back, TabKeeper returns the tabs and then the documents (two alerts, as in the app). It is drawn by `film.js`, not a video file: `draw(t)` paints any moment, so pausing and skipping need nothing extra, and text stays sharp on every screen. It looks like old film until the tabs come back, and clean after that. The page below matches the clean part, which is why it doesn't share the app's colors.

- **Visitors stay in control.** Pause, skip and replay are always there, and so is the download button. Sound is off until someone turns it on, because browsers require a click. The film waits while it is scrolled out of view. At the end the page scrolls down once, unless the visitor scrolled or did anything in the last second. With reduced motion it starts on the last picture and never scrolls by itself.
- **Light and dark.** The page follows the system. The button in the menu overrides it, and the choice is kept in the visitor's browser (`localStorage`), nowhere else. Dark uses the app's colors. The film's old part looks the same in both; it turns clean into whichever theme is on. `theme.js` runs before the first paint, so the page doesn't flash.
- **Movement answers the visitor.** The new theme spreads from its button, the lost tabs of the demo return one by one, the light setup tab slides to the one picked, and buttons give a little when pressed. Everything but the theme takes about a third of a second or less, can be interrupted, and is off with reduced motion. Nothing moves on scroll.
- **No outside requests**, as before: fonts, music and pictures are in `website/assets`. The content security policy allows only the site itself, so there are no inline styles or `data:` images.
- **Music.** Rendered by `scripts/website/score.py` from recordings of the Salamander Grand Piano (Alexander Holm) and the cello and violin of tonejs-instruments, all CC BY 3.0. The footer has to keep the credit. The recordings are not in this repository.
- **Landscape.** Generated by `scripts/website/landscape.py`; it is not a photograph.
- **Hosting.** Skipping with sound on works best on a server that supports range requests, as nearly every static host does.

### D58. Installers live in GitHub releases, built from a tag

Up to 0.2.0 the macOS installer was committed under `releases/`, and Windows and Linux builds were only CI artifacts, which need a GitHub account to download. From 0.3.0, pushing a tag runs `release.yml`: it checks that the tag matches the version in the code, builds on all three systems, and creates a **draft** release. A person publishes it, so nothing reaches users without a look. `releases/v<version>/` keeps the notes only. The older installers stay where they are, because links point to them.

### D59. An editor window comes back as it was, project included

Each editor snapshot also keeps the project's address (its folder or workspace file), the split layout, and for each file its column, place, pin, cursor and first visible line. "Bring them back" opens the project first if its window isn't there, waits for that window's extension to connect, and then puts the files back.

- **Who does what.** The app opens the folder with the editor's own program, checked like any editor path (D48). The extension does the rest, because only it can place files and cursors.
- **Cursor.** VS Code reports it only for files that are showing, so the extension notes it as it changes and keeps the last 500 in the workspace's own storage. Moving the cursor doesn't make a new snapshot; the newest one is updated.
- **A project that didn't come back.** A closed window can't say so. When a window of the same install starts a new session, the others get 80 seconds. One that went silent together with the editor and hasn't returned is recorded as closed, and the usual recovery offers it. Windows closed earlier are left alone (`server::projects`).
- **Windows in use.** The split only ever grows, and the file in front stays in front.
- **Old versions.** TabKeeper 0.3.0 refuses fields it doesn't know. The extension then sends the snapshot without them, and tries again when the app restarts.
- **Limits.** Several folders without a workspace file, and remote projects, can't be opened from outside the editor; their files still come back when the window is open. Unsaved text, terminals and debugging sessions are not recorded.
- **Export.** The project's address isn't exported or imported, like `app_id`: a file from elsewhere shouldn't choose what gets opened.

### D60. A browser tab comes back through the browser's own undo when it can

`sessions.restore` brings back a closed tab with its scroll position and history, also after a browser restart, and the extension already had the `sessions` permission for the recently closed list. Reading scroll positions ourselves would need a script in every page and the "read and change all your data on all websites" permission, which is too much for this app. So the extension looks up each address in the browser's list first and only opens the plain address when it isn't there. The list holds about 25 closed tabs or windows, so older history comes back without scroll.

- **Which window.** The app compares the old snapshot with the current one and pairs each old window with the open window that shares the most tabs. Tabs of a window with no pair get a new window at its old place. Before this, everything went to the last focused window.
- **Whole windows.** When every tab of a missing window is asked for and the browser remembers a closed window with exactly those addresses, the window is undone as a whole. Undone one by one, Chrome puts each tab in another open window first; moving it to a monitor with a different pixel density then halved some scroll positions (seen on a MacBook with a 1x monitor). Tabs going back to a window that is still open can still hit this.
- **Place.** Each snapshot keeps its windows' bounds. Moving a window doesn't make a new snapshot; the newest one is updated at the next heartbeat. If the browser refuses the place (a monitor that is gone), the window opens where the browser likes.
- **Firefox after a restart.** Windows from before the restart are in Firefox's own "previous session", which extensions can't read or restore. They come back in place, but most pages open at the top. Firefox also loads background tabs only when they are clicked.
- **Limits.** Full-screen Split View, desktops (Spaces) and window stacking order can't be set from an extension. Browsers read without the extension on Windows still open tabs in one window (macOS: D51). Bounds aren't exported.
- **Database.** `snapshot.window_bounds` is added outside the numbered migrations: it is optional and 0.4.1 ignores it, so going back to 0.4.1 still opens the history.
- **Firefox.** Its default policy for MV3 extensions upgrades `ws://127.0.0.1` to `wss://`, so the live channel never opened and every restore fell back to plain links. The Firefox manifest sets its own policy without the upgrade; scripts are still limited to the extension's own files.

## Platform

### D16. Linux tray is a menu, not a popover

On Linux, Tauri's tray uses libappindicator, which does not deliver click events or icon positions. The tray popover is therefore macOS and Windows only; Linux gets a tray menu (status, snapshot now, pause, open, quit) and the main window.

### D17. Global shortcuts do not work on Wayland

The global-shortcut plugin relies on X11 key grabs. Under Wayland it does nothing; the in-app shortcuts still work. Documented in the README.

### D18. Data directory is computed by us, not by Tauri's `app_data_dir`

Tauri's `app_data_dir` is based on the bundle identifier (`dev.tabkeeper.desktop`, D54). The spec wants `TabKeeper` / `tabkeeper`. `core::paths::data_dir()` computes it from `HOME`, `APPDATA` and `XDG_DATA_HOME` with no extra crate. On Unix the directory is created with mode `0700` and the database file with `0600`.

## Dependencies beyond the spec's list

| Dependency | Where | Why |
| --- | --- | --- |
| `sha2` | Rust | Content hash and token hash must be stable across Rust versions; `std`'s `DefaultHasher` is not. |
| `rand` | Rust | Pairing codes and tokens from the OS CSPRNG. |
| `url` | Rust | URL parsing for normalization. Hand-rolled parsing of hosts, ports and IDNs is a bug farm. |
| `thiserror` | Rust | Error enums without boilerplate. |
| `regex` (default features off, std + perf + unicode-case/perl) | Rust | `re:` exclusion patterns with guaranteed linear-time matching (D21). |
| `tower` (util only) | Rust dev | `ServiceExt::oneshot` to drive the axum router in tests without opening a socket. |
| `jsonschema` (no default features) | Rust dev | Validates Rust-serialized messages against the shared schema (D11). |
| `tempfile` | Rust dev | Throwaway databases in tests. |
| `ajv`, `ajv-formats` | TS dev | Schema validation of fixtures (D11). |
| `tokio-tungstenite`, `futures-util` | Rust dev | WebSocket client for the recovery integration test (the spec lists tokio-tungstenite; axum's `ws` feature uses it on the server side). |
| `tauri-plugin-notification` | Rust | Native recovery notification (in the spec's plugin list). |
| `@fontsource-variable/archivo` | UI | The app's typeface, bundled from npm (the spec forbids a CDN). One variable file replaces Inter and JetBrains Mono (D55). |
| `tailwindcss`, `postcss`, `autoprefixer` | UI dev | Tailwind 3 build (in the spec). |
| `framer-motion`, `zustand`, `cmdk`, `@tanstack/react-virtual`, `@radix-ui/react-{dialog,context-menu,switch}`, `lucide-react` | UI | All in the spec's UI stack. |
| `objc2`, `objc2-foundation`, `objc2-app-kit` (macOS only) | Rust | Running apps via NSWorkspace (D34); the notch and the island window (D56). |
| `macos-private-api` (feature of `tauri`) | Rust | Transparent window for the island (D56). |
| `windows-sys` (Windows only), `sysinfo` (Windows and Linux) | Rust | Visible-window enumeration and process details (D34). In the spec's list (`sysinfo`). |
| `tauri-plugin-{single-instance,window-state,autostart,global-shortcut,dialog}` | Rust | In the spec's plugin list. |
| `@playwright/test` | extension dev | End-to-end test: built extension in Chromium against the headless server. Also needed for the Phase 4 screenshot pass. |
| `wxt` | extension | Spec asks for a WXT project. |
| `vitest`, `typescript`, `eslint` (+ `typescript-eslint`) | TS dev | Tests, type-check, lint. |
| `@types/vscode` | editor extension dev | Types for the VS Code API (D44). |
| `esbuild` | editor extension dev | Bundles the extension and `packages/client` into one file, as VS Code expects. |
| (none) | macOS browsers without the extension | `osascript` is part of macOS (D51). |
| (none) | Windows browsers without the extension | Session files are read with `std`; the LZ4 decoder is ours (D52). |
| (none) | Windows documents from window titles | Shortcut parsing is ours; `GetWindowTextW` is in `windows-sys`'s existing feature (D53). |
| `@vscode/vsce` | editor extension dev | Packages the `.vsix`. Build-time only; nothing from it ships. |

## Versions

React 18.3 and Tailwind 3.4 as the spec asks, even though newer majors exist. TypeScript 5.9 rather than 7.x, because the lint toolchain does not support 7 yet. Tauri 2.12 (3.0 is alpha).
