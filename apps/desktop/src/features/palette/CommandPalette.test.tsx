import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { useApp } from "../../store/app";
import { CommandPalette } from "./CommandPalette";

beforeEach(async () => {
  await act(async () => useApp.getState().refresh());
  useApp.setState({ paletteOpen: true });
  render(<CommandPalette />);
});
const type = (value: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value } });
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);

it("finds commands by name", () => {
  type("snapshot now");
  expect(options()[0]).toBe("Snapshot now");
  type("show the isl");
  expect(options()).toEqual(["Show the island"]);
});

it("still finds pages, without unrelated commands", async () => {
  type("github");
  expect((await screen.findAllByText(/github/i)).length).toBeGreaterThan(0);
  expect(options().length).toBeGreaterThan(0);
  expect(options()).not.toContain("Snapshot now");
});
