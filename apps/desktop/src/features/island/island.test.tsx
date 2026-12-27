import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockBackend } from "../../backend/mock";
import { useApp } from "../../store/app";
import { IslandRow } from "../settings/SettingsView";
import { Island } from "./Island";
import { EAR, shapeFor } from "./shape";

const NOTCH = { notchWidth: 185, notchHeight: 32, barHeight: 32 };
const PLAIN = { notchWidth: 0, notchHeight: 0, barHeight: 24 };

describe("shapeFor", () => {
  it("leaves an ear on each side of the notch and fills only the menu bar at rest", () => {
    expect(shapeFor("rest", NOTCH, 0)).toMatchObject({ width: 185 + 2 * EAR, height: 32 });
    expect(shapeFor("rest", PLAIN, 0)).toMatchObject({ width: 150, height: 24, radius: 12 });
  });
  it("puts content under the strip when it grows", () => {
    expect(shapeFor("open", NOTCH, 200).height).toBe(232);
    expect(shapeFor("peek", NOTCH, 0).height).toBeGreaterThan(32);
    expect(shapeFor("peek", PLAIN, 0).height).toBe(24);
  });
});

describe("<Island>", () => {
  const onOpenApp = vi.fn();
  const mode = () => screen.getByRole("region", { name: "TabKeeper island" }).dataset.mode;
  beforeEach(async () => {
    onOpenApp.mockClear();
    useApp.setState({ recovery: null, toasts: [] });
    await act(async () => useApp.getState().refresh());
    render(<Island onOpenApp={onOpenApp} />);
    await act(async () => {});
  });

  it("opens on a click and closes on Escape and when the window loses focus", () => {
    expect(mode()).toBe("rest");
    const strip = screen.getByRole("button", { name: /Open the island/ });
    fireEvent.click(strip);
    expect(mode()).toBe("open");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(mode()).toBe("rest");
    fireEvent.click(strip);
    fireEvent.blur(window);
    expect(mode()).toBe("rest");
  });

  it("opens the chosen snapshot in the main window", () => {
    fireEvent.click(screen.getByRole("button", { name: /Open the island/ }));
    const slider = screen.getByRole("slider", { name: "Recent snapshots" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.click(screen.getByRole("button", { name: "Open this snapshot" }));
    const browsers = useApp.getState().timeline.filter((e) => e.sourceKind === "browser" && e.clientId !== "simulated-client");
    expect(onOpenApp).toHaveBeenCalledWith({ type: "snapshot", id: browsers[browsers.length - 2]!.id });
    expect(mode()).toBe("rest");
  });

  it("grows by itself when tabs are missing and brings them back", async () => {
    const v = await mockBackend.simulateBadRestore();
    await act(async () => useApp.setState({ recovery: v }));
    expect(mode()).toBe("alert");
    expect(screen.getByText("4 tabs didn't come back")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bring them back" }));
    await waitFor(() => expect(screen.getByText("Everything's back")).toBeTruthy(), { timeout: 3000 });
  });

  it("stays small after Not now, but keeps saying so", async () => {
    const v = await mockBackend.simulateBadRestore();
    await act(async () => useApp.setState({ recovery: v }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(mode()).toBe("rest");
    expect(screen.getByRole("button", { name: /4 tabs didn't come back/ })).toBeTruthy();
  });

  it("turns its own setting off", async () => {
    await act(async () => void (await mockBackend.updateSettings({ ...(await mockBackend.getSettings()), island: true })));
    fireEvent.click(screen.getByRole("button", { name: /Open the island/ }));
    fireEvent.click(screen.getByRole("button", { name: "Hide the island" }));
    await waitFor(async () => expect((await mockBackend.getSettings()).island).toBe(false));
  });
});

describe("the setting", () => {
  it("is greyed out with the reason on a computer that can't show it, even if it was on", async () => {
    vi.spyOn(mockBackend, "islandFit").mockResolvedValue("wayland");
    const onChange = vi.fn();
    render(<IslandRow on onChange={onChange} />);
    await screen.findByText(/Not available on this computer: it uses Wayland/);
    const toggle = screen.getByRole<HTMLButtonElement>("switch", { name: "Show the island" });
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("works and says where the island goes elsewhere", async () => {
    vi.spyOn(mockBackend, "islandFit").mockResolvedValue("notch");
    const onChange = vi.fn();
    render(<IslandRow on={false} onChange={onChange} />);
    await screen.findByText(/around this Mac's camera notch/);
    fireEvent.click(screen.getByRole("switch", { name: "Show the island" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
