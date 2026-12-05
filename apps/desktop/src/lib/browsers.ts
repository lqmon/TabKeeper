// Which recorded app is a browser, and which snapshot holds its tabs. Used when an app is launched
// again from a snapshot's apps: if it is a browser, TabKeeper offers to open its old tabs too.
import type { RunningApp, TimelineEntry } from "../backend";

/** macOS bundle ids and Windows exe names, keyed by the browser string snapshots carry. */
const BROWSERS: { key: string; bundles: string[]; exes: string[] }[] = [
  { key: "chrome", bundles: ["com.google.chrome"], exes: ["chrome.exe"] },
  { key: "safari", bundles: ["com.apple.safari"], exes: [] },
  { key: "edge", bundles: ["com.microsoft.edgemac"], exes: ["msedge.exe"] },
  { key: "brave", bundles: ["com.brave.browser"], exes: ["brave.exe"] },
  { key: "arc", bundles: ["company.thebrowser.browser"], exes: ["arc.exe"] },
  { key: "firefox", bundles: ["org.mozilla.firefox"], exes: ["firefox.exe"] },
  { key: "opera", bundles: ["com.operasoftware.opera"], exes: ["opera.exe"] },
  // Read without the extension only; its snapshots say "unknown" and carry sourceApp "vivaldi".
  { key: "vivaldi", bundles: ["com.vivaldi.vivaldi"], exes: ["vivaldi.exe"] },
];

/** The browser key for an app, or null when it isn't a browser TabKeeper knows. */
export function browserKeyOf(app: Pick<RunningApp, "appId" | "exePath">): string | null {
  const id = app.appId?.toLowerCase() ?? "";
  const exe = app.exePath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const hit = BROWSERS.find((b) => b.bundles.includes(id) || b.exes.includes(exe));
  return hit?.key ?? null;
}

/**
 * The snapshot of this browser's tabs that goes with a moment: the newest one taken at or before
 * `at` (what was open then), else the newest one at all. Null when the browser has no tabs on record.
 */
export function browserSnapshotFor(timeline: TimelineEntry[], key: string, at: number): TimelineEntry | null {
  const own = timeline.filter((e) => e.sourceKind === "browser" && e.tabCount > 0 && (e.sourceApp === key || e.browser === key));
  if (!own.length) return null;
  const before = own.filter((e) => e.createdAt <= at);
  const pick = (list: TimelineEntry[]) => list.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
  return before.length ? pick(before) : pick(own);
}
