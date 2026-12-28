// Wires the tracker to VS Code. Works the same in Cursor, Windsurf and VSCodium (same API).
// Talks only to the TabKeeper app on 127.0.0.1; the token and the app's key are kept in VS Code's
// secret storage (the OS keychain), shared by all windows of this install.
import * as vscode from "vscode";
import { HttpTransport, LiveChannel, randomId, TransportError, type SocketLike } from "@tabkeeper/client";
import type { Position, Trigger } from "@tabkeeper/shared";
import { buildSnapshot, Positions, projectFor, sessionIdFor, sourceFor, windowClientId, type EditorGroup } from "./model";
import { reopenEditors, type EditorApi } from "./reopen";
import { EditorTracker, POSITION_DEBOUNCE_MS, type TrackerStatus } from "./tracker";

const TOKEN = "tabkeeper.token";
const SERVER_KEY = "tabkeeper.serverKey";
const INSTALL_ID = "tabkeeper.installId";
const PORT = "tabkeeper.port";
const HEARTBEAT_MS = 60_000;
const POSITIONS = "tabkeeper.positions";

function uriOf(input: unknown): vscode.Uri | undefined {
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputNotebook || input instanceof vscode.TabInputCustom) return input.uri;
  if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) return input.modified;
  return undefined;
}

function readGroups(positions: Positions): EditorGroup[] {
  return vscode.window.tabGroups.all.map((g) => ({
    column: g.viewColumn,
    tabs: g.tabs.map((t) => {
      const uri = uriOf(t.input)?.toString();
      return { label: t.label, uri, active: t.isActive, pinned: t.isPinned, position: uri ? positions.get(g.viewColumn, uri) : undefined };
    }),
  }));
}

/** VS Code only tells where the cursor is in files that are showing, so those are noted as they change. */
function notePosition(positions: Positions, e: vscode.TextEditor): boolean {
  if (e.viewColumn === undefined) return false;
  const at = e.selection.active;
  return positions.set(e.viewColumn, e.document.uri.toString(), { line: at.line, character: at.character, top: e.visibleRanges[0]?.start.line ?? at.line });
}

/** The project's address: its workspace file, else its folders. */
function projectUris(): string[] {
  const file = vscode.workspace.workspaceFile;
  if (file && file.scheme !== "untitled") return [file.toString()];
  return vscode.workspace.workspaceFolders?.map((f) => f.uri.toString()) ?? [];
}

async function readView() {
  const groups = vscode.window.tabGroups;
  let layout: unknown;
  try {
    layout = await vscode.commands.executeCommand("vscode.getEditorLayout");
  } catch {
    /* a fork without it: files still come back in their columns */
  }
  return { layout, columns: groups.all.length, focused: groups.activeTabGroup?.viewColumn };
}

/** Scrolls `line` to the top. VS Code leaves room for its sticky header, so it can land early; the second go allows for that. */
async function scrollTo(editor: vscode.TextEditor, line: number): Promise<void> {
  const reveal = (n: number) => editor.revealRange(new vscode.Range(n, 0, n, 0), vscode.TextEditorRevealType.AtTop);
  reveal(line);
  await new Promise((r) => setTimeout(r, 120)); // visibleRanges is updated by an event
  const landed = editor.visibleRanges[0]?.start.line;
  if (landed !== undefined && landed < line) reveal(line + (line - landed));
}

/** Text files go through showTextDocument, which can place the cursor; the rest open as VS Code likes. */
async function openEditor(uri: vscode.Uri, viewColumn: number | undefined, position: Position | undefined): Promise<void> {
  const options = { viewColumn, preview: false, preserveFocus: viewColumn === undefined };
  if (position) {
    let doc: vscode.TextDocument | undefined;
    try {
      doc = await vscode.workspace.openTextDocument(uri);
    } catch {
      /* not text, or gone: vscode.open below decides */
    }
    if (doc) {
      const at = new vscode.Position(position.line, position.character);
      const editor = await vscode.window.showTextDocument(doc, { ...options, selection: new vscode.Range(at, at) });
      await scrollTo(editor, position.top);
      return;
    }
  }
  await vscode.workspace.fs.stat(uri); // vscode.open shows an error page for a missing file instead of failing
  await vscode.commands.executeCommand("vscode.open", uri, options);
}

const FOCUS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];

const editorApi: EditorApi = {
  groups: () =>
    vscode.window.tabGroups.all.map((g) => ({
      column: g.viewColumn,
      active: g.isActive,
      tabs: g.tabs.map((t) => ({ uri: uriOf(t.input)?.toString(), active: t.isActive })),
    })),
  setLayout: async (layout) => void (await vscode.commands.executeCommand("vscode.setEditorLayout", layout)),
  open: (uri, column, position) => openEditor(vscode.Uri.parse(uri, true), column, position),
  pin: async () => void (await vscode.commands.executeCommand("workbench.action.pinEditor")),
  moveTo: async (index) => void (await vscode.commands.executeCommand("moveActiveEditor", { to: "position", by: "tab", value: index + 1 })),
  focusColumn: async (column) => {
    const name = FOCUS[column - 1];
    if (name) await vscode.commands.executeCommand(`workbench.action.focus${name}EditorGroup`);
  },
};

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

  const positions = new Positions(context.workspaceState.get<[string, Position][]>(POSITIONS));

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
      "app-not-running": ["$(history) TabKeeper: app not running", "The TabKeeper app isn't running. Tabs are sent when it is. If you deleted its data, click to pair again."],
      paused: ["$(debug-pause) TabKeeper: paused", "Tracking is paused in the TabKeeper app."],
      ok: ["$(history)", "TabKeeper is keeping this window's tabs."],
      error: ["$(warning) TabKeeper", "The TabKeeper app refused the last snapshot. See the app for details."],
    };
    [status.text, status.tooltip] = text[s];
    status.command = s === "not-paired" || s === "app-not-running" ? "tabkeeper.pair" : undefined;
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
    reopen: (tabs, _newWindow, view) => reopenEditors(editorApi, tabs, view),
  });
  const hasWebSocket = typeof (globalThis as { WebSocket?: unknown }).WebSocket === "function";

  const tracker = new EditorTracker({
    transport,
    token: async () => (await secrets.get(TOKEN)) ?? undefined,
    capture: async (trigger: Trigger, buffered: boolean) => {
      vscode.window.visibleTextEditors.forEach((e) => notePosition(positions, e));
      void context.workspaceState.update(POSITIONS, positions.entries());
      return buildSnapshot({
        clientId,
        sessionId,
        source: sourceFor(vscode.env.appName, vscode.workspace.name, projectFor(projectUris(), await readView())),
        groups: readGroups(positions),
        focused: vscode.window.state.focused,
        trigger,
        now: Date.now(),
        buffered,
      });
    },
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
    const oldKey = await secrets.get(SERVER_KEY);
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
      if (oldKey && !(await secrets.get(SERVER_KEY))) await secrets.store(SERVER_KEY, oldKey);
      const msg =
        e instanceof TransportError && e.kind === "bad_pairing_code"
          ? "That code is wrong or has expired. Get a new one in the TabKeeper app."
          : e instanceof TransportError && e.kind === "app_not_running"
            ? "The TabKeeper app isn't running."
            : "Pairing failed.";
      void vscode.window.showErrorMessage(`TabKeeper: ${msg}`);
    }
  };

  const moved = (e: vscode.TextEditor) => {
    if (notePosition(positions, e)) tracker.onChange(POSITION_DEBOUNCE_MS);
  };
  const heartbeat = setInterval(() => void tracker.send("heartbeat"), HEARTBEAT_MS);
  context.subscriptions.push(
    status,
    { dispose: () => clearInterval(heartbeat) },
    { dispose: () => live.close() },
    vscode.window.tabGroups.onDidChangeTabs(() => tracker.onChange()),
    vscode.window.tabGroups.onDidChangeTabGroups(() => tracker.onChange()),
    vscode.window.onDidChangeTextEditorSelection((e) => moved(e.textEditor)),
    vscode.window.onDidChangeTextEditorVisibleRanges((e) => moved(e.textEditor)),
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
