# TabKeeper 0.5.0

Tabs now come back where they were: in their own windows, and scrolled to where you left them.

**Install the new app and the new browser extension.** Both are needed for this. The editor extension has no changes.

## Download the app

| System | File |
| --- | --- |
| **macOS** 11 or newer, Apple Silicon or Intel | [TabKeeper_0.5.0_universal.dmg](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_universal.dmg) |
| **Windows** 10 or 11 | [TabKeeper_0.5.0_x64-setup.exe](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_x64-setup.exe) |
| **Windows**, managed computers | [TabKeeper_0.5.0_x64_en-US.msi](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_x64_en-US.msi) |
| **Linux**: Debian, Ubuntu, Mint | [TabKeeper_0.5.0_amd64.deb](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_amd64.deb) |
| **Linux**: any other distribution | [TabKeeper_0.5.0_amd64.AppImage](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/TabKeeper_0.5.0_amd64.AppImage) |

## Connect your browsers and editor

These send your open tabs to the app. You need the app too.

| For | File |
| --- | --- |
| **Chrome, Edge, Brave, Arc, Opera** | [tabkeeper-extension-0.5.0-chrome.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/tabkeeper-extension-0.5.0-chrome.zip) |
| **Firefox** | [tabkeeper-extension-0.5.0-firefox.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/tabkeeper-extension-0.5.0-firefox.zip) |
| **VS Code, Cursor, Windsurf, VSCodium** | [tabkeeper-vscode-0.5.0.vsix](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/tabkeeper-vscode-0.5.0.vsix) |

On macOS and Windows most browsers also work without an extension: turn them on in Settings. [How to connect](https://lqmon.github.io/TabKeeper/#browsers).

## Other files

| For | File |
| --- | --- |
| Checking that a download is intact | [SHA256SUMS](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/SHA256SUMS) |
| Firefox's add-on review (not needed to install) | [tabkeeper-extension-0.5.0-sources.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.5.0/tabkeeper-extension-0.5.0-sources.zip) |

## Installing

The installers aren't signed yet, so your computer warns you the first time.

- **Mac:** quit TabKeeper if it's running, open the `.dmg` and drag it to Applications. The first time, right-click it there, choose **Open**, then **Open** again.
- **Windows:** run the `.exe`. If SmartScreen appears, choose **More info**, then **Run anyway**.
- **Linux, .deb:** `sudo apt install ./TabKeeper_0.5.0_amd64.deb`
- **Linux, AppImage:** `chmod +x TabKeeper_0.5.0_amd64.AppImage`, then run it.

Your history is kept when you upgrade, and 0.4.1 can still open it if you go back. If you're upgrading from 0.3.0 or older, that version can't open your history afterwards. If you're upgrading from 0.2.0 or older on a Mac, macOS asks once more for the permissions you gave before.

## What's new

- **Undo for closed tabs.** Click a tab under "Recently closed" and it opens again.
- **Scroll position.** With the extension, a tab your browser still remembers closing comes back scrolled to where you were, also after a restart. Browsers remember about the last 25 closed tabs or windows; older ones open at the top of the page. After a Firefox restart, most pages do too, because Firefox doesn't share those with extensions.
- **Windows stay as they were.** "Bring them back" puts each tab in the window it was in. If that window is gone, it opens again in its old place and size, also on a second monitor. Before, every tab went into the window you used last.
- **Safari and other browsers without the extension, on a Mac.** Tabs go back to their own windows too, but without the scroll position.

## What's fixed

- **Firefox.** The extension couldn't receive "Bring them back" from the app, so tabs opened as plain links. It now works as in Chrome.
- **Closing one window.** If you closed a window and later quit the browser, TabKeeper could compare with an older list and miss tabs. It now uses the latest one.
- **The tab in front.** Each window comes back with the tab you had in front, also if you only switched tabs since the last snapshot.

## Good to know

- Windows in macOS full-screen Split View come back as normal windows.
- On Windows, browsers without the extension still reopen tabs in one window.
- Tried in Chrome 159, Firefox 162 and Safari on a Mac. Two real monitors were tested with Chrome and Firefox.
- The Windows and Linux versions pass their automated tests, but have had little use on real computers. Please [report what you find](https://github.com/lqmon/TabKeeper/issues).
