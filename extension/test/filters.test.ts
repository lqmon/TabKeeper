import { describe, expect, it } from "vitest";
import { clip, isBrokenTab, isTrackableUrl } from "../src/lib/filters";

const off = { includeInternalPages: false };
const on = { includeInternalPages: true };

describe("isTrackableUrl", () => {
  it("skips empty, new-tab and internal pages by default", () => {
    for (const u of [undefined, "", "  ", "chrome://newtab/", "about:newtab", "about:blank", "chrome://settings", "edge://flags", "brave://rewards", "devtools://devtools/x", "about:config", "chrome-extension://abc/popup.html"]) {
      expect(isTrackableUrl(u, off), String(u)).toBe(false);
    }
  });
  it("includes internal pages when the setting is on, but never new-tab pages", () => {
    expect(isTrackableUrl("chrome://settings", on)).toBe(true);
    expect(isTrackableUrl("chrome://newtab/", on)).toBe(false);
  });
  it("keeps error pages and ordinary URLs", () => {
    expect(isTrackableUrl("chrome-error://chromewebdata/", off)).toBe(true);
    expect(isTrackableUrl("about:neterror?e=dnsNotFound", off)).toBe(true);
    expect(isTrackableUrl("https://example.com", off)).toBe(true);
    expect(isTrackableUrl("file:///home/me/a.pdf", off)).toBe(true);
  });
});

describe("isBrokenTab", () => {
  it("flags browser error pages by URL", () => {
    expect(isBrokenTab({ url: "chrome-error://chromewebdata/" })).toBe(true);
    expect(isBrokenTab({ url: "about:neterror?e=connectionFailure" })).toBe(true);
  });
  it("flags common error titles", () => {
    for (const title of ["This site can’t be reached", "This site can't be reached", "Server Not Found", "Unable to connect", "Problem loading page"]) {
      expect(isBrokenTab({ url: "https://a.com", title, status: "complete" }), title).toBe(true);
    }
  });
  it("flags about:blank only when a real URL was recorded before", () => {
    expect(isBrokenTab({ url: "about:blank" })).toBe(false);
    expect(isBrokenTab({ url: "about:blank" }, "https://a.com")).toBe(true);
  });
  it("flags an empty title after loading only with prior history", () => {
    expect(isBrokenTab({ url: "https://a.com", title: "", status: "complete" })).toBe(false);
    expect(isBrokenTab({ url: "https://a.com", title: "", status: "complete" }, "https://a.com")).toBe(true);
    expect(isBrokenTab({ url: "https://a.com", title: "", status: "loading" }, "https://a.com")).toBe(false);
  });
  it("does not treat discarded tabs as broken", () => {
    expect(isBrokenTab({ url: "https://a.com", title: "", discarded: true, status: "unloaded" }, "https://a.com")).toBe(false);
    expect(isBrokenTab({ url: "https://a.com", title: "A", discarded: true })).toBe(false);
  });
});

it("clips by characters without cutting an emoji in half", () => {
  expect(clip("ab😀cd", 3)).toBe("ab😀");
  expect(clip("あ".repeat(10), 10)).toBe("あ".repeat(10));
});
