# TabKeeper

A local history of what you had open. TabKeeper saves snapshots of your browser tabs (and the apps you were running) so you can get them back after a crash, an accidental quit, or a browser restore that comes back half empty.

Say you have 7 tabs open and close the browser by mistake. You reopen it and only 3 tabs return, the rest are blank or broken. TabKeeper compares what the browser restored with the last snapshot it took before the browser closed, shows you the 4 missing tabs, and reopens them with one click.

Runs on Windows, macOS and Linux. Everything stays on your machine.

<!-- Replace with real screenshots from docs/screenshots/ once the UI is built -->
![Timeline view](docs/screenshots/timeline.png)
![Recovery sheet](docs/screenshots/recovery.png)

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

- The **extension** is the only part that reads tabs. It sends a snapshot whenever your tabs change and on a regular heartbeat. If the desktop app isn't running, it keeps the last few snapshots and sends them later.
- The **desktop app** stores snapshots in a local SQLite database, notices when a browser session ends and a new one starts, and compares the two.
- If tabs are missing or broken after a restart, you get a notification and a review screen. Nothing reopens until you click.

## Supported browsers

| Browser | Status |
| --- | --- |
| Chrome, Edge, Brave, Arc, Opera | Supported (Chromium extension) |
| Firefox | Supported |
| Safari | Planned, macOS only |

## Install (from a release)

1. Download the installer for your OS from the Releases page: `.dmg` (macOS), `.msi` or `.exe` (Windows), `.AppImage` or `.deb` (Linux).
2. Start TabKeeper. The first-run screen walks you through the rest.
3. Install the extension (see below) and enter the pairing code the app shows.

Builds are unsigned for now, so your OS may warn you on first launch. On macOS, right-click the app and choose Open. On Windows, choose "More info" then "Run anyway".

### Install the extension

**Chrome, Edge, Brave, Arc, Opera**
1. Open `chrome://extensions` (`edge://extensions` in Edge).
2. Turn on Developer mode.
3. Click "Load unpacked" and select `extension/.output/chrome-mv3`.

**Firefox**
1. Open `about:debugging#/runtime/this-firefox`.
2. Click "Load Temporary Add-on" and select `extension/.output/firefox-mv3/manifest.json`.
3. Temporary add-ons are removed when Firefox closes. A signed build is needed for permanent install.

### Pair the extension with the app

1. Open the TabKeeper app. It shows a short pairing code.
2. Click the TabKeeper icon in your browser toolbar and enter the code.
3. The popup and the app both show "Connected". You only do this once per browser.

## Run from source

### Prerequisites

- Node.js 20 or newer and pnpm 9 or newer
- Rust (stable), installed with [rustup](https://rustup.rs)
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
git clone <your-repo-url> tabkeeper
cd tabkeeper
pnpm install

# 1. Build the extension for Chrome and Firefox
pnpm build:ext

# 2. Start the desktop app in dev mode (hot reload)
pnpm dev
```

Then load the extension as described above and pair it.

### Try the UI without the desktop shell

```bash
pnpm dev:web
```

This runs the interface in your browser against a mock backend with 60 days of fake history, so you can click around and test the recovery flow without installing anything. Use the "Simulate bad restore" control to see the recovery sheet.

### Useful commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the desktop app in development mode |
| `pnpm dev:web` | Run the UI in a browser with mock data |
| `pnpm build:ext` | Build the extension for Chrome and Firefox |
| `pnpm build` | Build installers for your current OS |
| `pnpm test` | Run all tests (Rust and TypeScript) |
| `pnpm lint` | Lint and type-check everything |

Installers are written to `apps/desktop/src-tauri/target/release/bundle/`.

## Using it

- **Timeline.** Drag the scrubber along the bottom to move through your history. Arrow keys step between snapshots.
- **Recovery.** When tabs go missing, a sheet shows what's gone. "Bring them back" reopens all of it, "Choose which" lets you pick.
- **Compare.** Pick two snapshots, or a snapshot and your current tabs, to see what was added and removed.
- **Search.** Press Ctrl+K (Cmd+K on macOS) to search every tab you've had open, across all of history.
- **Pin.** Pin a snapshot to keep it forever. Pinned snapshots are never pruned.
- **Pause.** Pause tracking from the tray icon or the extension popup.

## Settings worth knowing about

- **Retention.** Snapshots are kept for 30 days by default (up to 2000). Pinned snapshots and the latest pre-close snapshot per browser are always kept.
- **Excluded domains.** Add sites you never want stored (banking, email, health). These URLs are dropped before they reach the database.
- **Strip query strings.** Removes everything after `?` before saving. More private, but some restored pages won't load properly without their parameters.
- **Include running apps.** Records which apps were open. Restoring an app launches it again. It does not bring back its documents or window layout.
- **Private windows.** Ignored by default. Turn on "Allow in private" for the extension in your browser and the matching setting in TabKeeper to include them.

## Privacy

- Your history is stored only on your computer. TabKeeper makes no outbound network requests, and has no analytics or crash reporting.
- The extension talks to the app over `127.0.0.1` only, using a token created when you pair.
- Browsing history is sensitive. Anyone with access to your user account can read the database, so consider using full-disk encryption.
- "Delete all data" in Settings removes the database, its journal files and the favicon cache.

Where the data lives:

| OS | Location |
| --- | --- |
| macOS | `~/Library/Application Support/TabKeeper` |
| Windows | `%APPDATA%\TabKeeper` |
| Linux | `~/.local/share/tabkeeper` (or `$XDG_DATA_HOME/tabkeeper`) |

## Troubleshooting

**The extension says "App not running".** Start the desktop app. Snapshots taken in the meantime are buffered and sent when it connects.

**Pairing fails.** The code is shown in the app and expires after a few minutes. Open the pairing screen again to get a new one. Make sure no other program is using ports 47653 to 47663.

**Nothing is being recorded.** Check that tracking isn't paused (tray icon), and that the tabs aren't on an excluded domain. Browser-internal pages such as `chrome://` and the new tab page are skipped by design.

**Firefox forgets the extension after a restart.** Temporary add-ons are removed when Firefox closes. This goes away once a signed build is published.

**Linux tray icon is missing.** GNOME needs the AppIndicator extension to show tray icons.

**Linux (Wayland): the app list is short.** Wayland doesn't let applications list other apps' windows, so TabKeeper falls back to a best-effort process list. Browser tab history is not affected.

## Known limitations

- Only URLs are restored. Scroll position, form contents, and login state are not.
- Reopened tabs can't recover a page that requires a fresh login or that no longer exists.
- Private/incognito windows are off by default and can't be tracked in browsers that don't allow extensions there.
- App restore relaunches the app only.
- Safari support is not finished.

## Project layout

```
extension/            Browser extension (Chrome MV3 and Firefox)
apps/desktop/         Tauri app: React UI in src/, Rust core in src-tauri/
packages/shared/      Protocol types and schema shared by both sides
docs/                 Architecture notes, protocol, decisions, screenshots
```

Architecture details are in `docs/architecture.md`, the extension-to-app protocol in `docs/protocol.md`, and the reasons behind major choices in `docs/decisions.md`.

## Tech

Tauri 2, Rust, SQLite (FTS5 for search), React, TypeScript, Tailwind CSS, Framer Motion, WXT for the extension.

## Contributing

Open an issue before starting large changes. Before sending a pull request, run `pnpm lint` and `pnpm test`. Changes to the recovery logic need a test.

## License

MIT. See `LICENSE`.
