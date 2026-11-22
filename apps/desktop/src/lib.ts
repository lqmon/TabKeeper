import type { TabRow } from "./backend";

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Tabs grouped by window, windows in their snapshot order, tabs by index. */
export function groupByWindow(tabs: TabRow[]): { windowOrder: number; tabs: TabRow[] }[] {
  const map = new Map<number, TabRow[]>();
  for (const t of tabs) {
    const list = map.get(t.windowOrder) ?? [];
    list.push(t);
    map.set(t.windowOrder, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([windowOrder, list]) => ({ windowOrder, tabs: list.sort((a, b) => a.tabIndex - b.tabIndex) }));
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
