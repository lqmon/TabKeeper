export function domainOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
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

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

export const fmtDay = (ms: number) => dayFmt.format(ms);
export const fmtTime = (ms: number) => timeFmt.format(ms);
export const fmtFull = (ms: number) => fullFmt.format(ms);

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function groupByWindow<T extends { windowOrder: number; tabIndex: number }>(tabs: T[]): { windowOrder: number; tabs: T[] }[] {
  const map = new Map<number, T[]>();
  for (const t of tabs) map.set(t.windowOrder, [...(map.get(t.windowOrder) ?? []), t]);
  return [...map.entries()].sort(([a], [b]) => a - b).map(([windowOrder, list]) => ({ windowOrder, tabs: [...list].sort((a, b) => a.tabIndex - b.tabIndex) }));
}

export function asMarkdown(tabs: { title: string; url: string }[]): string {
  const esc = (s: string) => s.replace(/([[\]])/g, "\\$1");
  return tabs.map((t) => `- [${esc(t.title || t.url)}](${t.url})`).join("\n");
}
