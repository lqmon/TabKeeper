import { afterEach, expect, it, vi } from "vitest";
import { backend } from "../backend";
import { useApp } from "./app";

const shown = (id: number) => useApp.getState().timeline.some((e) => e.id === id);
const stored = async (id: number) => (await backend.timeline()).some((e) => e.id === id);

afterEach(() => {
  vi.useRealTimers();
  useApp.setState({ toasts: [] });
});

it("keeps a deleted snapshot hidden when the timeline reloads before Undo expires", async () => {
  await useApp.getState().refresh();
  const id = useApp.getState().timeline[2]!.id;
  vi.useFakeTimers();
  useApp.getState().deleteSnapshot(id);
  await useApp.getState().refresh();
  expect(shown(id)).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect([shown(id), await stored(id)]).toEqual([false, false]);
});

it("undo brings it back for good", async () => {
  await useApp.getState().refresh();
  const id = useApp.getState().timeline[2]!.id;
  vi.useFakeTimers();
  useApp.getState().deleteSnapshot(id);
  useApp.getState().toasts.at(-1)!.undo!();
  await vi.advanceTimersByTimeAsync(6000);
  expect([shown(id), await stored(id)]).toEqual([true, true]);
});
