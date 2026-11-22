// Offline buffer: snapshots taken while the app is unreachable, sent oldest-first when it is back.
// Pure functions over the stored array, tested in test/buffer.test.ts.
import type { SnapshotPush } from "@tabkeeper/shared";

export const DEFAULT_BUFFER_SIZE = 20;

/** Same session and same tabs in the same places: a later copy adds nothing. */
function sameContent(a: SnapshotPush, b: SnapshotPush): boolean {
  if (a.browserSessionId !== b.browserSessionId || a.closing !== b.closing || a.tabs.length !== b.tabs.length) return false;
  return a.tabs.every((t, i) => {
    const u = b.tabs[i]!;
    return t.url === u.url && t.windowId === u.windowId && t.index === u.index && t.pinned === u.pinned && t.broken === u.broken && t.groupId === u.groupId;
  });
}

/**
 * Adds a snapshot, marked buffered with its original capture time. When full, evicts the oldest
 * entry that is not the last non-closing snapshot of its browser session: those are the
 * candidates for the app's recovery baseline and must survive hours of heartbeats.
 */
export function addToBuffer(buffer: SnapshotPush[], snap: SnapshotPush, max = DEFAULT_BUFFER_SIZE): SnapshotPush[] {
  const last = buffer[buffer.length - 1];
  // Favicons are re-sent once the app is reachable; keeping them would only bloat storage.
  const { favicons: _f, ...rest } = snap;
  const entry: SnapshotPush = { ...rest, buffered: true };
  if (last && sameContent(last, entry)) {
    // Keep the earlier copy (its time is when this state began), but carry a newer closed-tab list.
    if (entry.recentlyClosed) return [...buffer.slice(0, -1), { ...last, recentlyClosed: entry.recentlyClosed }];
    return buffer;
  }
  const out = [...buffer, entry];
  while (out.length > max) {
    const protectedIdx = new Set<number>();
    const seen = new Set<string>();
    for (let i = out.length - 1; i >= 0; i--) {
      const s = out[i]!;
      if (!s.closing && !seen.has(s.browserSessionId)) {
        seen.add(s.browserSessionId);
        protectedIdx.add(i);
      }
    }
    let victim = out.findIndex((_, i) => !protectedIdx.has(i));
    if (victim === -1) victim = 0; // every entry is its session's last: drop the oldest session
    out.splice(victim, 1);
  }
  return out;
}
