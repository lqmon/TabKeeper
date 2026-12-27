# TabKeeper 0.3.0

The first version with Windows and Linux installers. TabKeeper also has a new look, can sit in your Mac's notch, and can read most browsers without its extension.

## Download the app

| System | File |
| --- | --- |
| **macOS** 11 or newer, Apple Silicon or Intel | [TabKeeper_0.3.0_universal.dmg](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/TabKeeper_0.3.0_universal.dmg) |
| **Windows** 10 or 11 | [TabKeeper_0.3.0_x64-setup.exe](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/TabKeeper_0.3.0_x64-setup.exe) |
| **Windows**, managed computers | [TabKeeper_0.3.0_x64_en-US.msi](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/TabKeeper_0.3.0_x64_en-US.msi) |
| **Linux**: Debian, Ubuntu, Mint | [TabKeeper_0.3.0_amd64.deb](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/TabKeeper_0.3.0_amd64.deb) |
| **Linux**: any other distribution | [TabKeeper_0.3.0_amd64.AppImage](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/TabKeeper_0.3.0_amd64.AppImage) |

## Connect your browsers and editor

These send your open tabs to the app. You need the app too.

| For | File |
| --- | --- |
| **Chrome, Edge, Brave, Arc, Opera** | [tabkeeper-extension-0.3.0-chrome.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/tabkeeper-extension-0.3.0-chrome.zip) |
| **Firefox** | [tabkeeper-extension-0.3.0-firefox.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/tabkeeper-extension-0.3.0-firefox.zip) |
| **VS Code, Cursor, Windsurf, VSCodium** | [tabkeeper-vscode-0.3.0.vsix](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/tabkeeper-vscode-0.3.0.vsix) |

On macOS and Windows most browsers also work without an extension: turn them on in Settings. [How to connect](https://lqmon.github.io/TabKeeper/#browsers).

## Other files

| For | File |
| --- | --- |
| Checking that a download is intact | [SHA256SUMS](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/SHA256SUMS) |
| Firefox's add-on review (not needed to install) | [tabkeeper-extension-0.3.0-sources.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.3.0/tabkeeper-extension-0.3.0-sources.zip) |

## Installing

The installers aren't signed yet, so your computer warns you the first time.

- **Mac:** quit TabKeeper if it's running, open the `.dmg` and drag it to Applications. The first time, right-click it there, choose **Open**, then **Open** again.
- **Windows:** run the `.exe`. If SmartScreen appears, choose **More info**, then **Run anyway**.
- **Linux, .deb:** `sudo apt install ./TabKeeper_0.3.0_amd64.deb`
- **Linux, AppImage:** `chmod +x TabKeeper_0.3.0_amd64.AppImage`, then run it.

Your history is kept when you upgrade. On a Mac, macOS asks once more for the permissions you gave before, because the app's identifier changed.

## What's new

- **Windows and Linux installers.**
- **A new look** in purple and blue, light and dark. Each browser window is a folder, and an outlined slot means a missing tab.
- **The island** (off by default, Settings › Appearance): a small control around a Mac's camera notch, or a pill at the top of the screen. It shows that recording works, and grows when tabs didn't come back. Not available on Linux under Wayland.
- **Browsers without the extension.** Safari, Chrome, Edge, Brave, Arc and Vivaldi on a Mac; Chrome, Edge, Brave, Vivaldi, Opera and Firefox on Windows. Turn them on in Settings.
- **Documents on Windows:** files opened from inside an app are now found through window titles and your recent files.
- **Launching a browser** from a snapshot offers its old tabs, and you choose which to open.
- Fixed: clicking a snapshot in the menu bar panel opened the app without going to that snapshot.

## Good to know

- **Windows and Linux are new.** They are built and their automated tests pass on GitHub, but nobody has used them on a real Windows or Linux computer yet. Please report what you find.
- On Windows and Linux, the island can cover part of a maximized window's title bar.
