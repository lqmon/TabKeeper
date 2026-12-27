// End to end: the bundled extension (dist/extension.cjs) against the real loopback server
// (examples/headless_server.rs). A stand-in `vscode` module plays the editor: pair with the code,
// "restart" the window with fewer tabs, wait for the recovery, and check the app's reopen command
// arrives over the WebSocket and opens exactly the missing files.
//
//   pnpm --filter tabkeeper-vscode test:e2e
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const manifest = join(root, "apps/desktop/src-tauri/Cargo.toml");

execFileSync("cargo", ["build", "--quiet", "--manifest-path", manifest, "--example", "headless_server"], { stdio: "inherit" });
const dataDir = mkdtempSync(join(tmpdir(), "tk-editor-e2e-"));
const server = spawn(join(root, "apps/desktop/src-tauri/target/debug/examples/headless_server"), {
  env: { ...process.env, TABKEEPER_DATA_DIR: dataDir },
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = [];
const waiters = [];
createInterface({ input: server.stdout }).on("line", (l) => {
  const v = JSON.parse(l);
  lines.push(v);
  for (const w of [...waiters]) {
    if (!w.test(v)) continue;
    waiters.splice(waiters.indexOf(w), 1);
    w.resolve(v);
  }
});
function waitFor(test, ms = 30_000, what = "event") {
  const hit = lines.find(test);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const w = { test, resolve };
    waiters.push(w);
    setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms).unref();
  });
}
const { pairingCode } = await waitFor((v) => v.pairingCode, 60_000, "server start");

// --- the stand-in editor -------------------------------------------------------------------
class TabInputText {
  constructor(uri) {
    this.uri = uri;
  }
}
class Never {}
const Uri = {
  parse: (s) => ({ toString: () => s, scheme: s.slice(0, s.indexOf(":")) }),
};
const editor = {
  groups: [],
  sessionId: "",
  opened: [],
  commands: new Map(),
  listeners: [],
  inputBox: undefined,
};
const secretsStore = new Map();
const secretListeners = [];
const globalStore = new Map();
const vscode = {
  TabInputText,
  TabInputNotebook: Never,
  TabInputCustom: Never,
  TabInputTextDiff: Never,
  TabInputNotebookDiff: Never,
  Uri,
  StatusBarAlignment: { Right: 2 },
  env: {
    appName: "Visual Studio Code",
    get sessionId() {
      return editor.sessionId;
    },
  },
  workspace: { name: "api", workspaceFile: undefined, workspaceFolders: [{ uri: Uri.parse("file:///Users/me/api") }] },
  window: {
    state: { focused: true },
    tabGroups: {
      get all() {
        return editor.groups.map((g, i) => ({
          viewColumn: i + 1,
          tabs: g.map((u, j) => ({ label: u.split("/").pop(), input: new TabInputText(Uri.parse(u)), isActive: j === 0, isPinned: false })),
        }));
      },
      onDidChangeTabs: (f) => (editor.listeners.push(f), { dispose() {} }),
      onDidChangeTabGroups: () => ({ dispose() {} }),
    },
    createStatusBarItem: () => ({ show() {}, dispose() {} }),
    showInputBox: async () => editor.inputBox,
    showInformationMessage: async () => undefined,
    showErrorMessage: async (m) => console.error("extension error:", m),
  },
  commands: {
    registerCommand: (id, f) => (editor.commands.set(id, f), { dispose: () => editor.commands.delete(id) }),
    executeCommand: async (id, uri) => {
      assert.equal(id, "vscode.open");
      editor.opened.push(uri.toString());
    },
  },
};
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === "vscode" ? vscode : realLoad.call(this, request, ...rest);
};
const ext = createRequire(import.meta.url)(join(here, "../dist/extension.cjs"));

function context() {
  return {
    subscriptions: [],
    extension: { id: "tabkeeper.tabkeeper-vscode", packageJSON: { version: "0.2.0" } },
    globalState: { get: (k) => globalStore.get(k), update: async (k, v) => void globalStore.set(k, v) },
    secrets: {
      get: async (k) => secretsStore.get(k),
      store: async (k, v) => {
        secretsStore.set(k, v);
        secretListeners.forEach((f) => f({ key: k }));
      },
      delete: async (k) => void secretsStore.delete(k),
      onDidChange: (f) => (secretListeners.push(f), { dispose: () => secretListeners.splice(secretListeners.indexOf(f), 1) }),
    },
  };
}

const FILES = ["src/main.rs", "src/lib.rs", "src/db.rs", "README.md", "Cargo.toml"].map((f) => `file:///Users/me/api/${f}`);
let failed = false;
try {
  // Session 1: five files in two columns. Pair, then let it settle.
  editor.sessionId = "11111111-aaaa-bbbb-cccc-000000000001";
  editor.groups = [FILES.slice(0, 3), FILES.slice(3)];
  let ctx = context();
  await ext.activate(ctx);
  editor.inputBox = pairingCode;
  await editor.commands.get("tabkeeper.pair")();
  const first = await waitFor((v) => v.type === "snapshotStored" && v.tabCount === 5, 10_000, "first snapshot");
  assert.match(first.clientId, /^vscode-[0-9a-f]{32}-w[0-9a-f]{12}$/, "writes as the window's sub-client");
  await editor.commands.get("tabkeeper.snapshotNow")();

  // Quit and restart: only two files came back.
  ctx.subscriptions.forEach((d) => d.dispose());
  editor.sessionId = "22222222-aaaa-bbbb-cccc-000000000002";
  editor.groups = [[FILES[0], FILES[3]]];
  ctx = context();
  await ext.activate(ctx);
  const rec = await waitFor((v) => v.type === "recoveryAvailable", 30_000, "recovery");
  assert.equal(rec.sourceKind, "editor");
  assert.equal(rec.sourceName, "Visual Studio Code · api");
  assert.deepEqual([rec.tabsBefore, rec.tabsNow, rec.missing], [5, 2, 3]);

  // The live channel is up after the first delivery; the app's reopen goes through it.
  await new Promise((r) => setTimeout(r, 500));
  server.stdin.write(`restore-missing ${rec.recoveryId}\n`);
  const { restore } = await waitFor((v) => v.restore, 15_000, "restore outcome");
  assert.equal(restore.via, "extension");
  assert.equal(restore.opened.length, 3);
  assert.deepEqual(editor.opened.sort(), [FILES[1], FILES[2], FILES[4]].sort());
  ctx.subscriptions.forEach((d) => d.dispose());
  console.log("editor e2e passed: pair, restart with 3 missing, recovery named for the editor, reopen over the live channel");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  // Windows can't delete the database while the server still has it open.
  const gone = new Promise((r) => server.once("exit", r));
  server.kill();
  await gone;
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  process.exit(failed ? 1 : 0);
}
