import { describe, expect, it } from "vitest";
import { viewFor } from "../src/popup/view";

describe("popup view", () => {
  it("needs pairing shows the code form only", () => {
    const v = viewFor({ state: "needs_pairing", paused: false, lastResult: null, buffered: 0 }, 0);
    expect(v).toMatchObject({ headline: "Needs pairing", showPairing: true, showActions: false, tone: "off" });
  });
  it("app not running", () => {
    expect(viewFor({ state: "app_not_running", paused: false, lastResult: null, buffered: 0 }, 0)).toMatchObject({ headline: "App not running", tone: "warn", showPairing: true });
  });
  it("paired shows last snapshot time and count", () => {
    const v = viewFor({ state: "paired", paused: false, lastResult: { at: 1000, state: "paired", tabCount: 7 }, buffered: 0 }, 13_000);
    expect(v).toMatchObject({ headline: "Connected", tone: "ok", showActions: true });
    expect(v.detail).toBe("Last snapshot 12s ago, 7 tabs");
  });
  it("app not running mentions buffered snapshots", () => {
    expect(viewFor({ state: "app_not_running", paused: false, lastResult: null, buffered: 3 }, 0).detail).toMatch(/3 snapshots are saved here/);
  });
  it("paused", () => {
    expect(viewFor({ state: "paired", paused: true, lastResult: null, buffered: 0 }, 0)).toMatchObject({ headline: "Paused", tone: "warn" });
  });
});
