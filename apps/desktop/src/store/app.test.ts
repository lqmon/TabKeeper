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

it("says so when deleting fails, and shows the snapshot again", async () => {
  await useApp.getState().refresh();
  const id = useApp.getState().timeline[2]!.id;
  vi.spyOn(backend, "deleteSnapshot").mockRejectedValueOnce(new Error("disk full"));
  vi.useFakeTimers();
  useApp.getState().deleteSnapshot(id);
  await vi.advanceTimersByTimeAsync(5000);
  expect(shown(id)).toBe(true);
  expect(useApp.getState().toasts.at(-1)?.text).toBe("Could not delete the snapshot.");
});

it("goes back to recording when pausing fails", async () => {
  await useApp.getState().refresh();
  vi.spyOn(backend, "setPaused").mockRejectedValueOnce(new Error("disk full"));
  await useApp.getState().setPaused(true);
  expect(useApp.getState().status?.paused).toBe(false);
  expect(useApp.getState().toasts.at(-1)?.tone).toBe("error");
});
