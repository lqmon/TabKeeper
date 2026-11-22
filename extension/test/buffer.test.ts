import { describe, expect, it } from "vitest";
import type { SnapshotPush } from "@tabkeeper/shared";
import { addToBuffer } from "../src/lib/buffer";

const snap = (session: string, at: number, urls: string[], closing = false): SnapshotPush => ({
  protocol: 1, clientId: "client-1234", browser: "chrome", browserSessionId: session, trigger: "change", capturedAt: at,
  buffered: false, closing, windows: [],
  tabs: urls.map((url, index) => ({ windowId: 1, index, url, title: "", active: false, pinned: false, discarded: false, status: "complete", broken: false })),
  favicons: [{ domain: "a.com", dataUrl: "data:image/png;base64,AA==" }],
});

describe("addToBuffer", () => {
  it("marks buffered, strips favicons, keeps capture time", () => {
    const b = addToBuffer([], snap("s1", 5, ["https://a.com"]));
    expect(b[0]).toMatchObject({ buffered: true, capturedAt: 5 });
    expect(b[0]!.favicons).toBeUndefined();
  });

  it("collapses consecutive identical snapshots, keeping the earliest", () => {
    let b = addToBuffer([], snap("s1", 1, ["https://a.com"]));
    b = addToBuffer(b, snap("s1", 2, ["https://a.com"]));
    expect(b.map((s) => s.capturedAt)).toEqual([1]);
    b = addToBuffer(b, snap("s2", 3, ["https://a.com"]));
    expect(b).toHaveLength(2);
  });

  it("evicts oldest but protects each session's last non-closing snapshot", () => {
    let b: SnapshotPush[] = [];
    b = addToBuffer(b, snap("s1", 1, ["https://1.com"]), 3);
    b = addToBuffer(b, snap("s1", 2, ["https://2.com"]), 3);
    b = addToBuffer(b, snap("s1", 3, ["https://shrinking.com"], true), 3);
    b = addToBuffer(b, snap("s2", 4, ["https://4.com"]), 3);
    b = addToBuffer(b, snap("s2", 5, ["https://5.com"]), 3);
    // s1@2 is s1's last non-closing snapshot (the recovery baseline) and survives; s1@1 and the
    // closing s1@3 are evicted first.
    expect(b.map((s) => s.capturedAt)).toEqual([2, 4, 5]);
  });
});
