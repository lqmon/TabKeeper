import { describe, expect, it, vi } from "vitest";
import { TransportError, type Transport } from "@tabkeeper/client";
import type { SnapshotPush } from "@tabkeeper/shared";
import { appIdFor, buildSnapshot, isReopenable, MAX_POSITIONS, parseView, Positions, projectFor, sessionIdFor, sourceFor, windowClientId } from "../src/model";
import { reopenEditors, type EditorApi } from "../src/reopen";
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

/** A window that behaves like VS Code's: columns of tabs, one active tab each, one active column. */
function fakeWindow(start: string[][] = [[]]) {
  const cols = start.map((tabs) => ({ tabs: tabs.map((uri) => ({ uri, pinned: false })), active: tabs[0] }));
  let focused = 1;
  const cursors: Record<string, unknown> = {};
  const api: EditorApi = {
    groups: () => cols.map((c, i) => ({ column: i + 1, active: focused === i + 1, tabs: c.tabs.map((t) => ({ uri: t.uri, active: t.uri === c.active })) })),
    setLayout: async (l) => {
      while (cols.length < (l as { groups: unknown[] }).groups.length) cols.push({ tabs: [], active: undefined });
    },
    open: async (uri, column, position) => {
      if (uri.endsWith("gone.rs")) throw new Error("file not found");
      const c = cols[(column ?? focused) - 1]!;
      if (!c.tabs.some((t) => t.uri === uri)) c.tabs.splice(c.tabs.findIndex((t) => t.uri === c.active) + 1, 0, { uri, pinned: false });
      c.active = uri;
      if (column) focused = column;
      if (position) cursors[uri] = position;
    },
    pin: async () => {
      const c = cols[focused - 1]!;
      c.tabs.find((t) => t.uri === c.active)!.pinned = true;
    },
    moveTo: async (index) => {
      const c = cols[focused - 1]!;
      const [t] = c.tabs.splice(c.tabs.findIndex((x) => x.uri === c.active), 1);
      c.tabs.splice(index, 0, t!);
    },
    focusColumn: async (column) => void (focused = column),
  };
  return { api, cursors, state: () => ({ cols: cols.map((c) => ({ tabs: c.tabs.map((t) => (t.pinned ? `*${t.uri}` : t.uri)), active: c.active })), focused }) };
}

describe("reopen", () => {
  const t = (url: string, column?: number, index?: number, more = {}) => ({ url, pinned: false, windowKey: 0, column, index, ...more });

  it("opens recorded kinds of tabs only and reports each", async () => {
    const w = fakeWindow();
    const r = await reopenEditors(w.api, [t("file:///a.rs"), t("command:workbench.action.terminal.new"), t("file:///gone.rs")]);
    expect(w.state().cols[0]!.tabs).toEqual(["file:///a.rs"]);
    expect(r.map((x) => x.ok)).toEqual([true, false, false]);
    expect(isReopenable("command:x")).toBe(false);
    expect(isReopenable("javascript:alert(1)")).toBe(false);
  });

  it("puts an empty window back exactly: split, order, pins, cursor, front files and focus", async () => {
    const w = fakeWindow();
    const at = { line: 41, character: 7, top: 30 };
    const sent = [t("file:///d", 2, 1), t("file:///b", 1, 1, { active: true, position: at }), t("file:///a", 1, 0, { pinned: true }), t("file:///c", 2, 0, { active: true })];
    const r = await reopenEditors(w.api, sent, JSON.stringify({ layout: { orientation: 0, groups: [{}, {}] }, columns: 2, focused: 1 }));
    expect(w.state()).toEqual({
      cols: [
        { tabs: ["*file:///a", "file:///b"], active: "file:///b" },
        { tabs: ["file:///c", "file:///d"], active: "file:///c" },
      ],
      focused: 1,
    });
    expect(w.cursors["file:///b"]).toEqual(at);
    expect(r.map((x) => x.url)).toEqual(sent.map((x) => x.url)); // the app matches results by position
  });

  it("fills the gaps of a window in use without changing what is in front", async () => {
    const w = fakeWindow([["file:///a", "file:///c"], ["file:///x"]]);
    await reopenEditors(w.api, [t("file:///b", 1, 1)], JSON.stringify({ layout: { groups: [{}] }, columns: 1, focused: 1 }));
    expect(w.state()).toEqual({ cols: [{ tabs: ["file:///a", "file:///b", "file:///c"], active: "file:///a" }, { tabs: ["file:///x"], active: "file:///x" }], focused: 1 });
  });
});

describe("project and positions", () => {
  it("keeps the project within the protocol's limits, and reads its own view back", () => {
    const view = { layout: { groups: [{ size: 0.5 }, { size: 0.5 }] }, columns: 2, focused: 2 };
    expect(parseView(projectFor(["file:///p"], view).view)).toEqual(view);
    const huge = projectFor(["file:///p"], { ...view, layout: { x: "y".repeat(9000) } });
    expect(parseView(huge.view)).toEqual({ layout: undefined, columns: 2, focused: 2 });
    expect(parseView("nonsense")).toEqual({ columns: 0 });
  });

  it("remembers the cursor per column and forgets the oldest", () => {
    const p = new Positions();
    expect(p.set(1, "file:///0", { line: 1, character: 2, top: 0 })).toBe(true);
    expect(p.set(1, "file:///0", { line: 1, character: 2, top: 0 })).toBe(false);
    for (let i = 1; i <= MAX_POSITIONS; i++) p.set(2, `file:///${i}`, { line: i, character: 0, top: 0 });
    expect(p.get(1, "file:///0")).toBeUndefined();
    expect(new Positions(p.entries()).get(2, "file:///7")?.line).toBe(7);
  });
});

describe("tracker", () => {
  const snap = (buffered: boolean) => ({ buffered, tabs: [] }) as unknown as SnapshotPush;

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

  it("sends an older app the snapshot without the fields it refuses, and asks again after a restart", async () => {
    let old = true;
    const sent: SnapshotPush[] = [];
    let calls = 0;
    let up = true;
    const transport = {
      sendSnapshot: vi.fn(async (_t: string, s: SnapshotPush) => {
        calls++;
        if (!up) throw new TransportError("app_not_running", "x");
        if (old && (s.source?.project || s.tabs.some((x) => "position" in x))) throw new TransportError("rejected", "400 bad_request: unknown field");
        sent.push(s);
        return { snapshotId: 1, deduped: false, paused: false };
      }),
    } as unknown as Transport;
    const rich = { source: { kind: "editor", app: "vscode", name: "x", project: { uris: ["file:///p"] } }, tabs: [{ url: "file:///p/a", position: { line: 1, character: 1, top: 0 } }] } as unknown as SnapshotPush;
    const tr = new EditorTracker({ transport, token: async () => "tok", capture: async () => rich });
    await tr.send("change");
    await tr.send("change");
    expect(calls).toBe(3); // refused once, then straight to the plain form
    expect(sent[1]).toEqual({ source: { kind: "editor", app: "vscode", name: "x" }, tabs: [{ url: "file:///p/a" }] });
    up = false;
    await tr.send("change");
    [up, old] = [true, false];
    await tr.send("change");
    expect(sent.at(-1)).toBe(rich);
  });
});
