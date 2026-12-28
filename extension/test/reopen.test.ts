import { describe, expect, it, vi } from "vitest";
import type { Bounds, ReopenTab } from "@tabkeeper/shared";
import { reopenTabs, type TabsApi } from "../src/background/reopen";

function fakeApi(opts: { focused?: number | null; failUrl?: string; groups?: boolean; open?: number[]; closed?: Record<string, number>; windows?: { sessionId: string; urls: string[] }[] } = {}) {
  let nextWindow = 100;
  let nextTab = 1;
  const log: string[] = [];
  const api: TabsApi = {
    createWindow: vi.fn(async (c: { url: string } | { tabId: number }, b: Bounds | null) => {
      const w = nextWindow++;
      log.push(`window ${w} ${"url" in c ? c.url : `tab#${c.tabId}`}${b ? ` at ${b.left},${b.top}` : ""}`);
      return { windowId: w, tabId: "url" in c ? nextTab++ : c.tabId };
    }),
    closedWindows: vi.fn(async () => opts.windows ?? []),
    undoCloseWindow: vi.fn(async (id: string) => void log.push(`undo window ${id}`)),
    openWindows: vi.fn(async () => opts.open ?? [7]),
    closedTabs: vi.fn(async () => new Map(Object.keys(opts.closed ?? {}).map((u) => [u, [u]]))),
    undoClose: vi.fn(async (id: string) => {
      const windowId = opts.closed![id]!;
      log.push(`undo ${windowId} ${id}`);
      return { windowId, tabId: nextTab++ };
    }),
    moveTab: vi.fn(async (id: number, w: number, index: number) => void log.push(`move ${id} to ${w}:${index}`)),
    activate: vi.fn(async (id: number) => void log.push(`activate ${id}`)),
    lastFocusedWindow: vi.fn(async () => (opts.focused === undefined ? 7 : opts.focused)),
    createTab: vi.fn(async ({ windowId, url, pinned, index }) => {
      if (url === opts.failUrl) throw new Error("Cannot open that URL");
      log.push(`tab ${windowId}${index === undefined ? "" : `:${index}`} ${url}${pinned ? " pinned" : ""}`);
      return nextTab++;
    }),
    setPinned: vi.fn(async (id: number) => void log.push(`pin ${id}`)),
    sleep: vi.fn(async () => {}),
  };
  if (opts.groups !== false) {
    api.group = vi.fn(async (w: number, ids: number[], title: string | null, color: string | null) => void log.push(`group ${w} [${ids}] ${title} ${color}`));
  }
  return { api, log };
}

const t = (url: string, windowKey = 0, extra: Partial<ReopenTab> = {}): ReopenTab => ({ url, pinned: false, windowKey, ...extra });

describe("reopenTabs", () => {
  it("opens into the focused window by default, in order, with a pause between tabs", async () => {
    const { api, log } = fakeApi();
    const r = await reopenTabs(api, [t("https://a.com", 0, { pinned: true }), t("https://b.com", 1)], false);
    expect(r).toEqual([{ url: "https://a.com", ok: true }, { url: "https://b.com", ok: true }]);
    expect(log).toEqual(["tab 7 https://a.com pinned", "tab 7 https://b.com"]);
    expect(api.sleep).toHaveBeenCalledTimes(1);
  });

  it("new windows mirror the original window grouping and keep pinned state", async () => {
    const { api, log } = fakeApi();
    await reopenTabs(api, [t("https://a.com", 0, { pinned: true }), t("https://b.com", 1), t("https://c.com", 0)], true);
    expect(log).toEqual(["window 100 https://a.com", "pin 1", "window 101 https://b.com", "tab 100 https://c.com"]);
  });

  it("opens a window when none is focused", async () => {
    const { api, log } = fakeApi({ focused: null });
    await reopenTabs(api, [t("https://a.com"), t("https://b.com")], false);
    expect(log).toEqual(["window 100 https://a.com", "tab 100 https://b.com"]);
  });

  it("recreates tab groups per window with title and color", async () => {
    const { api, log } = fakeApi();
    await reopenTabs(api, [
      t("https://a.com", 0, { groupTitle: "Work", groupColor: "blue" }),
      t("https://b.com", 0, { groupTitle: "Work", groupColor: "blue" }),
      t("https://c.com", 0),
    ], false);
    expect(log.at(-1)).toBe("group 7 [1,2] Work blue");
  });

  it("reports failures per tab and keeps going", async () => {
    const { api } = fakeApi({ failUrl: "chrome://settings" });
    const r = await reopenTabs(api, [t("chrome://settings"), t("https://ok.com")], false);
    expect(r[0]).toEqual({ url: "chrome://settings", ok: false, error: "Cannot open that URL" });
    expect(r[1]!.ok).toBe(true);
  });

  it("refuses script-carrying addresses but keeps going", async () => {
    const { api, log } = fakeApi();
    const r = await reopenTabs(api, [t("javascript:alert(1)"), t("data:text/html,<script>x</script>"), t("https://ok.com")], false);
    expect(r.map((x) => x.ok)).toEqual([false, false, true]);
    expect(log).toEqual(["tab 7 https://ok.com"]);
  });

  it("puts tabs back in the window they came from, and rebuilds the lost one where it was", async () => {
    const { api, log } = fakeApi({ focused: 9, open: [8, 9] });
    const bounds = { left: 720, top: 25, width: 720, height: 875 };
    await reopenTabs(api, [
      t("https://a.com", 0, { windowId: 8, index: 2, bounds }),
      t("https://b.com", 1, { index: 0, bounds }),
      t("https://c.com", 1, { index: 1, bounds, active: true }),
    ], true);
    expect(log).toEqual(["tab 8:2 https://a.com", "window 100 https://b.com at 720,25", "tab 100 https://c.com", "activate 3"]);
  });

  it("a home window that closed in the meantime is not used", async () => {
    const { api, log } = fakeApi({ focused: 9, open: [9] });
    await reopenTabs(api, [t("https://a.com", 0, { windowId: 8, index: 2 })], false);
    expect(log).toEqual(["tab 9 https://a.com"]);
  });

  it("lets the browser undo a close, and leaves the tab where the browser put it", async () => {
    const { api, log } = fakeApi({ closed: { "https://a.com": 8 } });
    const r = await reopenTabs(api, [t("https://a.com")], false);
    expect(r).toEqual([{ url: "https://a.com", ok: true }]);
    expect(log).toEqual(["undo 8 https://a.com"]);
  });

  it("moves an undone tab to its window, and a failed move is not a failure", async () => {
    const { api, log } = fakeApi({ closed: { "https://a.com": 7, "https://b.com": 7, "https://c.com": 7 }, open: [7, 8] });
    await reopenTabs(api, [t("https://a.com", 0, { windowId: 8, index: 3 }), t("https://b.com", 1), t("https://c.com", 1)], true);
    expect(log).toEqual(["undo 7 https://a.com", "move 1 to 8:3", "undo 7 https://b.com", "window 100 tab#2", "undo 7 https://c.com", "move 3 to 100:-1"]);
    api.closedTabs = async () => new Map([["https://a.com", ["https://a.com"]]]);
    api.moveTab = async () => { throw new Error("no"); };
    expect((await reopenTabs(api, [t("https://a.com", 0, { windowId: 8 })], false))[0]!.ok).toBe(true);
  });

  it("brings a whole missing window back at once, but only when exactly its tabs are asked for", async () => {
    const [a, b, c, d] = ["https://a.com", "https://b.com", "https://c.com", "https://d.com"] as const;
    const windows = [{ sessionId: "w1", urls: [b, a] }, { sessionId: "w2", urls: [c, "https://not-asked.com"] }];
    const tabs = [t(a, 0), t(b, 0), t(c, 1), t(d, 2, { windowId: 8 })];
    const { api, log } = fakeApi({ open: [8], windows });
    expect((await reopenTabs(api, tabs, true)).map((r) => [r.url, r.ok])).toEqual([[a, true], [b, true], [c, true], [d, true]]);
    expect(log).toEqual(["undo window w1", "window 100 https://c.com", "tab 8 https://d.com"]);
    api.undoCloseWindow = async () => { throw new Error("gone"); };
    api.closedWindows = async () => [{ sessionId: "w1", urls: [a] }];
    log.length = 0;
    expect((await reopenTabs(api, [t(a)], true))[0]!.ok).toBe(true);
    expect(log).toEqual(["window 101 https://a.com"]);
  });

  it("opens the address when the browser can't undo", async () => {
    const { api, log } = fakeApi({ closed: { "https://a.com": 8 } });
    api.undoClose = async () => { throw new Error("gone"); };
    await reopenTabs(api, [t("https://a.com")], false);
    expect(log).toEqual(["tab 7 https://a.com"]);
  });

  it("works without tab group support (Firefox)", async () => {
    const { api } = fakeApi({ groups: false });
    const r = await reopenTabs(api, [t("https://a.com", 0, { groupTitle: "Work", groupColor: "red" })], false);
    expect(r[0]!.ok).toBe(true);
  });
});
