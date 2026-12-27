import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { useApp } from "../../store/app";
import { Onboarding } from "./Onboarding";

it("notices a browser it already knows pairing again", async () => {
  await act(async () => useApp.getState().refresh());
  const status = useApp.getState().status!;
  const clients = [{ id: "a", browser: "chrome", extensionVersion: "0.4.0", kind: "browser" as const, name: null, pairedAt: 1000, lastSeenAt: null }];
  useApp.setState({ status: { ...status, clients }, onboardingOpen: true });
  render(<Onboarding />);
  fireEvent.click(await screen.findByRole("button", { name: "I've installed it" }));
  expect(await screen.findByRole("button", { name: "Skip for now" })).toBeTruthy();
  act(() => useApp.setState({ status: { ...status, clients: [{ ...clients[0]!, pairedAt: 2000 }] } }));
  expect(await screen.findByRole("button", { name: "Continue" })).toBeTruthy();
});
