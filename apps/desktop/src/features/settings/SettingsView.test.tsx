import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { backend } from "../../backend";
import { useApp } from "../../store/app";
import { SettingsView } from "./SettingsView";

it("keeps settings changed elsewhere when something else is changed here", async () => {
  await act(async () => useApp.getState().refresh());
  render(<SettingsView />);
  const sites = screen.getByLabelText("Never record these sites") as HTMLTextAreaElement;
  await act(async () => {
    await backend.updateSettings({ ...(await backend.getSettings()), paused: true, excludedPatterns: ["mybank.com"] });
    await useApp.getState().refresh();
  });
  expect(sites.value).toBe("mybank.com");
  await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Strip query strings" })));
  expect(await backend.getSettings()).toMatchObject({ paused: true, excludedPatterns: ["mybank.com"], stripQueryStrings: true });

  // A reload with the same values leaves half-typed text alone.
  fireEvent.change(sites, { target: { value: "mybank.com\nmail" } });
  await act(async () => useApp.getState().refresh());
  expect(sites.value).toBe("mybank.com\nmail");
});
