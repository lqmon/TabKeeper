# TabKeeper 0.4.0

Code editors now come back the way you left them: the project folder, its files in the same split and order, pinned tabs, and your place in each file.

**Using VS Code, Cursor, Windsurf or VSCodium? Install both the new app and the new editor extension.** With only one of them updated, TabKeeper works as before: files come back, the project folder doesn't.

## Download the app

| System | File |
| --- | --- |
| **macOS** 11 or newer, Apple Silicon or Intel | [TabKeeper_0.4.0_universal.dmg](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/TabKeeper_0.4.0_universal.dmg) |
| **Windows** 10 or 11 | [TabKeeper_0.4.0_x64-setup.exe](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/TabKeeper_0.4.0_x64-setup.exe) |
| **Windows**, managed computers | [TabKeeper_0.4.0_x64_en-US.msi](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/TabKeeper_0.4.0_x64_en-US.msi) |
| **Linux**: Debian, Ubuntu, Mint | [TabKeeper_0.4.0_amd64.deb](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/TabKeeper_0.4.0_amd64.deb) |
| **Linux**: any other distribution | [TabKeeper_0.4.0_amd64.AppImage](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/TabKeeper_0.4.0_amd64.AppImage) |

## Connect your browsers and editor

These send your open tabs to the app. You need the app too.

| For | File |
| --- | --- |
| **Chrome, Edge, Brave, Arc, Opera** | [tabkeeper-extension-0.4.0-chrome.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/tabkeeper-extension-0.4.0-chrome.zip) |
| **Firefox** | [tabkeeper-extension-0.4.0-firefox.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/tabkeeper-extension-0.4.0-firefox.zip) |
| **VS Code, Cursor, Windsurf, VSCodium** | [tabkeeper-vscode-0.4.0.vsix](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/tabkeeper-vscode-0.4.0.vsix) |

On macOS and Windows most browsers also work without an extension: turn them on in Settings. [How to connect](https://lqmon.github.io/TabKeeper/#browsers).

## Other files

| For | File |
| --- | --- |
| Checking that a download is intact | [SHA256SUMS](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/SHA256SUMS) |
| Firefox's add-on review (not needed to install) | [tabkeeper-extension-0.4.0-sources.zip](https://github.com/lqmon/TabKeeper/releases/download/v0.4.0/tabkeeper-extension-0.4.0-sources.zip) |

## Installing

The installers aren't signed yet, so your computer warns you the first time.

- **Mac:** quit TabKeeper if it's running, open the `.dmg` and drag it to Applications. The first time, right-click it there, choose **Open**, then **Open** again.
- **Windows:** run the `.exe`. If SmartScreen appears, choose **More info**, then **Run anyway**.
- **Linux, .deb:** `sudo apt install ./TabKeeper_0.4.0_amd64.deb`
- **Linux, AppImage:** `chmod +x TabKeeper_0.4.0_amd64.AppImage`, then run it.

Your history is kept when you upgrade. The new version changes its database, so 0.3.0 can't open it afterwards. If you're upgrading from 0.2.0 or older on a Mac, macOS asks once more for the permissions you gave before.

## What's new

- **Projects reopen as they were.** "Bring them back" opens the project folder first, then puts every file back in its column and order, with pinned tabs, the cursor and the scroll position.
- **TabKeeper notices a missing project.** If a whole project window doesn't return after you restart the editor, you hear about it after about a minute and a half.
- **Clearer wording.** The app talks about everything it brings back, not only browser tabs.

## Good to know

- Unsaved text in files you never saved, terminals and debugging sessions aren't restored.
- The folder of a remote project, or of a window with several folders and no workspace file, can't be reopened from outside the editor. Its files come back once you open that window.
- This was tested in VS Code on macOS. It hasn't been tried in Cursor, Windsurf or VSCodium yet, or in an editor on Windows or Linux.
- The Windows and Linux versions pass their automated tests, but have had little use on real computers. Please [report what you find](https://github.com/lqmon/TabKeeper/issues).
