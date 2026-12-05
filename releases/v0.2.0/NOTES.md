# TabKeeper 0.2.0

TabKeeper now keeps more than browser tabs: your editor tabs (VS Code, Cursor, Windsurf, VSCodium) and the documents open in your other apps. You can choose how long each of them is remembered. As before, what a restart lost comes back with one click, and everything stays on your computer.

## Files

| File | For | Notes |
| --- | --- | --- |
| `TabKeeper_0.2.0_universal.dmg` | macOS 11 or newer | One app for Apple Silicon and Intel |
| `tabkeeper-extension-0.2.0-chrome.zip` | Chrome, Edge, Brave, Arc, Opera | Unzip, then "Load unpacked" |
| `tabkeeper-extension-0.2.0-firefox.zip` | Firefox 115 or newer | "Load Temporary Add-on", pick the zip |
| `tabkeeper-extension-0.2.0-sources.zip` | Firefox add-on review | Source archive that addons.mozilla.org asks for; not needed to install |
| `tabkeeper-vscode-0.2.0.vsix` | VS Code 1.92+, Cursor, Windsurf, VSCodium | Extensions view → `…` → Install from VSIX… |
| `SHA256SUMS` | Everyone | `shasum -a 256 -c SHA256SUMS` |

Windows and Linux installers are built by CI (Actions → CI → Artifacts), as for 0.1.0.

## Install and upgrade on macOS

1. Quit TabKeeper 0.1.0 if it is running (tray menu → Quit). Open the `.dmg` and drag TabKeeper to Applications, replacing the old one. Your history is kept and its database is upgraded on first start.
2. The build is not signed with an Apple Developer ID, so the first time: right-click TabKeeper in Applications, choose Open, then Open again.
3. Browser extension: load the 0.2.0 zip as before. Pairing is kept.
4. Editor: install the `.vsix`, then run "TabKeeper: Pair with the TabKeeper app" from the command palette and enter the code the app shows.
5. Documents: Settings → Tracking → "Record documents open in other apps" → "Open the permission prompt", then allow TabKeeper under Accessibility in System Settings.

## What's new

- **Editors.** Each editor window (project) has its own history. When the editor comes back with files missing, the recovery sheet lists them and "Bring them back" opens them in that window. If the extension isn't connected, they open through the editor's own program.
- **This computer.** Documents open in other apps are recorded. A reboot counts as a restart, so documents missing afterwards can be reopened, each in the app that had it. macOS reads them with the Accessibility permission. Windows and Linux see only files an app was started with.
- **Remember per source.** Each browser, editor and "This computer" can keep history for its own period, from 1 day to a year, with a preview of what would be deleted.
- The sidebar lists sources by name. Files show as file cards with their folder.
- Fixed: choosing one source in the sidebar froze the timeline.
- Fixed: editor windows' recovery was never triggered (found while building this release; it never shipped).
- Safety: documents reopen only if they exist and aren't programs or scripts, and never in a terminal or script runner. See [SECURITY.md](../../SECURITY.md).

## Verified for this build

- Built from commit `4003c3d` with `pnpm build:mac`, `pnpm package:ext` and `pnpm package:editor`.
- The app in the `.dmg` contains `arm64` and `x86_64`. Both start from the mounted `.dmg` (Intel under Rosetta), migrate to schema version 4, record a "This Mac" snapshot with running apps, and answer `/v1/hello` with version 0.2.0 and the identity proof.
- Lint, privacy check, unit and integration tests, the browser end-to-end tests, the editor end-to-end test (the bundled extension against the real server) and the screenshot pass all pass on macOS.

## Not yet verified

- The editor extension inside a real VS Code, Cursor or Windsurf window (it was tested against a stand-in for the editor API).
- Reading documents from real app windows on macOS. It needs the Accessibility permission, which the test environment didn't have. Check it with `cargo run --manifest-path apps/desktop/src-tauri/Cargo.toml --example list_documents` from a terminal that has the permission.
- Everything listed under 0.1.0: other browsers, Windows and Linux by hand. See the README's [manual test checklist](../../README.md#manual-test-checklist).
