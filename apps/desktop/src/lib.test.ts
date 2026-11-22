import { describe, expect, it } from "vitest";
import type { TabRow } from "./backend";
import { domainOf, groupByWindow, timeAgo } from "./lib";

const t = (windowOrder: number, tabIndex: number): TabRow => ({
  id: windowOrder * 100 + tabIndex, snapshotId: 1, browserWindowId: 9, windowOrder, tabIndex,
  url: "https://a.com", normalizedUrl: "https://a.com", title: "", isActive: false, isPinnedTab: false,
  groupId: null, groupTitle: null, groupColor: null, flags: 0, faviconId: null,
});

describe("ui helpers", () => {
  it("groups by window order and sorts tabs", () => {
    const g = groupByWindow([t(1, 1), t(0, 2), t(1, 0), t(0, 0)]);
    expect(g.map((w) => w.windowOrder)).toEqual([0, 1]);
    expect(g[0]!.tabs.map((x) => x.tabIndex)).toEqual([0, 2]);
    expect(g[1]!.tabs.map((x) => x.tabIndex)).toEqual([0, 1]);
  });
  it("domainOf tolerates junk", () => {
    expect(domainOf("https://Docs.rs/x")).toBe("docs.rs");
    expect(domainOf("nope")).toBe("nope");
  });
  it("timeAgo", () => {
    expect(timeAgo(1000, 13_000)).toBe("12s ago");
    expect(timeAgo(0, 5 * 60_000)).toBe("5m ago");
  });
});
