# TabKeeper 0.1.0

First release. TabKeeper keeps a local history of the tabs (and apps) you had open and brings back the ones a browser restart lost, with one click. Everything stays on your computer.

## Files

| File | For | Notes |
| --- | --- | --- |
| `TabKeeper_0.1.0_universal.dmg` | macOS 11 or newer | One app for Apple Silicon and Intel |
| `tabkeeper-extension-0.1.0-chrome.zip` | Chrome, Edge, Brave, Arc, Opera | Unzip, then "Load unpacked" |
| `tabkeeper-extension-0.1.0-firefox.zip` | Firefox 115 or newer | "Load Temporary Add-on", pick the zip |
| `tabkeeper-extension-0.1.0-sources.zip` | Firefox add-on review | Source archive that addons.mozilla.org asks for; not needed to install |
| `SHA256SUMS` | Everyone | `shasum -a 256 -c SHA256SUMS` |

Windows (`.msi`, `-setup.exe`) and Linux (`.deb`, `.AppImage`) installers are built by CI on those systems and are not in this folder yet. Once the repository is on GitHub, download them from the CI run for this version (Actions → CI → Artifacts) or from the GitHub release.

## Install on macOS

1. Open the `.dmg` and drag TabKeeper to Applications.
2. The build is not signed with an Apple Developer ID, so the first time: right-click TabKeeper in Applications, choose Open, then Open again. (Or System Settings → Privacy & Security → "Open Anyway".)
3. Install the browser extension from the zip for your browser and enter the pairing code the app shows. Full steps: [README](../../README.md#install-the-extension).

## What's in it

- Snapshots of every tab on each change and on a heartbeat, buffered in the extension while the app is closed.
- After a browser restart, a comparison with what you had before; missing and broken tabs listed, and "Bring them back" reopens them in the same windows with pinned tabs and tab groups.
- Timeline with a scrubber, compare view, search across all history, pin and note, dark and light themes.
- Running apps recorded with snapshots and relaunchable; tray icon; global shortcuts; open at login; export, import and delete all.
- Privacy: no network requests, loopback-only server, the extension checks the app's identity before sending anything. See [SECURITY.md](../../SECURITY.md).

## Verified for this build

- Built from commit `d1d2d38` (security review fixes) with `pnpm build:mac` and `pnpm package:ext`.
- The app in the `.dmg` contains both `arm64` and `x86_64`; both start from the mounted `.dmg` (Intel under Rosetta), create their database and answer the extension, including the identity proof.
- Unit, integration and browser end-to-end tests pass on macOS.

## Known limitations

See the README's [Known limitations](../../README.md#known-limitations) and [Manual test checklist](../../README.md#manual-test-checklist): not yet tested by hand in Firefox, Edge, Brave, Arc or Opera, or on Windows and Linux.
