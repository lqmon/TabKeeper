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

## Platform

### D16. Linux tray is a menu, not a popover

On Linux, Tauri's tray uses libappindicator, which does not deliver click events or icon positions. The tray popover is therefore macOS and Windows only; Linux gets a tray menu (status, snapshot now, pause, open, quit) and the main window.

### D17. Global shortcuts do not work on Wayland

The global-shortcut plugin relies on X11 key grabs. Under Wayland it does nothing; the in-app shortcuts still work. Documented in the README.

### D18. Data directory is computed by us, not by Tauri's `app_data_dir`

Tauri's `app_data_dir` is based on the bundle identifier (`dev.tabkeeper.app`). The spec wants `TabKeeper` / `tabkeeper`. `core::paths::data_dir()` computes it from `HOME`, `APPDATA` and `XDG_DATA_HOME` with no extra crate. On Unix the directory is created with mode `0700` and the database file with `0600`.

## Dependencies beyond the spec's list

| Dependency | Where | Why |
| --- | --- | --- |
| `sha2` | Rust | Content hash and token hash must be stable across Rust versions; `std`'s `DefaultHasher` is not. |
| `rand` | Rust | Pairing codes and tokens from the OS CSPRNG. |
| `url` | Rust | URL parsing for normalization. Hand-rolled parsing of hosts, ports and IDNs is a bug farm. |
| `thiserror` | Rust | Error enums without boilerplate. |
| `tower` (util only) | Rust dev | `ServiceExt::oneshot` to drive the axum router in tests without opening a socket. |
| `jsonschema` (no default features) | Rust dev | Validates Rust-serialized messages against the shared schema (D11). |
| `tempfile` | Rust dev | Throwaway databases in tests. |
| `ajv`, `ajv-formats` | TS dev | Schema validation of fixtures (D11). |
| `wxt` | extension | Spec asks for a WXT project. |
| `vitest`, `typescript`, `eslint` (+ `typescript-eslint`) | TS dev | Tests, type-check, lint. |

## Versions

React 18.3 and Tailwind 3.4 as the spec asks, even though newer majors exist. TypeScript 5.9 rather than 7.x, because the lint toolchain does not support 7 yet. Tauri 2.12 (3.0 is alpha).
