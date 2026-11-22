import { describe, expect, it } from "vitest";
import { asMarkdown, bytes, domainOf, groupByWindow, timeAgo } from "./format";
import { glyphFor, hashString } from "./glyph";

describe("format", () => {
  it("domainOf drops www and tolerates junk", () => {
    expect(domainOf("https://www.Example.com/x")).toBe("example.com");
    expect(domainOf("http://localhost:5173/")).toBe("localhost:5173");
    expect(domainOf("nope")).toBe("nope");
  });
  it("timeAgo", () => {
    expect(timeAgo(1000, 13_000)).toBe("12s ago");
    expect(timeAgo(0, 5 * 60_000)).toBe("5m ago");
    expect(timeAgo(0, 3 * 86_400_000)).toBe("3d ago");
  });
  it("groups by window and sorts tabs", () => {
    const t = (w: number, i: number) => ({ windowOrder: w, tabIndex: i });
    const g = groupByWindow([t(1, 1), t(0, 2), t(1, 0), t(0, 0)]);
    expect(g.map((w) => [w.windowOrder, w.tabs.map((x) => x.tabIndex)])).toEqual([[0, [0, 2]], [1, [0, 1]]]);
  });
  it("copies as markdown with escaped brackets", () => {
    expect(asMarkdown([{ title: "A [beta]", url: "https://a.com" }])).toBe("- [A \\[beta\\]](https://a.com)");
  });
  it("bytes", () => expect(bytes(18_734_592)).toBe("17.9 MB"));
});

describe("glyph", () => {
  it("is deterministic per domain and ignores www", () => {
    expect(glyphFor("www.github.com")).toEqual(glyphFor("github.com"));
    expect(glyphFor("github.com").letter).toBe("G");
    expect(hashString("a")).not.toBe(hashString("b"));
  });
});
