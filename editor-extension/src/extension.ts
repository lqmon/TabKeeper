// Wires the tracker to VS Code. Works the same in Cursor, Windsurf and VSCodium (same API).
// Talks only to the TabKeeper app on 127.0.0.1; the token and the app's key are kept in VS Code's
// secret storage (the OS keychain), shared by all windows of this install.
import * as vscode from "vscode";
import { HttpTransport, LiveChannel, randomId, TransportError, type SocketLike } from "@tabkeeper/client";
import type { Trigger } from "@tabkeeper/shared";
import { buildSnapshot, sessionIdFor, sourceFor, windowClientId, type EditorGroup } from "./model";
import { reopenEditors } from "./reopen";
import { EditorTracker, type TrackerStatus } from "./tracker";

const TOKEN = "tabkeeper.token";
const SERVER_KEY = "tabkeeper.serverKey";
const INSTALL_ID = "tabkeeper.installId";
const PORT = "tabkeeper.port";
const HEARTBEAT_MS = 60_000;

function readGroups(): EditorGroup[] {
  return vscode.window.tabGroups.all.map((g) => ({
    column: g.viewColumn,
    tabs: g.tabs.map((t) => {
      const input = t.input;
      let uri: vscode.Uri | undefined;
      if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputNotebook || input instanceof vscode.TabInputCustom) {
        uri = input.uri;
      } else if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
        uri = input.modified;
      }
      return { label: t.label, uri: uri?.toString(), active: t.isActive, pinned: t.isPinned };
    }),
  }));
}

/** Identifies the workspace across restarts: its .code-workspace file, else its folders. */
function workspaceKey(): string | undefined {
  const file = vscode.workspace.workspaceFile;
  if (file && file.scheme !== "untitled") return file.toString();
  const folders = vscode.workspace.workspaceFolders?.map((f) => f.uri.toString());
  return folders?.length ? folders.sort().join("\n") : undefined;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const { secrets, globalState } = context;
  let installId = globalState.get<string>(INSTALL_ID);
  if (!installId) {
    installId = randomId("vscode");
    await globalState.update(INSTALL_ID, installId);
  }
  const version = String(context.extension.packageJSON.version ?? "0.0.0");
  const clientId = windowClientId(installId, workspaceKey());
  const sessionId = sessionIdFor(vscode.env.sessionId);

  const transport = new HttpTransport({
    getServerKey: async () => (await secrets.get(SERVER_KEY)) ?? undefined,
    getCachedPort: async () => globalState.get<number>(PORT),
    setCachedPort: async (p) => void (await globalState.update(PORT, p)),
    // The app accepts writes only from extension origins; Node's fetch sends none by itself.
    headers: { origin: `vscode-extension://${context.extension.id.toLowerCase()}` },
  });

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 0);
  status.name = "TabKeeper";
  const showStatus = (s: TrackerStatus) => {
    const text: Record<TrackerStatus, [string, string]> = {
      "not-paired": ["$(history) TabKeeper: pair", "Not paired with the TabKeeper app. Click to pair."],
      "app-not-running": ["$(history) TabKeeper: app not running", "The TabKeeper app isn't running. Tabs are sent when it is."],
      paused: ["$(debug-pause) TabKeeper: paused", "Tracking is paused in the TabKeeper app."],
      ok: ["$(history)", "TabKeeper is keeping this window's tabs."],
      error: ["$(warning) TabKeeper", "The TabKeeper app refused the last snapshot. See the app for details."],
    };
    [status.text, status.tooltip] = text[s];
    status.command = s === "not-paired" ? "tabkeeper.pair" : undefined;
    status.show();
  };

  const live = new LiveChannel({
    wsUrl: () => transport.wsUrl(),
    token: async () => (await secrets.get(TOKEN)) ?? undefined,
    clientId: () => clientId,
    // Node 22+ (VS Code 1.101+) has WebSocket built in. Older hosts don't; then the app opens files
    // through the editor's own program instead.
    open: (url) => new (globalThis as unknown as { WebSocket: new (u: string) => SocketLike }).WebSocket(url),
    snapshotNow: () => void tracker.send("manual"),
    reopen: (tabs) =>
      reopenEditors(
        {
          // Pinning isn't restored: VS Code can only pin the active editor, and these open in the
          // background so the user's current editor keeps focus.
          open: async (uri, column) => {
            const doc = vscode.Uri.parse(uri, true);
            await vscode.commands.executeCommand("vscode.open", doc, { preview: false, preserveFocus: true, viewColumn: column });
          },
        },
        tabs,
      ),
  });
  const hasWebSocket = typeof (globalThis as { WebSocket?: unknown }).WebSocket === "function";

  const tracker = new EditorTracker({
    transport,
    token: async () => (await secrets.get(TOKEN)) ?? undefined,
    capture: (trigger: Trigger, buffered: boolean) =>
      buildSnapshot({
        clientId,
        sessionId,
        source: sourceFor(vscode.env.appName, vscode.workspace.name),
        groups: readGroups(),
        focused: vscode.window.state.focused,
        trigger,
        now: Date.now(),
        buffered,
      }),
    onStatus: showStatus,
    onDelivered: () => void (hasWebSocket && live.ensure()),
  });

  const pair = async () => {
    const code = await vscode.window.showInputBox({
      title: "Pair with TabKeeper",
      prompt: "Enter the 6-character code shown in the TabKeeper app (Settings → Pairing).",
      ignoreFocusOut: true,
      validateInput: (v) => (/^[A-Za-z0-9]{6}$/.test(v.trim()) ? undefined : "The code has 6 letters and digits."),
    });
    if (!code) return;
    try {
      // Pairing with a new code: forget the old app's key first, so discovery finds the new app.
      await secrets.delete(SERVER_KEY);
      const res = await transport.pair({
        code: code.trim().toUpperCase(),
        clientId: installId,
        browser: "unknown",
        extensionVersion: version,
        source: sourceFor(vscode.env.appName, undefined),
      });
      await secrets.store(TOKEN, res.token);
      if (res.serverKey) await secrets.store(SERVER_KEY, res.serverKey);
      void vscode.window.showInformationMessage("TabKeeper: paired. Editor tabs of every window are kept from now on.");
      await tracker.send("manual");
    } catch (e) {
      const msg =
        e instanceof TransportError && e.kind === "bad_pairing_code"
          ? "That code is wrong or has expired. Get a new one in the TabKeeper app."
          : e instanceof TransportError && e.kind === "app_not_running"
            ? "The TabKeeper app isn't running."
            : "Pairing failed.";
      void vscode.window.showErrorMessage(`TabKeeper: ${msg}`);
    }
  };

  const heartbeat = setInterval(() => void tracker.send("heartbeat"), HEARTBEAT_MS);
  context.subscriptions.push(
    status,
    { dispose: () => clearInterval(heartbeat) },
    { dispose: () => live.close() },
    vscode.window.tabGroups.onDidChangeTabs(() => tracker.onChange()),
    vscode.window.tabGroups.onDidChangeTabGroups(() => tracker.onChange()),
    vscode.commands.registerCommand("tabkeeper.pair", pair),
    vscode.commands.registerCommand("tabkeeper.snapshotNow", () => tracker.send("manual")),
    vscode.commands.registerCommand("tabkeeper.unpair", async () => {
      await secrets.delete(TOKEN);
      await secrets.delete(SERVER_KEY);
      live.close();
      showStatus("not-paired");
    }),
    // Another window paired or unpaired: pick it up here too.
    secrets.onDidChange((e) => {
      if (e.key === TOKEN) void tracker.send("manual");
    }),
  );
  tracker.startup();
}

export function deactivate(): void {}
