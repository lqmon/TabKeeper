export const DAY_MS = 86_400_000;

/** Index after moving `delta` steps from the selected entry, clamped; null when the list is empty. */
export function stepIndex(list: { id: number }[], selectedId: number | null, delta: number): number | null {
  if (!list.length) return null;
  const i = list.findIndex((e) => e.id === selectedId);
  if (i < 0) return list.length - 1;
  return Math.max(0, Math.min(list.length - 1, i + delta));
}
