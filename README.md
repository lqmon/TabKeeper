# TabKeeper

Get back what a restart closed: browser tabs, code, documents and the apps themselves.

TabKeeper keeps a local history of what you have open, so you can get it back after a crash, an accidental quit, a reboot, or a restore that comes back half empty. You choose how long each kind is remembered.

| | Works with | What comes back |
| --- | --- | --- |
| **Browsers** | Safari, Chrome, Edge, Brave, Arc, Vivaldi, Opera, Firefox | Tabs and windows |
| **Code editors** | VS Code, Cursor, Windsurf, VSCodium | The project, its open files in the same split, and your place in them |
| **Documents** | Word, Pages, Preview, Photoshop and other apps that show a file in their window | Each file, in the app that had it |
| **Other apps** | Anything that was running | The app itself, not what was open inside it |

How much it can see depends on your system: [browsers](#supported-browsers), [editors and apps](#supported-editors-and-apps).

For example, say you have 7 tabs open and close the browser by mistake. You reopen it and only 3 tabs return, the rest are blank or broken. TabKeeper compares what the browser restored with the last snapshot it took before the browser closed, shows you the 4 missing tabs, and reopens them with one click.

The same works for an editor that reopens with fewer files, and for documents that didn't come back after a reboot: they reopen in the app that had them.

Runs on Windows, macOS and Linux. Everything stays on your machine.

## Download

| Your computer | File |
| --- | --- |
| **macOS** 11 or newer, Apple Silicon or Intel | [TabKeeper_0.5.0_universal.dmg](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_universal.dmg) |
| **Windows** 10 or 11 | [TabKeeper_0.5.0_x64-setup.exe](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_x64-setup.exe) ([.msi](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_x64_en-US.msi) for managed computers) |
| **Debian, Ubuntu, Mint** | [TabKeeper_0.5.0_amd64.deb](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_amd64.deb) |
| **Other Linux** | [TabKeeper_0.5.0_amd64.AppImage](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_amd64.AppImage) |

Browser and editor extensions, checksums and older versions are on the [releases page](https://github.com/lqmon/TabKeeper/releases). The installers aren't signed yet, so your computer warns you the first time: [what to do](#get-started). More on the [website](https://lqmon.github.io/TabKeeper/).

![The TabKeeper window on a Mac: each browser window is a folder of tabs, over a drawer of snapshots](docs/screenshots/timeline.jpg)
![Recovery: four tabs didn't come back](docs/screenshots/recovery.jpg)

More: [light theme](docs/screenshots/timeline-light.jpg), [after "Bring them back"](docs/screenshots/recovery-done-light.jpg), [compare](docs/screenshots/compare-light.jpg), [search](docs/screenshots/palette.jpg), [settings](docs/screenshots/settings-light.jpg), [onboarding](docs/screenshots/onboarding.jpg), [tray popover](docs/screenshots/tray.jpg), [the island](docs/screenshots/island-open.jpg) and [its alert](docs/screenshots/island-alert.jpg). These are photos of the real app on macOS, with made-up history, in front of a generated landscape.

## Status

Version 0.1 (v1) is feature-complete: tab tracking with an offline buffer, recovery after a bad restart with one-click reopening, the timeline UI with search and compare, running apps, tray, shortcuts, export/import, and installers built by CI for macOS, Windows and Linux.

Version 0.2 adds sources beyond browsers: an editor extension for VS Code and its forks, a "This computer" source for documents open in other apps, and a "remember for" setting per source.

Version 0.3 adds Windows and Linux installers, a new look, the island, and reading most browsers without the extension on macOS and Windows.

Version 0.4 reopens code editors the way they were: the project folder, its files in the same split, and your place in each.

Version 0.5 puts browser tabs back in the windows they came from, in the same place on the screen and, where the browser still remembers it, at the same scroll position.

What has been verified, and how:

| Area | Verified by |
| --- | --- |
| Protocol, storage, recovery engine, retention, exclusions, export/import | Rust and TypeScript unit and integration tests (`pnpm test`), on macOS locally and on all three OSes in CI |
| The 7-tabs-close-the-browser-3-come-back scenario | An end-to-end test that pairs the real extension in Chromium, restarts the browser profile with 3 of 7 tabs, and reopens the missing 4 through the extension |
| UI in both themes, small windows, 150% scale, reduced motion | Playwright screenshot pass on the web harness |
| No outbound network, loopback only, no URLs in logs | `pnpm check:privacy` (static) and an end-to-end log check |
| macOS installer | Built locally with `pnpm build`; the app inside the `.dmg` starts, migrates its database and serves the extension |
| README commands from a fresh clone | `pnpm install`, `pnpm build:ext`, `pnpm package:editor`, `pnpm test` and `pnpm lint` run in a new clone on macOS (December 2026, all passing). The `.dmg`, extension zips and `.vsix` in `releases/v0.2.0` match `SHA256SUMS`, and the `.dmg` holds a universal app (arm64 and x86_64) for macOS 11+. Every link and section link in this README and on the website resolves. Earlier, one browser e2e run in a fresh clone had a single failure that did not happen again in 5 later runs; CI retries a failed browser test once and reports it as flaky |
| Windows and Linux installers | Built by CI only; Windows and Linux app adapters type-checked from macOS and built by CI, not run on real hardware yet |
| Editor extension | Unit tests, and an end-to-end test that loads the bundled extension with a stand-in `vscode` module against the real server: pair, restart with 3 of 5 files, recovery named "Visual Studio Code · api", reopen over the live channel (`pnpm --filter tabkeeper-vscode test:e2e`). Restoring a whole project (folder, split, order, pin, cursors, scroll) was run in a real VS Code 1.149 on macOS, with a throwaway profile. Not yet run in Cursor, Windsurf or VSCodium, or on Windows or Linux |
| This computer (documents) | Integration tests with a fake OS adapter: a reboot that loses 3 documents raises a recovery, they reopen in their own apps, and a script recorded in Terminal is refused (`tests/sources_flow.rs`). The macOS Accessibility reader compiles and reports its permission state correctly, but has not yet read real windows (it needs the permission, which is yours to grant); Windows and Linux readers are type-checked only. Windows title matching: unit tests for shortcut (`.lnk`) parsing, including Unicode and network targets, and for matching titles from Excel, Word, Notepad, Acrobat and Outlook, with browsers skipped |
| Per-source retention | Rust unit tests for the planner, and the live preview in the web harness |
| Windows browsers without the extension | Parsers tested against a real Chromium 147 session file (three local pages, read back in order with the right active tab) and a Firefox `recovery.jsonlz4` compressed with the real `lz4` tool; hand-built files cover closed tabs and windows, back/forward, pruned history, pinned tabs, app windows, a half-written command, the backup copy and files from a previous run. The Windows-only process code type-checked against the Windows target. Not run on Windows yet |
| macOS browsers without the extension | Unit tests for the script's answers; an integration test where Safari quits and relaunches with 3 of 7 tabs and the missing ones reopen in Safari (`tests/sources_flow.rs`). By hand on macOS with a debug build: Safari and Chrome read with the permission granted (5 and 4 tabs); Chrome quit and reopened empty, the recovery named the 4 missing tabs, and the 3 chosen reopened in Chrome. The script that puts tabs back in their own windows ran in Safari and in Chrome 159. Edge, Brave, Arc and Vivaldi not tried yet |
| Reopening a launched browser's tabs | The tab picker run in the web harness (4 of 8 ticked, exactly those 4 opened). Not yet tried in the desktop app |
| Firefox extension | By hand with Firefox 162 on macOS (empty profile, two monitors): three windows, restarted with one of six tabs. The rest came back through the extension with the same windows, places and tab order. A window closed while Firefox was running also kept its scroll positions |
| Edge, Brave, Arc, Opera; tray clicks; global shortcuts; open at login | Not yet tested by hand; see the [manual test checklist](#manual-test-checklist) |

## How it works

```
  Browser                                   Your computer
 ┌───────────────────┐   127.0.0.1 only   ┌──────────────────────────────┐
 │ TabKeeper         │ ─────────────────► │ TabKeeper desktop app        │
 │ extension         │   token-authed     │  - local server              │
 │ (reads your tabs) │ ◄───────────────── │  - SQLite history            │
 └───────────────────┘   "reopen these"   │  - recovery engine           │
                                          │  - tray icon + UI            │
                                          └──────────────────────────────┘
```

- The **browser extension** reads your browser tabs. On macOS the app can instead read Safari and Chromium browsers itself, with your permission, so no extension is needed for them. It sends a snapshot whenever your tabs change and on a regular heartbeat. If the desktop app isn't running, it keeps the last few snapshots and sends them later.
- The **desktop app** stores snapshots in a local SQLite database, notices when a browser session ends and a new one starts, and compares the two.
- The **editor extension** reads the editor tabs of each VS Code (or Cursor, Windsurf, VSCodium) window and sends them the same way.
- **This computer**: the app itself checks which documents your other apps have open (on macOS, with your permission).
- If tabs, files or documents are missing or broken after a restart, you get a notification and a review screen. Nothing reopens until you click.

## Supported browsers

| Browser | Status |
| --- | --- |
| Chrome, Edge, Brave, Arc, Opera | Supported (Chromium extension) |
| Firefox | Supported |
| Safari | macOS, without an extension (below) |

**Without the extension, on macOS and Windows.** On macOS, Safari, Chrome, Edge, Brave, Arc and Vivaldi are asked for their tabs over Apple Events; macOS asks once per browser whether TabKeeper may control it. On Windows, Chrome, Edge, Brave, Vivaldi, Opera and Firefox are read from the session files they keep on disk, with no prompt. Either way nothing has to be installed in the browser: turn each one on in Settings › Browsers without the extension. TabKeeper only reads tab addresses and titles, every 15 seconds while the browser is open, and never launches a browser. Recovery after the browser restarts works as with the extension; missing tabs reopen in the same browser. On macOS they go back to their original windows, without scroll position, pins or groups; on Windows they open in one window. If a browser has the extension too, the extension is used. Firefox on macOS, and every browser on Linux, still need the extension; the options are written up in [`docs/no-extension-options.md`](docs/no-extension-options.md).

## Supported editors and apps

| Source | How | Reopens |
| --- | --- | --- |
| VS Code, VS Code Insiders, Cursor, Windsurf, VSCodium | Editor extension (`editor-extension/`, a `.vsix`). One history per window/project | Files in the running editor through the extension; if it isn't connected, through the editor's own program. Untitled (unsaved, never named) buffers are not recorded |
| Documents in other apps, macOS | The app reads each window's document with the Accessibility API. Needs the Accessibility permission once (Settings shows the prompt) | In the app that had them: Preview, Pages, Word, Photoshop… anything that shows a document in its window |
| Documents in other apps, Windows | Files passed to an app when it started, and files whose name is in a window title and in Windows' Recent items | Same |
| Documents in other apps, Linux | Files passed to an app when it started (double-clicked, "Open with") | Same. Files opened later from inside an app are not seen |
| JetBrains IDEs, Office internals, terminals | Not supported. JetBrains needs its own plugin; terminals and script runners are never used to reopen anything | |

## Get started

There are three ways to get TabKeeper. The [website](https://lqmon.github.io/TabKeeper/) (`website/` in this repo) has the same steps with a picker for your OS.

| Way | For | What you get |
| --- | --- | --- |
| [A. macOS](#a-macos) | Macs | The app, ready to run |
| [B. Windows and Linux](#b-windows-and-linux) | Windows, Linux | An installer |
| [C. Build from source](#c-build-from-source-git-clone) | Developers, newest features | Everything on `main`, including changes not released yet |

Store listings (Chrome Web Store, Firefox Add-ons, VS Code Marketplace, Open VSX, Homebrew, winget) are [not published yet](#app-stores-and-package-managers).

After installing, [connect your browsers](#connect-your-browsers), and if you like, [your editor](#connect-your-editor-vs-code-cursor-windsurf-vscodium).

### A. macOS

Needs macOS 11 or newer, Apple Silicon or Intel (one universal file).

1. Download the `.dmg` from [the table above](#download).
2. Optional, check it. Download `SHA256SUMS` from the [releases page](https://github.com/lqmon/TabKeeper/releases/latest) too, and in Terminal, in the folder with both files:
   ```bash
   shasum -a 256 -c SHA256SUMS --ignore-missing
   ```
   It should print `OK` after the file name.
3. Open the `.dmg` and drag TabKeeper into Applications.
4. The build isn't signed with an Apple Developer ID, so the first time: right-click TabKeeper in Applications, choose **Open**, then **Open** again. After that it opens normally.
5. TabKeeper opens with a first-run screen and a pairing code, and adds an icon to the menu bar. Continue with [Connect your browsers](#connect-your-browsers).

Upgrading: quit TabKeeper from its menu bar icon, then replace the app in Applications. Your history is kept.

### B. Windows and Linux

1. Download the file for your system from [the table above](#download).
2. Install it:
   - Windows: run the installer. It's unsigned, so SmartScreen may warn: choose **More info** → **Run anyway**. The installer downloads the WebView2 runtime if it is missing (Windows 10 and 11 usually have it); the app itself never goes online.
   - Debian, Ubuntu, Mint: `sudo apt install ./TabKeeper_0.5.0_amd64.deb`
   - Other Linux: `chmod +x TabKeeper_0.5.0_amd64.AppImage` and run it.
3. Start TabKeeper, then [connect your browsers](#connect-your-browsers). On Windows, Chrome, Edge, Brave, Vivaldi, Opera and Firefox can be read without the extension; on Linux every browser needs it.

The Windows and Linux versions pass their automated tests, but haven't been used on real Windows or Linux hardware yet (see [Status](#status)). Please [report what you find](https://github.com/lqmon/TabKeeper/issues).

### C. Build from source (git clone)

Runs on macOS, Windows and Linux. You need the [prerequisites](#prerequisites) first (Node.js, pnpm, Rust, and your OS's Tauri dependencies). Then:

```bash
git clone https://github.com/lqmon/TabKeeper.git tabkeeper
cd tabkeeper
pnpm install
pnpm build:ext   # the browser extension, into extension/.output/
pnpm dev         # starts the app (first run compiles Rust, a few minutes)
```

`pnpm dev` runs a development build. To build an installer for your machine instead:

```bash
pnpm build       # macOS: pnpm build:mac for one universal app
```

The installer lands in `apps/desktop/src-tauri/target/release/bundle/` (on macOS, `pnpm build:mac` puts it in `target/universal-apple-darwin/release/bundle/dmg/`). More in [Run from source](#run-from-source).

### App stores and package managers

Nothing is published to a store or package manager yet:

| Where | For | Status |
| --- | --- | --- |
| Chrome Web Store | Chrome, Edge, Brave, Arc, Opera extension | Not published |
| Firefox Add-ons (addons.mozilla.org) | Firefox extension (permanent install) | Not published; each release has the source zip the review asks for |
| VS Code Marketplace, Open VSX | Editor extension | Not published |
| Homebrew cask, winget, Flathub | Desktop app | Not published |

Until then, use the files on the [releases page](https://github.com/lqmon/TabKeeper/releases) or build from source. These steps will be updated when a listing goes live.

## Connect your browsers

Pick one per browser:

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Safari | Without the extension | Not available | Not available |
| Chrome, Edge, Brave, Vivaldi | Either | Either | Extension |
| Arc | Either | Extension | Not available |
| Opera | Extension | Either | Extension |
| Firefox | Extension | Either | Extension |

The extension restores tabs into their original windows, in the same place on the screen, with pins and tab groups. A tab the browser itself still remembers closing also keeps its scroll position and history; after a restart, Firefox no longer remembers most of them, so those open at the top of the page. Without the extension, nothing is installed in the browser. On macOS missing tabs still go back to their own windows, but without scroll position, pins or groups; on Windows they open in one window.

### Without the extension (macOS)

1. Open TabKeeper's Settings (⌘,) › **Browsers without the extension**.
2. Turn on each browser you use: Safari, Chrome, Edge, Brave, Arc or Vivaldi.
3. macOS asks "TabKeeper wants to control *browser*". Click **Allow**. (Changed your mind? System Settings › Privacy & Security › Automation.)
4. Within 15 seconds the row says it's reading your tabs, and the browser appears under **Sources** in the sidebar.

TabKeeper only reads tab addresses and titles, every 15 seconds while the browser is open, and never starts a browser. If a browser also has the extension connected, the extension is used instead.

Updating from 0.2.0 or earlier: macOS asks once more for each browser and for notifications, because the app's identifier changed (it used to end in `.app`, which made macOS 27 warn that TabKeeper "will not open in macOS 28").

### Without the extension (Windows)

1. Open TabKeeper's Settings (Ctrl+,) › **Browsers without the extension**.
2. Turn on each browser you use: Chrome, Edge, Brave, Vivaldi, Opera or Firefox.
3. Within 15 seconds the row says it's reading your tabs, and the browser appears under **Sources** in the sidebar.

Nothing is asked and nothing is sent to the browser: TabKeeper reads the files the browser itself keeps to restore your session (`Sessions\Session_*` in a Chrome-based browser's profile, `sessionstore-backups\recovery.jsonlz4` in Firefox's). Browsers write those files every few seconds, so a tab opened a moment ago may not be seen yet, and Chrome-based browsers sometimes save a tab before its title, so it shows by address until its next page. Every Chrome profile that is open is read; for Firefox, the profile used most recently.

### With the extension

**1. Get the extension files.** Either unzip `tabkeeper-extension-0.5.0-chrome.zip` (or `-firefox.zip`) from the [releases page](https://github.com/lqmon/TabKeeper/releases), or build them from source with `pnpm build:ext`, which writes `extension/.output/chrome-mv3` and `extension/.output/firefox-mv3`. On macOS, `.output` is a hidden folder: in a file picker press ⌘⇧. to show hidden folders, or ⌘⇧G and paste the path.

**2. Load it.**

*Chrome, Edge, Brave, Arc, Opera, Vivaldi*
1. Open `chrome://extensions` (`edge://extensions` in Edge).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder, or `extension/.output/chrome-mv3`.

*Firefox* (115 or newer)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and pick `tabkeeper-extension-0.5.0-firefox.zip` itself, or `extension/.output/firefox-mv3/manifest.json`.
3. Open the TabKeeper popup. If it shows "Allow access to 127.0.0.1", click it: Firefox may not grant an MV3 extension's host permissions at install time.
4. Temporary add-ons are removed when Firefox closes. A permanent install needs a signed build from Firefox Add-ons, which isn't published yet.

**3. Pair it.**
1. TabKeeper shows a short pairing code on its first-run screen. Later, use Settings › Browsers and editors › **Pair a browser or editor…** to see it again.
2. Click the TabKeeper icon in the browser toolbar and enter the code.
3. The popup and the app both say "Connected". You do this once per browser.

## Connect your editor (VS Code, Cursor, Windsurf, VSCodium)

1. Get `tabkeeper-vscode-0.5.0.vsix` from the [releases page](https://github.com/lqmon/TabKeeper/releases), or build it with `pnpm package:editor` (writes `editor-extension/dist/tabkeeper-vscode.vsix`).
2. In the editor: Extensions view → `…` menu → **Install from VSIX…** → pick the file. Or from a terminal:
   ```bash
   code --install-extension tabkeeper-vscode-0.5.0.vsix
   ```
   (`cursor`, `windsurf` or `codium` for the forks).
3. Command palette → **TabKeeper: Pair with the TabKeeper app** → enter the code from the app. Every window of that editor is covered from then on; the status bar shows a TabKeeper item until it's paired.

## Documents in other apps

On by default ("Record documents open in other apps" in Settings). On macOS it needs the Accessibility permission once: Settings › Tracking › **Open the permission prompt**, then allow TabKeeper in System Settings › Privacy & Security › Accessibility. On Windows nothing needs setting up: TabKeeper sees files an app was started with, and matches each window's title ("Budget.xlsx - Excel", "Report - Word") to the files in Windows' Recent items, which hold the full path. A file is seen if its name is in the title and it was opened recently through Explorer or an Open dialog. On Linux nothing needs setting up, but only files an app was started with are seen.

## Run from source

### Prerequisites

- Node.js 24 (or 22.18 or newer) and pnpm 9 (`npm install -g pnpm@9`; recent Node versions no longer ship `corepack`). Some scripts and tests run TypeScript files directly with Node and use `node:sqlite`, which needs these versions.
- Rust (stable), installed with [rustup](https://rustup.rs) (or `brew install rustup && rustup default stable` on macOS)
- Tauri 2 system dependencies for your OS:

**macOS**
```bash
xcode-select --install
```

**Windows**
- Microsoft C++ Build Tools (the "Desktop development with C++" workload)
- WebView2 runtime (already present on Windows 10 and 11 in most cases)

**Linux (Debian/Ubuntu)**
```bash
sudo apt update
sudo apt install build-essential curl wget file libwebkit2gtk-4.1-dev \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```
Other distros: see the Tauri 2 prerequisites page for the equivalent package names.

### Steps

```bash
git clone https://github.com/lqmon/TabKeeper.git tabkeeper
cd tabkeeper
pnpm install

# 1. Build the extension for Chrome and Firefox
pnpm build:ext

# 2. Start the desktop app in dev mode (hot reload)
pnpm dev
```

Then [connect your browsers](#connect-your-browsers): load the extension from `extension/.output/` and pair it, or on macOS or Windows turn on browsers without the extension.

To run the browser end-to-end tests and the screenshot pass, install Playwright's Chromium once:

```bash
pnpm --filter @tabkeeper/extension exec playwright install chromium
```

### Try the UI without the desktop shell

```bash
pnpm dev:web
```

This runs the interface in your browser (http://localhost:5173) against a mock backend with 60 days of fake history (a Chrome profile with 7-tab and 40-tab weeks and a few restarts, a Firefox profile, a VS Code window and This Mac's documents), so you can work on the UI without the desktop shell. Use the "Simulate bad restore" button (flask icon) to see the recovery sheet. Add `?onboarding` to the URL to start in first-run setup, `?view=tray` to see the tray popover, or `?view=island` for the island (`?view=island&notch` with a camera notch).

The same "Simulate bad restore" button appears in debug builds of the desktop app (`pnpm dev`). It records a fake Chrome restart under a client called "simulated"; reopening those tabs never opens a real browser.

### Useful commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the desktop app in development mode |
| `pnpm dev:web` | Run the UI in a browser with mock data |
| `pnpm build:ext` | Build the extension for Chrome and Firefox |
| `pnpm package:ext` | Zip the built extension for both browsers (`extension/.output/*.zip`) |
| `pnpm package:editor` | Build the editor extension and package `editor-extension/dist/tabkeeper-vscode.vsix` |
| `pnpm --filter tabkeeper-vscode test:e2e` | Load the bundled editor extension against the headless server: pair, restart with missing files, recovery, reopen over the live channel |
| `pnpm build` | Build installers for your current OS (release build, a few minutes) |
| `pnpm build:mac` | macOS: build one universal app and `.dmg` for Apple Silicon and Intel. Needs `rustup target add aarch64-apple-darwin x86_64-apple-darwin` once |
| `pnpm test` | Run all tests (TypeScript with Vitest, then Rust with `cargo test`) |
| `pnpm lint` | ESLint, `tsc`, `cargo fmt --check`, `cargo clippy -D warnings` and the privacy check |
| `pnpm check:privacy` | Fails if any network client, non-loopback address, network API in the UI, or URL/title in logs appears (see `scripts/check-privacy.mjs`) |
| `pnpm --filter @tabkeeper/desktop screenshots` | Playwright pass over every screen in both themes, a 720x520 window, 150% scale and reduced motion, and the island with and without a notch, on the web harness; fails on any console error. PNGs go to `apps/desktop/test-results/screens/` |
| `pnpm --filter @tabkeeper/extension test:e2e` | Build the Chrome extension and the headless server, load the extension into Playwright's Chromium, pair it, check snapshots land in SQLite, and run the browser-restart recovery scenario |

Installers are written to `apps/desktop/src-tauri/target/release/bundle/` (`dmg/` and `macos/` on macOS, `msi/` and `nsis/` on Windows, `deb/` and `appimage/` on Linux). The universal Mac build goes to `apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/`.

Development helpers:

- `cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example list_apps` prints the running apps TabKeeper would record on this machine.
- `cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example list_documents` prints the documents "This computer" would record. On macOS, the terminal you run it from needs the Accessibility permission.
- `node apps/desktop/scripts/render-tray-icons.mjs` re-renders the tray icons from their SVG source.
- `TABKEEPER_DATA_DIR=/some/dir pnpm dev` keeps the app's database out of your real data directory.
- `TABKEEPER_DATA_DIR=/tmp/tk cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example headless_server` runs only the loopback server (no window) and prints the pairing code, which is handy when working on the extension.
- `TABKEEPER_LOG=debug` raises the log level. Logs never include URLs or titles at the default `info` level.

## Using it

- **Timeline.** Every snapshot is a tick on the scrubber along the bottom; taller ticks changed more, red notches mark the last snapshot before a browser restart, pins mark pinned snapshots. Drag it, or use ← → to step, Shift+← → to jump a day, Home/End for first and newest. Hover a tick for a preview. Tabs show as cards grouped by window and tab group; right-click a card to open it, copy its URL or a Markdown link, pin the snapshot, or stop recording that site. Drag a card out to drop its URL elsewhere.
- **Recovery.** When a browser comes back from a restart with tabs missing or broken, you get a notification ("Chrome reopened with 3 tabs. You had 7. 4 are missing.") and the app opens a sheet listing them. Nothing reopens until you click. "Bring them back" reopens all of them, "Choose which" lets you pick, and "I already have this" removes a tab from the list (useful when a site moved to a new address). Tabs that failed to open stay in the list.
  - With the extension connected, tabs reopen in the same browser with their windows, pinned state and tab groups. A tab goes back into its old window if that window is open; a lost window opens again where it was on the screen. macOS full-screen Split View isn't recreated: those windows open as normal ones. The scroll position comes back for tabs the browser still has in its own recently closed list (about the last 25 tabs or windows). If the extension isn't connected, TabKeeper asks your OS to open the addresses in that browser instead; windows and groups are not recreated then, and only `http`/`https` addresses are opened this way (local `file:` addresses wait for the extension, for safety).
  - The app waits for the browser to finish restoring (up to 20 seconds) before comparing, so tabs that are still loading aren't reported as missing.
- **Recently closed.** Click a tab in the sidebar's "Recently closed" list to undo closing it: with the extension it comes back in its window, scrolled to where you were.
- **Compare.** Shows the snapshot selected on the scrubber against what that browser has open now. Tabs that are gone appear as dashed "ghost" cards in their old places; reopen one and it turns solid.
- **Search.** Press Ctrl+K (Cmd+K on macOS) to search every tab you've had open, across all of history.
- **Pin and note.** Pin a snapshot to keep it forever (pinned snapshots are never pruned) and add a note such as "before the trip". Deleting a snapshot can be undone for a few seconds.
- **Pause.** Pause tracking from the app header, the tray or the extension popup. Every paired browser follows.
- **Tray.** TabKeeper keeps running in the tray when you close its window, so it can notice a browser restart. On macOS and Windows, click the tray icon for a small panel (status, recent snapshots, pause, snapshot now); right-click for the menu. On Linux the tray icon has a menu only. The icon gets a dot when tabs are waiting to be brought back. Quit from the tray menu.
- **Island.** Turn on "Show the island" in Settings › Appearance for a small control at the top of the screen: around the camera notch on a Mac that has one, a small pill elsewhere. It shows that recording works and how many tabs your browser has. When tabs don't come back it grows and offers "Bring them back". Click it for recent snapshots, Snapshot now, Pause and Search; Escape or a click elsewhere closes it. "Hide the island" turns it off again. TabKeeper checks the computer it runs on: under Wayland on Linux the island can't work, so the option is greyed out and says why.
- **Sources.** The sidebar lists every source: each browser, each editor window ("Visual Studio Code · api") and "This Mac" / "This PC". Click one to see only its history. Editor files and documents show as file cards with their folder; right-click to open one again or copy its path.
- **Editors.** When an editor comes back with fewer files than it had, you get the same recovery sheet ("Visual Studio Code · api reopened with 2 files. You had 5. 3 are missing.") and "Bring them back" opens them in that editor window.
- **Projects.** If a project's window doesn't come back at all, TabKeeper says so after about a minute and a half ("Visual Studio Code · api didn't come back. It had 4 files open."). "Bring them back" opens the folder, then puts every file back in its column and order, with pinned tabs, the cursor and the scroll position. This needs version 0.4.0 or newer of both the app and the editor extension. Unsaved text and terminals aren't restored.
- **Documents.** "This computer" treats a reboot like a browser restart: documents that were open before and aren't after show up in a recovery sheet, and "Bring them back" opens each in the app that had it. Only existing, non-program files are reopened, and never in a terminal or script runner.
- **Apps.** With "Record running apps" on (default), each snapshot also notes which apps were open. Under a snapshot and in the recovery sheet you can launch apps that aren't running now. That only starts the app; its documents come back through "This computer". Launching a browser whose tabs TabKeeper has on record also shows a notification offering its old tabs: "Choose tabs…" lists them, all ticked, and opens the ones you leave ticked.
- **Shortcuts from anywhere.** Ctrl+Alt+K (⌘⌥K on macOS) opens TabKeeper with search; Ctrl+Alt+S (⌘⌥S) asks your browsers for a snapshot. Change or turn them off in Settings. They don't work under Wayland.
- **Your data.** Settings → Your data: export everything to a JSON file, import an export (duplicates are skipped; recorded apps are not imported, so a file from someone else can never choose a program to run; snapshots older than "Keep snapshots for" are deleted at the next cleanup, and the app warns you), or delete all data (asks you to type "delete").
- **Live status.** The dot in the header pulses green as snapshots arrive, turns amber when a browser has been quiet for more than two heartbeats, and red when nothing is connected.

## Settings worth knowing about

- **Retention.** Snapshots are kept for 30 days by default (up to 2000). Under "Remember per source" each browser, editor and "This computer" can have its own period, from 1 day to a year; the preview shows what would be deleted before anything is. Pinned snapshots, the newest snapshot of each source and the last one before each restart are always kept.
- **Browsers without the extension (macOS and Windows).** Per browser, off by default. See [Supported browsers](#supported-browsers).
- **Record documents open in other apps.** On by default together with "Record running apps". On macOS it needs the Accessibility permission; Settings has the button that shows the system prompt. TabKeeper only reads which file each window shows, and you can revoke the permission any time in System Settings › Privacy & Security › Accessibility.
- **Excluded domains.** Add sites you never want stored (banking, email, health). These URLs are dropped before they reach the database, along with their favicons and recently-closed entries. Excluding a site does not delete history already stored. One pattern per line:
  - `bank.com`: that domain and all its subdomains
  - `*.health.*`: a glob over the host name
  - `mail.example.com/u/*`: a glob over host and path
  - `re:token=`: a regular expression over the full URL
- **Strip query strings.** Removes everything after `?` before saving. More private, but some restored pages won't load properly without their parameters.
- **Record running apps.** Records which apps were open. Restoring an app launches it again; window layout isn't restored.
- **Open at login.** Starts TabKeeper in the tray when you log in (off by default).
- **Private windows.** Ignored by default. Turn on "Allow in private" for the extension in your browser and the matching setting in TabKeeper to include them. The extension and the app both filter them, so turning on only one of the two is not enough.
- **Snapshot interval.** How often the extension sends a heartbeat snapshot even when nothing changed (default 60 seconds, minimum 30). Tab changes are always sent within about 2 seconds.

## Privacy

- Your history is stored only on your computer. TabKeeper makes no outbound network requests, has no analytics or crash reporting, and does not check for updates. `pnpm check:privacy` enforces this in every CI run (no HTTP client in the app's dependencies on any desktop OS, no network API in the UI, the extension limited to 127.0.0.1).
- File names and paths you had open are history too, and get the same treatment as URLs: local only, never logged, covered by exclusion patterns and retention.
- The extensions talk to the app over `127.0.0.1` only, using a token created when you pair, and checks that it is really talking to the app it paired with before sending anything.
- See [`SECURITY.md`](SECURITY.md) for the threat model, the latest security review and how to report a vulnerability.
- Browsing history is sensitive. Anyone with access to your user account can read the database, so consider using full-disk encryption.
- "Delete all data" in Settings removes the database, its journal files and the favicon cache, and forgets paired browsers (they need to pair again).
- An export file contains your browsing history. It is written readable only by your user account; keep it somewhere private.

Where the data lives:

| OS | Location |
| --- | --- |
| macOS | `~/Library/Application Support/TabKeeper` |
| Windows | `%APPDATA%\TabKeeper` |
| Linux | `~/.local/share/tabkeeper` (or `$XDG_DATA_HOME/tabkeeper`) |

## Troubleshooting

**The extension says "App not running".** Start the desktop app. If it is running and you used "Delete all data", enter the pairing code the app shows. The extension keeps up to 20 snapshots in the meantime (the popup shows how many) and sends them when it connects, or when you click "Snapshot now".

**Pairing fails.** The code is shown in the app and expires after 5 minutes; 5 wrong attempts also replace it. Click "New code" in the app to get a fresh one. Make sure no other program is using ports 47653 to 47663 (the port in use is written to a file named `port` in the data directory).

**Nothing is being recorded.** Check that tracking isn't paused (tray icon), and that the tabs aren't on an excluded domain. Browser-internal pages such as `chrome://` and the new tab page are skipped by design.

**Firefox forgets the extension after a restart.** Temporary add-ons are removed when Firefox closes. This goes away once a signed build is published.

**Linux tray icon is missing.** GNOME needs the AppIndicator extension to show tray icons.

**Linux: the app list is short.** On Linux TabKeeper lists running processes that have an installed `.desktop` entry, on X11 and Wayland alike (Wayland doesn't let applications list other apps' windows). Apps without a `.desktop` file don't appear, and there is no "app in front". Browser tab history is not affected.

**The global shortcut does nothing.** Another app may already use it; pick a different one in Settings. Under Wayland, system-wide shortcuts are not available.

## Manual test checklist

Automated tests cover the logic, the UI in a browser, and end-to-end runs in Playwright's Chromium (macOS locally, Linux in CI). These need a person, a real browser and, for the last groups, each OS. Run them on the installers before a release ([`docs/release.md`](docs/release.md)). Use a throwaway profile, and run the app with `TABKEEPER_DATA_DIR=/tmp/tk pnpm dev` if you don't want to touch your real history.

**Each browser (Chrome, Edge, Brave, Arc, Opera, Firefox)**
- [ ] Load the extension, pair it with the code from the app. Popup says "Connected".
- [ ] Open 3 tabs. Within about 2 seconds the app shows a snapshot with those 3 tabs.
- [ ] Favicons show in the app for normal sites. (Playwright's Chromium does not fetch favicons, so this is not covered automatically.)
- [ ] Quit the app, open another tab, check the popup says "App not running" and "1 snapshot is saved here". Start the app, click "Snapshot now": the buffered snapshot appears.
- [ ] Pause in the popup: the app shows "Resume tracking". Resume in the app: within one heartbeat (60 s) the popup shows "Connected" again.
- [ ] Scroll down a page and close its tab: it shows under "Recently closed" in the app's sidebar. Click it there: the tab is back in its window, at the same scroll position.
- [ ] Firefox only: if the popup shows "Allow access to 127.0.0.1", click it and pairing should then work.
- [ ] Private window: with defaults, a private window's tabs never appear in the app.

**Recovery, each browser**
- [ ] Open 7 tabs (put 2 in a tab group, pin 1), wait 5 seconds, quit the browser. Start it again with session restore off (or close 4 of the restored tabs within a few seconds). Within about 20 seconds: a notification, and the app shows "4 tabs didn't come back".
- [ ] Click "Bring them back": the 4 tabs open in the same browser, the grouped ones in a group with the same name and color, the pinned one pinned. The sheet changes to "All back".
- [ ] Put two windows side by side, quit, and start again with only one of them: "Bring them back" opens the other one in its old place.
- [ ] Repeat, but turn the extension off in the browser's extensions page once the sheet appears, then click "Bring them back": the tabs open through the OS and the sheet says windows and groups were not restored.
- [ ] Turn off notifications in Settings: a restart shows only the recovery sheet and banner in the app.

**Editors (VS Code, Cursor, Windsurf, VSCodium)**
- [ ] Install the `.vsix`, pair from the command palette. The status bar item disappears and the app shows "Visual Studio Code · <folder>" under Sources within a few seconds.
- [ ] Open 5 files across two editor groups, wait 5 seconds, quit the editor. Start it again and close 3 of the restored files within a few seconds. The app shows "3 files didn't come back"; "Bring them back" opens them in that window.
- [ ] Open two projects, one with a split, a pinned tab and the cursor far down a file. Quit the editor and reopen only the other project. Within about 90 seconds the app says the first one didn't come back; "Bring them back" opens its folder with the split, order, pin, cursor and scroll as they were.
- [ ] Two windows on two folders show as two sources and don't affect each other.

**macOS browsers without the extension**
- [ ] Settings › Browsers without the extension: turn on Safari. macOS asks "TabKeeper wants to control Safari"; allow. Within 15 seconds the switch says "Reading N tabs" and "Safari" appears under Sources.
- [ ] Don't allow for another browser: the row says "Not allowed yet", and nothing is recorded for it.
- [ ] Quit Safari with 7 tabs, start it again and close 4 within a few seconds: "4 tabs didn't come back"; "Bring them back" opens them in Safari, each in the window it was in.
- [ ] With Safari quit, TabKeeper never starts it.
- [ ] Turn on Chrome while its extension is connected: the row says "Using the extension instead" and Chrome's history isn't doubled.

**Windows browsers without the extension**
- [ ] Settings › Browsers without the extension lists Chrome, Edge, Brave, Vivaldi, Opera and Firefox (no Safari or Arc). Turn on Chrome with 5 tabs open: within 15 seconds the row says "Reading 5 tabs" and "Chrome" appears under Sources, with no prompt.
- [ ] Two Chrome profiles open at once: tabs of both are read.
- [ ] Firefox: turn it on; within about 30 seconds its tabs are read. Pinned tabs show as pinned.
- [ ] Quit Chrome with 7 tabs, start it with "Continue where you left off" off: the row says "Waiting for it to save its tabs" until Chrome writes its new session, then "4 tabs didn't come back" (or 7); "Bring them back" opens them in Chrome.
- [ ] With Chrome quit, TabKeeper never starts it.

**This computer**
- [ ] macOS: turn on "Record documents", click "Open the permission prompt", allow TabKeeper in System Settings. Open a PDF in Preview and a document in Pages: within a heartbeat they appear under "This Mac".
- [ ] Reboot with them open, then close them right after login. The app shows "2 documents didn't come back"; "Bring them back" opens each in its app.
- [ ] Windows/Linux: double-click a document to open it; it appears under "This PC" / "This computer".
- [ ] Windows: in Word, File › Open a .docx that wasn't double-clicked; within a heartbeat it appears under "This PC". Same for a .txt opened from Notepad's File › Open. A page titled like a file in Chrome doesn't count as a document.
- [ ] Set "This Mac" to 1 day under "Remember per source": the preview shows only its older snapshots being deleted.

**UI in the desktop app** (the screenshot pass runs in a browser, not in the Tauri window)
- [ ] `pnpm dev` shows the timeline with real snapshots; text renders in Archivo, wide in the date and narrow in labels (no network needed).
- [ ] Right-click menu, drag a card into a text editor (drops the URL), Cmd/Ctrl+K search over your own history.
- [ ] macOS: Display settings at a scaled resolution; Windows: 125% and 150% scaling; resize to the 720x520 minimum.

**Tray, apps and system (each OS)**
- [ ] Close the window: TabKeeper keeps running in the tray; on macOS a Dock click brings it back. Quit from the tray menu exits.
- [ ] macOS/Windows: left-click the tray icon. The panel opens next to the icon (below it on macOS, above it on Windows), and closes when you click elsewhere. Right-click shows the menu. Linux: the icon shows the menu.
- [ ] Click a snapshot in the tray panel: the app opens on that snapshot.
- [ ] Island: turn it on in Settings › Appearance. It sits around the notch (or as a pill at the top center) and the area around it stays clickable. Click it, drag along the snapshots, "Open this snapshot". "Simulate bad restore" makes it grow without taking the focus; "Bring them back" fills the gaps. Plug in or unplug a second screen: within 10 seconds it is back in place.
- [ ] Linux: under Wayland "Show the island" is greyed out with the reason; in an X11 session (or with `GDK_BACKEND=x11`) it can be turned on.
- [ ] Use "Simulate bad restore" (debug build): the tray icon gets a dot; "Bring them back" clears it.
- [ ] Press ⌘⌥K / Ctrl+Alt+K with another app in front: TabKeeper comes forward with search open. ⌘⌥S / Ctrl+Alt+S: the browser sends a snapshot (pulse in the header).
- [ ] Start TabKeeper a second time: the running one comes forward and no second copy stays open.
- [ ] Turn on "Open at login", log out and in: TabKeeper starts in the tray.
- [ ] Apps: with a few apps open, a new snapshot lists them under "Apps running then". Quit one, click its Launch: it starts. Quit a browser and click its Launch: it starts, a notification offers its tabs, and "Choose tabs…" opens only the ticked ones. Linux on Wayland: only apps with a `.desktop` file appear.
- [ ] Export, delete all (type "delete"), import the export: history is back; the browser has to pair again.
- [ ] Resize and move the window, restart TabKeeper: it comes back the same size and place.

**Each OS (macOS, Windows, Linux)**
- [ ] The database is created in the location listed under Privacy, and on macOS/Linux the folder is `drwx------`.
- [ ] OS fallback opens URLs in the right browser (macOS `open -a`, Windows browser executable, Linux browser binary or `xdg-open`). Only macOS is verified so far.
- [ ] The recovery notification appears (macOS asks for notification permission the first time).
- [ ] Ports: start something on 47653 first (`python3 -m http.server 47653 --bind 127.0.0.1`); the app falls back to 47654 and the extension still finds it.

## Known limitations

- Only URLs are restored. Scroll position, form contents, and login state are not.
- Reopened tabs can't recover a page that requires a fresh login or that no longer exists.
- Private/incognito windows are off by default and can't be tracked in browsers that don't allow extensions there.
- App restore relaunches the app only (a browser's tabs are offered separately, see Apps above).
- Documents on Windows: a file opened from inside an app is seen only if its name is in the window title and it is in Windows' Recent items (turned off by "Show recently opened items" in Settings › Personalization › Start); two recent files with the same name are told apart by which was opened last. Documents on Linux: only files passed to an app at launch are seen. On macOS, apps that don't expose their document to Accessibility (some cross-platform apps) are not seen.
- Editor tabs: unsaved untitled buffers, terminals, settings and webviews are not recorded. Without a built-in WebSocket (VS Code before 1.101) files reopen through the editor's program instead of the live channel.
- JetBrains IDEs and other editors without the extension are not tracked beyond their documents (if any) under "This computer".
- Windows browsers read without the extension are only as current as the browser's own session file (rewritten every few seconds while tabs change); Chrome-based browsers sometimes save a tab before its title. Chromium's file format is undocumented and may change in a browser update; if a read fails, the row says "Couldn't read its tabs" and the extension still works.
- Safari is supported on macOS through "Browsers without the extension" only; there is no Safari extension. Tabs read that way reopen in their own windows, but without scroll position, groups or pinned state, and closed tabs between two reads (15 seconds) aren't seen.
- Arc reports itself as Chrome to extensions, so Arc history is labeled "Chrome".
- Favicons in Firefox come from `tab.favIconUrl`; when that is a web address Firefox may fetch it (usually from its cache). Chromium browsers read their own favicon cache and fetch nothing.
- Changing an app setting such as the snapshot interval reaches the extension on its next heartbeat, so it can take up to a minute.
- Firefox may suspend the extension's background page, which closes its live connection to the app; reopening then falls back to the OS until the extension wakes up again (next tab change or heartbeat).
- The island: on Windows and Linux it can cover part of a maximized window's title bar, and it isn't available under Wayland. It has been run on a Mac with a notch only.
- Clicking the recovery notification does not open the app on every OS; open TabKeeper and the sheet is waiting.

## Project layout

```
extension/            Browser extension (Chrome MV3 and Firefox), with Playwright e2e tests in e2e/
editor-extension/     VS Code extension (also Cursor, Windsurf, VSCodium), with an e2e test in e2e/
apps/desktop/         Tauri app: React UI in src/, Rust core in src-tauri/, screenshot pass in e2e/
packages/shared/      Protocol JSON schema (source of truth), TS types, test fixtures
packages/client/      Loopback transport and live channel shared by both extensions
scripts/              check-privacy.mjs; website/ holds the sources of the site's music and landscape
releases/             Built installers and extension zips per version, with checksums
website/              Setup website: opens with a short film (static files, no external requests)
docs/                 Architecture, protocol, decisions, release checklist, research notes, screenshots
SECURITY.md           Threat model, security review, how to report a vulnerability
.github/workflows/    CI: lint, test and build on Linux, Windows and macOS; publishing website/ to GitHub Pages
```

Architecture details are in [`docs/architecture.md`](docs/architecture.md), the extension-to-app protocol in [`docs/protocol.md`](docs/protocol.md), the reasons behind major choices in [`docs/decisions.md`](docs/decisions.md), and how to cut a release in [`docs/release.md`](docs/release.md).

## Tech

Tauri 2, Rust, SQLite (FTS5 for search), React, TypeScript, Tailwind CSS, Framer Motion, WXT for the browser extension, esbuild for the editor extension.

## Contributing

Open an issue before starting large changes. Before sending a pull request, run `pnpm lint` and `pnpm test` (CI runs both on all three OSes, plus the browser tests on Linux). Changes to the recovery logic need a test; changes to the protocol start in the JSON schema.

## License

MIT. See `LICENSE`.
