import { describe, expect, it } from "vitest";
import { buildTabs, type RawTab, type RawWindow } from "../src/background/snapshot";

const tab = (windowId: number, index: number, url: string, extra: Partial<RawTab> = {}): RawTab => ({
  windowId, index, url, title: url, active: index === 0, pinned: false, incognito: false, status: "complete", ...extra,
});
const opts = { includeInternalPages: false, includePrivateWindows: false };

describe("buildTabs", () => {
  it("orders windows as given and drops junk tabs", () => {
    const windows: RawWindow[] = [
      { id: 9, focused: false, incognito: false, type: "normal", tabs: [tab(9, 0, "https://a.com"), tab(9, 1, "chrome://newtab/")] },
      { id: 3, focused: true, incognito: false, type: "normal", tabs: [tab(3, 0, "https://b.com")] },
    ];
    const r = buildTabs(windows, [], opts);
    expect(r.windows.map((w) => [w.id, w.order])).toEqual([[9, 0], [3, 1]]);
    expect(r.tabs.map((t) => t.url)).toEqual(["https://a.com", "https://b.com"]);
  });

  it("records where windows are, as whole numbers", () => {
    const at = { left: -720.4, top: 25, width: 720, height: 875 };
    const windows: RawWindow[] = [{ id: 1, focused: true, incognito: false, ...at, tabs: [] }, { id: 2, focused: false, incognito: false, tabs: [] }];
    expect(buildTabs(windows, [], opts).windows.map((w) => w.bounds)).toEqual([{ ...at, left: -720 }, undefined]);
  });

  it("skips private windows and tabs unless enabled", () => {
    const windows: RawWindow[] = [
      { id: 1, focused: true, incognito: false, tabs: [tab(1, 0, "https://a.com")] },
      { id: 2, focused: false, incognito: true, tabs: [tab(2, 0, "https://secret.com", { incognito: true })] },
    ];
    expect(buildTabs(windows, [], opts).tabs).toHaveLength(1);
    expect(buildTabs(windows, [], { ...opts, includePrivateWindows: true }).tabs).toHaveLength(2);
  });

  it("skips popup and devtools windows", () => {
    const windows: RawWindow[] = [{ id: 1, focused: true, incognito: false, type: "popup", tabs: [tab(1, 0, "https://a.com")] }];
    expect(buildTabs(windows, [], opts).tabs).toHaveLength(0);
  });

  it("attaches tab group title and color, ignores ungrouped (-1)", () => {
    const windows: RawWindow[] = [
      { id: 1, focused: true, incognito: false, tabs: [tab(1, 0, "https://a.com", { groupId: 5 }), tab(1, 1, "https://b.com", { groupId: -1 })] },
    ];
    const r = buildTabs(windows, [{ id: 5, title: "Work", color: "blue" }], opts);
    expect(r.tabs[0]).toMatchObject({ groupId: 5, groupTitle: "Work", groupColor: "blue" });
    expect(r.tabs[1]).toMatchObject({ groupId: null, groupTitle: null, groupColor: null });
  });

  it("uses pendingUrl while navigating and maps status/discarded", () => {
    const windows: RawWindow[] = [
      { id: 1, focused: true, incognito: false, tabs: [tab(1, 0, "", { pendingUrl: "https://next.com", status: "loading" }), tab(1, 1, "https://d.com", { discarded: true })] },
    ];
    const r = buildTabs(windows, [], opts);
    expect(r.tabs[0]).toMatchObject({ url: "https://next.com", status: "loading" });
    expect(r.tabs[1]).toMatchObject({ discarded: true, status: "unloaded", broken: false });
  });

  it("flags broken tabs", () => {
    const windows: RawWindow[] = [{ id: 1, focused: true, incognito: false, tabs: [tab(1, 0, "chrome-error://chromewebdata/", { title: "This site can’t be reached" })] }];
    expect(buildTabs(windows, [], opts).tabs[0]!.broken).toBe(true);
  });
});

describe("closed tabs", async () => {
  const { flattenClosed, toMs } = await import("../src/background/closed");
  const opts = { includeInternalPages: false, includePrivateWindows: false };
  it("converts Chrome seconds to ms and keeps Firefox ms", () => {
    expect(toMs(1_763_800_000, 0)).toBe(1_763_800_000_000);
    expect(toMs(1_763_800_000_123, 0)).toBe(1_763_800_000_123);
  });
  it("flattens closed windows, drops junk and private tabs", () => {
    const list = flattenClosed([
      { lastModified: 2, tab: { url: "https://a.com", title: "A" } },
      { lastModified: 1, window: { tabs: [{ url: "https://b.com", title: "B" }, { url: "chrome://newtab/" }] } },
      { lastModified: 1, tab: { url: "https://secret.com", incognito: true } },
    ], opts, 0);
    expect(list.map((c) => [c.url, c.closedAt])).toEqual([["https://a.com", 2000], ["https://b.com", 1000]]);
  });
});

describe("favicon URL safety", async () => {
  const { isSafeFaviconUrl } = await import("../src/background/favicon");
  it("fetches only data: and https icons on public hosts", () => {
    for (const ok of ["data:image/png;base64,AA==", "https://github.com/favicon.ico", "https://cdn.example.org/i.png"]) expect(isSafeFaviconUrl(ok), ok).toBe(true);
    for (const bad of ["http://example.com/f.ico", "https://127.0.0.1:47653/v1/status", "https://localhost/x", "https://192.168.1.1/admin", "https://10.0.0.5/", "https://[::1]/", "https://printer.local/", "https://intranet/", "https://u:p@example.com/", "javascript:alert(1)"]) expect(isSafeFaviconUrl(bad), bad).toBe(false);
  });
});
