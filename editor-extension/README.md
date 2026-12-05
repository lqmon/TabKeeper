# TabKeeper for VS Code

Keeps a history of the editor tabs in each window, in the TabKeeper desktop app on your computer. If the editor comes back from a restart with files missing, TabKeeper shows which ones and reopens them with one click. Works in VS Code, VS Code Insiders, Cursor, Windsurf and VSCodium.

- Talks only to the TabKeeper app on `127.0.0.1`. No other network access, no telemetry.
- Records file-backed editors (local, remote and virtual file systems). Unsaved untitled buffers, terminals, settings and webviews are not recorded.
- Each window (workspace) has its own history in the app.

## Setup

1. Install and start the TabKeeper desktop app.
2. Install this extension (Extensions view → `…` → Install from VSIX…).
3. Run **TabKeeper: Pair with the TabKeeper app** from the command palette and enter the code the app shows.

Commands: **Pair with the TabKeeper app**, **Save tabs now**, **Unpair**.

The pairing token and the app's key are kept in the editor's secret storage. See the main repository's README and SECURITY.md for details.
