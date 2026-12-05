import { describe, expect, it, vi } from "vitest";
import { TransportError, type Transport } from "@tabkeeper/client";
import type { SnapshotPush } from "@tabkeeper/shared";
import { appIdFor, buildSnapshot, isReopenable, sessionIdFor, sourceFor, windowClientId } from "../src/model";
import { reopenEditors } from "../src/reopen";
import { EditorTracker } from "../src/tracker";

const INSTALL = "vscode-0123456789abcdef0123456789abcdef";

describe("model", () => {
  it("knows VS Code and its forks, and slugs the rest", () => {
    expect(appIdFor("Visual Studio Code")).toBe("vscode");
    expect(appIdFor("Visual Studio Code - Insiders")).toBe("vscode-insiders");
    expect(appIdFor("Cursor")).toBe("cursor");
    expect(appIdFor("Windsurf")).toBe("windsurf");
    expect(appIdFor("VSCodium")).toBe("vscodium");
    expect(appIdFor("Some Fork!")).toBe("some-fork");
    expect(sourceFor("Cursor", "api")).toEqual({ kind: "editor", app: "cursor", name: "Cursor · api" });
    expect(sourceFor("Cursor", undefined).name).toBe("Cursor · No folder");
  });

  it("gives each workspace a stable sub-client id that the app accepts", () => {
    const a = windowClientId(INSTALL, "file:///Users/me/api");
    expect(a).toBe(windowClientId(INSTALL, "file:///Users/me/api"));
    expect(a).not.toBe(windowClientId(INSTALL, "file:///Users/me/web"));
    expect(a).toMatch(new RegExp(`^${INSTALL}-w[0-9a-f]{12}$`));
    expect(a.length).toBeLessThanOrEqual(64);
    expect(windowClientId(INSTALL, undefined)).toBe(`${INSTALL}-wempty`);
  });

  it("fits VS Code's session id to the protocol's id rule", () => {
    expect(sessionIdFor("6f1c2b7e-1234-4bcd-9abc-1d2e3f4a5b6c1733400000000")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(sessionIdFor("a.b")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("records file-backed tabs per column and leaves out the rest", () => {
    const s = buildSnapshot({
      clientId: windowClientId(INSTALL, "file:///Users/me/api"),
      sessionId: "sess-00000001",
      source: sourceFor("Visual Studio Code", "api"),
      focused: true,
      trigger: "change",
      now: 1000,
      groups: [
        {
          column: 1,
          tabs: [
            { label: "main.rs", uri: "file:///Users/me/api/src/main.rs", active: true, pinned: true },
            { label: "Untitled-1", uri: "untitled:Untitled-1", active: false, pinned: false },
            { label: "Settings", active: false, pinned: false },
          ],
        },
        { column: 2, tabs: [{ label: "lib.rs", uri: "vscode-remote://ssh-remote%2Bbox/home/me/lib.rs", active: true, pinned: false }] },
      ],
    });
    expect(s.tabs.map((t) => [t.url, t.groupId, t.index, t.pinned])).toEqual([
      ["file:///Users/me/api/src/main.rs", 1, 0, true],
      ["vscode-remote://ssh-remote%2Bbox/home/me/lib.rs", 2, 0, false],
    ]);
    expect(s.source?.kind).toBe("editor");
    expect(s.browser).toBe("unknown");
  });
});

describe("reopen", () => {
  it("opens recorded kinds of tabs only and reports each", async () => {
    const opened: string[] = [];
    const api = {
      open: vi.fn(async (uri: string) => {
        if (uri.endsWith("gone.rs")) throw new Error("file not found");
        opened.push(uri);
      }),
    };
    const t = (url: string) => ({ url, pinned: false, windowKey: 1 });
    const r = await reopenEditors(api, [t("file:///a.rs"), t("command:workbench.action.terminal.new"), t("file:///gone.rs")]);
    expect(opened).toEqual(["file:///a.rs"]);
    expect(r.map((x) => x.ok)).toEqual([true, false, false]);
    expect(isReopenable("command:x")).toBe(false);
    expect(isReopenable("javascript:alert(1)")).toBe(false);
  });
});

describe("tracker", () => {
  const snap = (buffered: boolean) => ({ buffered }) as SnapshotPush;

  it("marks the first snapshot after the app was away as buffered", async () => {
    let up = false;
    const sent: SnapshotPush[] = [];
    const transport = {
      sendSnapshot: vi.fn(async (_t: string, s: SnapshotPush) => {
        if (!up) throw new TransportError("app_not_running", "x");
        sent.push(s);
        return { snapshotId: 1, deduped: false, paused: false };
      }),
    } as unknown as Transport;
    const statuses: string[] = [];
    const tr = new EditorTracker({ transport, token: async () => "tok", capture: (_t, b) => snap(b), onStatus: (s) => statuses.push(s) });
    await tr.send("change");
    up = true;
    await tr.send("heartbeat");
    await tr.send("heartbeat");
    expect(sent.map((s) => s.buffered)).toEqual([true, false]);
    expect(statuses).toEqual(["app-not-running", "ok", "ok"]);
  });

  it("sends nothing until paired, and debounces changes", async () => {
    const transport = { sendSnapshot: vi.fn() } as unknown as Transport;
    const timers: (() => void)[] = [];
    const tr = new EditorTracker({
      transport,
      token: async () => undefined,
      capture: () => snap(false),
      schedule: (fn) => timers.push(fn),
      cancel: () => timers.pop(),
    });
    tr.onChange();
    tr.onChange();
    expect(timers.length).toBe(1);
    timers[0]!();
    await tr.send("manual");
    expect(transport.sendSnapshot).not.toHaveBeenCalled();
    expect(tr.status).toBe("not-paired");
  });
});
