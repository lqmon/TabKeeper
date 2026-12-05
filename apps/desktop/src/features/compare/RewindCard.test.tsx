import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TabRow } from "../../backend";
import { FLAG_BROKEN } from "../../backend";
import { RewindCard } from "./RewindCard";

const tab = (extra: Partial<TabRow> = {}): TabRow => ({
  id: 1, snapshotId: 1, browserWindowId: 1, windowOrder: 0, tabIndex: 0, url: "https://docs.rs/rusqlite", normalizedUrl: "https://docs.rs/rusqlite",
  title: "rusqlite - Rust", isActive: false, isPinnedTab: false, groupId: null, groupTitle: null, groupColor: null, flags: 0, faviconId: null, appId: null, ...extra,
});

describe("<RewindCard>", () => {
  it("ghost: dashed, says missing in text and in its label", () => {
    render(<RewindCard tab={tab()} state="ghost" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("aria-label")).toMatch(/missing/);
    expect(link.className).toMatch(/border-dashed/);
    expect(screen.getByText("missing")).toBeTruthy();
  });
  it("restored: solid with a 'back' check", () => {
    render(<RewindCard tab={tab()} state="restored" />);
    expect(screen.getByText("back")).toBeTruthy();
    expect(screen.getByRole("link").className).not.toMatch(/border-dashed/);
  });
  it("flags are text, not only color", () => {
    render(<RewindCard tab={tab({ flags: FLAG_BROKEN, isPinnedTab: true })} state="solid" />);
    expect(screen.getByText("broken")).toBeTruthy();
    expect(screen.getByText("pinned")).toBeTruthy();
  });
});
