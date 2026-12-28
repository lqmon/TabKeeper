# Security

TabKeeper stores your browsing history. Treat a security problem in it as a privacy problem for every user.

## Reporting a vulnerability

Please do not open a public issue for a vulnerability. Use GitHub's private vulnerability reporting for this repository (Security → Report a vulnerability). Include the version, OS, browser, and steps to reproduce. You can expect an acknowledgement within a week; fixes are released as soon as they are ready, and reporters are credited unless they ask not to be.

Supported versions: the latest release only.

## What TabKeeper protects, and from whom

**Assets:** your tab history (URLs, titles, favicons), the files you had open in editors and other apps, the apps you ran, and the ability to make TabKeeper open URLs or files or start programs on your machine.

**In scope:**

- **Web pages** you visit, including malicious ones. They must not be able to read history, talk to the local server, or make TabKeeper open or run anything.
- **Other users and their processes on the same machine** (multi-user computers). They must not be able to read your history or receive it by impersonating the app.
- **Files you import** (someone else's export). Importing must not let a file choose a program to run or an address that runs code.
- **Your network.** TabKeeper makes no outbound requests, so there is nothing on the network to attack.

**Out of scope:** malware already running as your user account (it can read the database file, the browser profile and the extension's storage directly), a compromised browser, and physical access to an unlocked machine. Full-disk encryption is the recommended protection for data at rest; optional database encryption is planned.

## How the design defends these

| Boundary | Defense | Where it is tested |
| --- | --- | --- |
| Web page → local server | Server binds 127.0.0.1 only; `Host` must be the loopback address and port (DNS rebinding); a present `Origin` must be an extension origin (pages always send one); all data routes need a 256-bit token | `server::tests`, extension e2e "rejects requests from a web page origin" |
| Local process → server | Pairing code shown only in the app UI, single-use, 5-minute lifetime, replaced after 5 wrong tries, rate limited; only a SHA-256 of each token is stored | `server::pairing` tests, `server::tests` |
| Local process → extension (port squatting) | After pairing, the extension only talks to a port that proves knowledge of a key it got at pairing (HMAC-SHA256 over a fresh nonce) | `transport.test.ts`, extension e2e "a program squatting on the port never gets the token or tabs" |
| Stored or imported data → OS | The OS fallback opens only `http`/`https` URLs, never through a shell; recorded apps are never imported; Windows refuses network (UNC) program paths | `platform` and `db::transfer` tests |
| Stored data → documents and editors | A document reopens only if it exists, is a regular file and isn't a program or script, and only in the app that had it, never a terminal, script runner or installer. Editor files open only through the editor's own program. Which app opens a document (`tab.app_id`) is set only by the app's own sampler: stripped from extension pushes, never exported or imported. | `core::documents` tests, `tests/sources_flow.rs`, `server::tests` |
| App → browsers (macOS, opt-in) | Apple Events only to browsers turned on in Settings and already running (never launched); a fixed script with the bundle id as an argument; reads addresses and titles only; macOS asks for the Automation permission per browser | `core::native_browsers` tests, `tests/sources_flow.rs` |
| Editor extension → server | Same pairing and token; an install may write only as itself or its own windows (`<install>-w…`); it can't claim the "This computer" source | `server::tests` (`sub_clients_are_only_the_installs_own_windows`, `editor_windows_write_as_sub_clients_and_cannot_forge_app_documents`) |
| Stored or imported data → browser | The extension reopens only known-safe schemes (no `javascript:`, `data:`, `blob:`) | `reopen.test.ts` |
| Data → UI | React escapes all text; links are only rendered for `http(s)` URLs; CSP `script-src 'self'`, `connect-src` IPC only | `scripts/check-privacy.mjs` |
| App → network | No HTTP client in the build for any desktop OS, no network API in the UI, both extensions limited to 127.0.0.1, no updater, no telemetry | `scripts/check-privacy.mjs` (every CI run) |
| Logs | No URLs, titles or domains at info level and above | `scripts/check-privacy.mjs`, extension e2e log check |
| Files at rest | Data directory `0700`, database and export files `0600` (macOS, Linux); `%APPDATA%` ACLs on Windows | `core::paths` tests |

## Security review, November 2026 (v0.1)

A review of the whole codebase before the first open-source release. All findings below are fixed in the same change that added this file.

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| H1 | High | The OS fallback for reopening tabs accepted `file:` URLs. On Windows `url.dll,FileProtocolHandler` runs an `.exe` it is given, and macOS `open` without `-a` launches `.app` and `.command` files, so a crafted export file plus "Restore" (with the extension disconnected) could start a program, including one on a network share. | Only `http`/`https` URLs are handed to the OS (`platform::is_launchable`). |
| H2 | High | Import brought in recorded apps, whose paths are executed by "Launch". A crafted export could make a button labelled "Notes" run any program, including `\\server\share\x.exe` on Windows. | Import skips recorded apps; Windows launch refuses UNC paths. |
| M1 | Medium | Server impersonation: any local process (including another user's) could bind the port range while TabKeeper was not running. The extension trusted the first port answering `{"app":"tabkeeper"}` and sent it the token and every tab. | Pairing gives the extension a server key; `/v1/hello?nonce=` returns an HMAC proof; the extension ignores ports that cannot prove the key. |
| M2 | Medium | On Firefox the extension fetched the page-supplied `favIconUrl` with its own privileges, including its host permission for 127.0.0.1, so a page could make the extension send GET requests to local services. | Only `data:` icons and `https` icons on public host names are fetched. |
| L1 | Low | Tab cards put any stored URL in `href`. A `javascript:` URL from an import was blocked only by the CSP. | `href` only for `http(s)`. |
| L2 | Low | The extension's reopen accepted any scheme from the app (for example `data:` pages from an imported file). | Scheme allowlist in `reopen.ts`. |
| L3 | Low | Export files were created with default permissions and narrowed afterwards. | Created with mode `0600`. |

### Known residual risks

- **Pairing is trust-on-first-use.** If another program already squats the port at the moment you pair, it can accept the code, and the extension will trust it from then on. Signs: the app never shows "Extension connected" and no snapshots appear. Pair while TabKeeper is running, and re-pair if in doubt.
- **Local denial of service.** A local process can flood the server (global rate limit) or hold unauthenticated WebSocket connections open for up to 5 seconds each, slowing the extension down. It cannot read or change data.
- **A paired extension is fully trusted** to report your tabs. A malicious extension that obtained a token could write fake history; it could not read anything back except settings and pause state.
- **Firefox favicons** for `https` sites may still be fetched from the site when Firefox's cache misses (README, Known limitations).
- The database is not encrypted; anything running as your user account can read it.
- **macOS Accessibility permission** (only if you turn on document tracking and allow it). It lets TabKeeper read window attributes of other apps; TabKeeper reads only each window's document path and title, with a 250 ms timeout per app, and never sends input. The permission is broader than that use. You can revoke it in System Settings › Privacy & Security › Accessibility, and TabKeeper keeps working without documents.
- **macOS Automation permission** (only for browsers you turn on under "Browsers without the extension"). It allows sending Apple Events to that browser, which in general can do more than read tabs. TabKeeper uses two fixed scripts: one reads tabs, and one, only when you ask for tabs back, opens web pages in their windows. Neither closes anything or reads page content. Revoke it in System Settings › Privacy & Security › Automation.
- **Document paths are history too.** File names can be sensitive. They get the same protection as URLs: stored locally, not logged, covered by exclusion patterns and per-source retention.
