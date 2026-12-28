# TabKeeper 0.4.1

This version fixes several ways tabs could go missing from your history. There are no new features.

**Install the new app and the new extensions.** Some of the fixes are in the app and some are in the browser and editor extensions.

## Download the app

| System | File |
| --- | --- |
| **macOS** 11 or newer, Apple Silicon or Intel | [TabKeeper_0.4.1_universal.dmg](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/TabKeeper_0.4.1_universal.dmg) |
| **Windows** 10 or 11 | [TabKeeper_0.4.1_x64-setup.exe](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/TabKeeper_0.4.1_x64-setup.exe) |
| **Windows**, managed computers | [TabKeeper_0.4.1_x64_en-US.msi](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/TabKeeper_0.4.1_x64_en-US.msi) |
| **Linux**: Debian, Ubuntu, Mint | [TabKeeper_0.4.1_amd64.deb](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/TabKeeper_0.4.1_amd64.deb) |
| **Linux**: any other distribution | [TabKeeper_0.4.1_amd64.AppImage](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/TabKeeper_0.4.1_amd64.AppImage) |

## Connect your browsers and editor

These send your open tabs to the app. You need the app too.

| For | File |
| --- | --- |
| **Chrome, Edge, Brave, Arc, Opera** | [tabkeeper-extension-0.4.1-chrome.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/tabkeeper-extension-0.4.1-chrome.zip) |
| **Firefox** | [tabkeeper-extension-0.4.1-firefox.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/tabkeeper-extension-0.4.1-firefox.zip) |
| **VS Code, Cursor, Windsurf, VSCodium** | [tabkeeper-vscode-0.4.1.vsix](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/tabkeeper-vscode-0.4.1.vsix) |

On macOS and Windows most browsers also work without an extension: turn them on in Settings. [How to connect](https://lqmon.github.io/TabKeeper/#browsers).

## Other files

| For | File |
| --- | --- |
| Checking that a download is intact | [SHA256SUMS](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/SHA256SUMS) |
| Firefox's add-on review (not needed to install) | [tabkeeper-extension-0.4.1-sources.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.1/tabkeeper-extension-0.4.1-sources.zip) |

## Installing

The installers aren't signed yet, so your computer warns you the first time.

- **Mac:** quit TabKeeper if it's running, open the `.dmg` and drag it to Applications. The first time, right-click it there, choose **Open**, then **Open** again.
- **Windows:** run the `.exe`. If SmartScreen appears, choose **More info**, then **Run anyway**.
- **Linux, .deb:** `sudo apt install ./TabKeeper_0.4.1_amd64.deb`
- **Linux, AppImage:** `chmod +x TabKeeper_0.4.1_amd64.AppImage`, then run it.

Your history is kept when you upgrade. If you're upgrading from 0.3.0 or older, that version can't open your history afterwards. If you're upgrading from 0.2.0 or older on a Mac, macOS asks once more for the permissions you gave before.

## What's fixed

**Missing history**

- **Many open tabs on a Mac.** Without the extension, a browser with a lot of tabs or very long addresses could fail to be read at all. It is now read in full.
- **Several browsers reconnecting at once.** Tabs kept while the app was closed could be dropped if the app was busy. They now wait and are sent later.
- **Very long tab titles.** One long title, for example in Japanese, could stop all tabs from being saved. It no longer does.
- **After "Delete all data".** The extensions now let you pair again. Before, they only said that the app wasn't running.

**Restoring and importing**

- If an app or file can't be opened on a Mac, TabKeeper says so instead of reporting success.
- If restoring, deleting or pausing fails, you now see a message.
- Importing old history warns you when your History limits would delete it at the next cleanup.
- Importing follows the "Strip query strings" setting.

**Smaller fixes**

- A deleted snapshot stays hidden while you can still undo.
- Settings no longer undo a change made elsewhere, such as Pause.
- The search box finds commands by name.
- Setup notices when a browser you used before pairs again.

## Good to know

- On Windows and Linux, TabKeeper still can't tell when an app fails just after it starts.
- Unsaved text in files you never saved, terminals and debugging sessions aren't restored.
- Reading many tabs was tested in a Chrome test browser on macOS, not yet in Safari.
- The Windows and Linux versions pass their automated tests, but have had little use on real computers. Please [report what you find](https://github.com/lqmon/TabKeeper/issues).
