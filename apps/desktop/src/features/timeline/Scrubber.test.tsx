import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import type { TimelineEntry } from "../../backend";
import { stepIndex } from "../../store/nav";
import { useApp } from "../../store/app";
import { layoutFor, nearestIndex, Scrubber, tickHeight } from "./Scrubber";

const e = (id: number, createdAt: number, extra: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id, createdAt, lastSeenAt: createdAt, browser: "chrome", clientId: "c", sourceKind: "browser", sourceName: null, sourceApp: null, tabCount: 5, windowCount: 1,
  isPinned: false, isPreClose: false, note: null, added: 0, removed: 0, topDomains: [], ...extra,
});

describe("scrubber math", () => {
  it("maps time linearly between padding and picks the nearest tick", () => {
    const list = [e(1, 0), e(2, 1000), e(3, 4000)];
    const l = layoutFor(list, 428);
    expect(l.x(0)).toBe(14);
    expect(l.x(4000)).toBe(414);
    expect(nearestIndex(list, l, 120)).toBe(1);
    expect(nearestIndex(list, l, 400)).toBe(2);
  });
  it("tick height grows with change and is capped", () => {
    expect(tickHeight(e(1, 0))).toBe(8);
    expect(tickHeight(e(1, 0, { added: 3 }))).toBeGreaterThan(8);
    expect(tickHeight(e(1, 0, { added: 10_000 }))).toBe(38);
  });
  it("steps clamp at both ends", () => {
    const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(stepIndex(list, 2, -5)).toBe(0);
    expect(stepIndex(list, 2, 5)).toBe(2);
    expect(stepIndex(list, null, 1)).toBe(2);
    expect(stepIndex([], null, 1)).toBeNull();
  });
});

describe("<Scrubber>", () => {
  beforeAll(async () => {
    await act(async () => {
      await useApp.getState().refresh();
      const t = useApp.getState().timeline;
      await useApp.getState().select(t[t.length - 1]!.id);
    });
  });

  it("is a slider with readable values and full keyboard control", async () => {
    render(<Scrubber />);
    const slider = screen.getByRole("slider", { name: "Snapshot timeline" });
    const n = useApp.getState().visible().length;
    expect(slider.getAttribute("aria-valuemax")).toBe(String(n - 1));
    expect(slider.getAttribute("aria-valuenow")).toBe(String(n - 1));
    expect(slider.getAttribute("aria-valuetext")).toMatch(/\d+ tabs?/);

    await act(async () => void fireEvent.keyDown(slider, { key: "ArrowLeft" }));
    expect(slider.getAttribute("aria-valuenow")).toBe(String(n - 2));
    await act(async () => void fireEvent.keyDown(slider, { key: "Home" }));
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    await act(async () => void fireEvent.keyDown(slider, { key: "ArrowLeft" }));
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    await act(async () => void fireEvent.keyDown(slider, { key: "End" }));
    expect(slider.getAttribute("aria-valuenow")).toBe(String(n - 1));

    // Shift+Left jumps about a day back.
    const before = useApp.getState().visible()[n - 1]!.createdAt;
    await act(async () => void fireEvent.keyDown(slider, { key: "ArrowLeft", shiftKey: true }));
    const now = useApp.getState().visible().find((x) => x.id === useApp.getState().selectedId)!.createdAt;
    expect(before - now).toBeGreaterThanOrEqual(86_400_000 * 0.9);
  });
});
