import { describe, expect, it, vi } from "vitest";
import type { ReopenTab } from "@tabkeeper/shared";
import { reopenTabs, type TabsApi } from "../src/background/reopen";

function fakeApi(opts: { focused?: number | null; failUrl?: string; groups?: boolean } = {}) {
  let nextWindow = 100;
  let nextTab = 1;
  const log: string[] = [];
  const api: TabsApi = {
    createWindow: vi.fn(async (url: string) => {
      const w = nextWindow++;
      log.push(`window ${w} ${url}`);
      return { windowId: w, tabId: nextTab++ };
    }),
    lastFocusedWindow: vi.fn(async () => (opts.focused === undefined ? 7 : opts.focused)),
    createTab: vi.fn(async ({ windowId, url, pinned }) => {
      if (url === opts.failUrl) throw new Error("Cannot open that URL");
      log.push(`tab ${windowId} ${url}${pinned ? " pinned" : ""}`);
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

  it("works without tab group support (Firefox)", async () => {
    const { api } = fakeApi({ groups: false });
    const r = await reopenTabs(api, [t("https://a.com", 0, { groupTitle: "Work", groupColor: "red" })], false);
    expect(r[0]!.ok).toBe(true);
  });
});
