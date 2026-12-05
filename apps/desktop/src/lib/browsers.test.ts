import { describe, expect, it } from "vitest";
import type { TimelineEntry } from "../backend";
import { browserKeyOf, browserSnapshotFor } from "./browsers";

const entry = (id: number, createdAt: number, over: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id,
  createdAt,
  lastSeenAt: createdAt,
  browser: "chrome",
  clientId: "c1",
  sourceKind: "browser",
  sourceName: null,
  sourceApp: null,
  tabCount: 3,
  windowCount: 1,
  isPinned: false,
  isPreClose: false,
  note: null,
  added: 0,
  removed: 0,
  topDomains: [],
  ...over,
});

describe("browsers", () => {
  it("recognises browsers by bundle id or exe name", () => {
    expect(browserKeyOf({ appId: "com.google.Chrome", exePath: "/Applications/Google Chrome.app" })).toBe("chrome");
    expect(browserKeyOf({ appId: null, exePath: "C:\\Program Files\\Microsoft\\Edge\\msedge.exe" })).toBe("edge");
    expect(browserKeyOf({ appId: "com.apple.TextEdit", exePath: "/System/Applications/TextEdit.app" })).toBeNull();
  });

  it("picks the browser's snapshot from that moment, else its newest", () => {
    const tl = [
      entry(1, 100),
      entry(2, 200),
      entry(3, 300, { tabCount: 0 }),
      entry(4, 400),
      entry(5, 150, { browser: "safari" }),
      entry(6, 160, { sourceKind: "editor" }),
      entry(7, 170, { browser: "unknown", sourceApp: "vivaldi" }),
    ];
    expect(browserSnapshotFor(tl, "chrome", 250)?.id).toBe(2);
    expect(browserSnapshotFor(tl, "chrome", 50)?.id).toBe(4);
    expect(browserSnapshotFor(tl, "vivaldi", 999)?.id).toBe(7);
    expect(browserSnapshotFor(tl, "firefox", 999)).toBeNull();
  });
});
