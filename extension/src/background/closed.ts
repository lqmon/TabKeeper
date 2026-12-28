// The browser's recently-closed list, flattened to tabs, newest first.
import type { ClosedTab } from "@tabkeeper/shared";
import { MAX_URL_LENGTH } from "@tabkeeper/shared";
import { clip, isTrackableUrl } from "../lib/filters";

interface RawSession {
  lastModified?: number;
  tab?: { url?: string; title?: string; incognito?: boolean };
  window?: { incognito?: boolean; tabs?: { url?: string; title?: string; incognito?: boolean }[] };
}

/** Chrome reports lastModified in seconds, Firefox in milliseconds. */
export function toMs(t: number | undefined, now: number): number {
  if (!t) return now;
  return t < 1e12 ? Math.round(t * 1000) : t;
}

export function flattenClosed(sessions: RawSession[], opts: { includeInternalPages: boolean; includePrivateWindows: boolean }, now: number, max = 50): ClosedTab[] {
  const out: ClosedTab[] = [];
  for (const s of sessions) {
    const closedAt = toMs(s.lastModified, now);
    const tabs = s.tab ? [s.tab] : (s.window?.tabs ?? []).map((t) => ({ ...t, incognito: t.incognito ?? s.window?.incognito }));
    for (const t of tabs) {
      if (t.incognito && !opts.includePrivateWindows) continue;
      if (!isTrackableUrl(t.url, opts) || t.url.length > MAX_URL_LENGTH) continue;
      out.push({ url: t.url, title: clip(t.title ?? "", 4096), closedAt });
      if (out.length >= max) return out;
    }
  }
  return out;
}
