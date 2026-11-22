// In-memory backend for `pnpm dev:web`. Mirrors the Rust commands closely enough to exercise the
// recovery flow in a plain browser. Phase 4 replaces the seed with 60 days of history.
import type {
  Backend,
  RecoveryRow,
  RecoveryView,
  RestoreRequest,
  ServerEvent,
  SnapshotRow,
  SnapshotWithTabs,
  Status,
  TabRow,
} from "./types";
import { FLAG_BROKEN } from "./types";

const now = Date.now();
let nextId = 1000;
const listeners = new Set<(e: ServerEvent) => void>();
const emit = (e: ServerEvent) => listeners.forEach((l) => l(e));

type Seed = [url: string, title: string, window: number, pinned?: boolean, group?: [string, string], broken?: boolean];

function makeSnapshot(clientId: string, session: string, at: number, seed: Seed[], extra: Partial<SnapshotRow> = {}): SnapshotWithTabs {
  const id = nextId++;
  const counters = new Map<number, number>();
  const tabs: TabRow[] = seed.map(([url, title, w, pinned, group, broken]) => {
    const idx = counters.get(w) ?? 0;
    counters.set(w, idx + 1);
    return {
      id: nextId++, snapshotId: id, browserWindowId: w + 1, windowOrder: w, tabIndex: idx, url,
      normalizedUrl: url.replace(/\/$/, ""), title, isActive: idx === 0, isPinnedTab: Boolean(pinned),
      groupId: group ? 1 : null, groupTitle: group?.[0] ?? null, groupColor: group?.[1] ?? null,
      flags: broken ? FLAG_BROKEN : 0, faviconId: null,
    };
  });
  return {
    snapshot: {
      id, createdAt: at, lastSeenAt: at, source: "extension", browser: "chrome", clientId, browserSessionId: session,
      trigger: "change", tabCount: tabs.length, windowCount: new Set(seed.map((s) => s[2])).size, contentHash: String(id),
      isPinned: false, isPreClose: false, isClosing: false, note: null, ...extra,
    },
    tabs,
  };
}

const daily: Seed[] = [
  ["https://mail.example.com/inbox", "Inbox (3)", 0, true],
  ["https://github.com/tauri-apps/tauri", "tauri-apps/tauri: Build smaller, faster, and more secure desktop apps", 0],
  ["https://docs.rs/rusqlite/latest/rusqlite/", "rusqlite - Rust", 0],
  ["https://news.ycombinator.com/", "Hacker News", 0],
  ["https://en.wikipedia.org/wiki/Time_machine", "Time machine - Wikipedia", 1],
  ["https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions", "Browser extensions | MDN", 1],
  ["https://calendar.example.com/week", "Calendar - Week of Nov 17", 1],
];

const snapshots: SnapshotWithTabs[] = [makeSnapshot("mock-client-1", "mock-session", now - 5 * 60_000, daily)];
const recoveries: { row: RecoveryRow; baseline: SnapshotWithTabs; dismissed: Set<string> }[] = [];
let paused = false;

const latestFor = (clientId: string) =>
  [...snapshots].filter((s) => s.snapshot.clientId === clientId).sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt || b.snapshot.id - a.snapshot.id)[0]!;

/** Same rules as core::recovery::compare, simplified (multiset by normalized URL). */
function view(r: (typeof recoveries)[number]): RecoveryView {
  const current = latestFor(r.row.clientId);
  const pool = new Map<string, TabRow[]>();
  for (const t of current.tabs) pool.set(t.normalizedUrl, [...(pool.get(t.normalizedUrl) ?? []), t]);
  const used = new Set<number>();
  const missing: TabRow[] = [];
  const dismissed: TabRow[] = [];
  const matched: [number, number][] = [];
  for (const o of r.baseline.tabs) {
    const n = pool.get(o.normalizedUrl)?.shift();
    if (n) {
      used.add(n.id);
      matched.push([o.id, n.id]);
    } else if (r.dismissed.has(o.normalizedUrl)) dismissed.push(o);
    else missing.push(o);
  }
  const suspect = current.tabs.filter((t) => (t.flags & FLAG_BROKEN) !== 0);
  if (r.row.status === "open" && missing.length === 0 && suspect.length === 0) r.row.status = "resolved";
  return {
    recovery: r.row, baseline: r.baseline.snapshot, current: current.snapshot, missing, suspect, dismissed, matched,
    extra: current.tabs.filter((t) => !used.has(t.id)),
  };
}

const find = (id: number) => recoveries.find((r) => r.row.id === id);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockBackend: Backend = {
  async getStatus(): Promise<Status> {
    return {
      port: 47653,
      pairing: { code: "K7MXQ4", expiresInSecs: 287 },
      clients: [{ id: "mock-client-1", browser: "chrome", extensionVersion: "0.1.0", pairedAt: now - 86_400_000, lastSeenAt: Date.now() - 12_000 }],
      paused,
      dataDir: "(mock)",
      dbSizeBytes: 1_234_567,
    };
  },
  latestSnapshot: async () => [...snapshots].sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt)[0] ?? null,
  rotatePairingCode: async () => ({ code: "P3RWZ8", expiresInSecs: 300 }),
  setPaused: async (p) => {
    paused = p;
    emit({ type: "pausedChanged", paused: p });
    return p;
  },
  getFavicon: async () => null,
  onServerEvent: async (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  listRecoveries: async () => recoveries.filter((r) => r.row.status === "open").map((r) => r.row),
  getRecovery: async (id) => {
    const r = find(id);
    return r ? view(r) : null;
  },
  dismissRecovery: async (id) => {
    const r = find(id);
    if (r) r.row.status = "dismissed";
  },
  dismissMissing: async (recoveryId, tabId) => {
    const r = find(recoveryId);
    const t = r?.baseline.tabs.find((x) => x.id === tabId);
    if (!r || !t) return null;
    r.dismissed.add(t.normalizedUrl);
    return view(r);
  },
  async restore(req: RestoreRequest) {
    const r = req.recoveryId !== undefined ? find(req.recoveryId) : undefined;
    if (!r) throw new Error("recovery not found");
    const v = view(r);
    const tabs = req.tabIds ? v.missing.filter((t) => req.tabIds!.includes(t.id)) : v.missing;
    await wait(500); // feel of a real browser opening tabs
    const cur = latestFor(r.row.clientId);
    const seed: Seed[] = [...cur.tabs, ...tabs].map((t) => [t.url, t.title, 0, t.isPinnedTab, t.groupTitle ? [t.groupTitle, t.groupColor ?? "grey"] : undefined, false]);
    snapshots.push(makeSnapshot(r.row.clientId, cur.snapshot.browserSessionId, Date.now(), seed));
    emit({ type: "restoreFinished", recoveryId: r.row.id, opened: tabs.length, failed: 0, via: "simulated" });
    emit({ type: "snapshotStored", snapshotId: 0, clientId: r.row.clientId, deduped: false, newSession: false, tabCount: seed.length });
    return { via: "simulated", opened: tabs.map((t) => t.id), failed: [], skipped: [] };
  },
  async simulateBadRestore() {
    const t = Date.now();
    const session = `sim-${t}`;
    const before = makeSnapshot("simulated-client", `${session}-old`, t - 90_000, [
      ["https://mail.example.com/inbox", "Inbox (12)", 0, true],
      ["https://github.com/tauri-apps/tauri/issues", "Issues · tauri-apps/tauri", 0, false, ["Work", "blue"]],
      ["https://docs.rs/rusqlite/latest/rusqlite/", "rusqlite - Rust", 0, false, ["Work", "blue"]],
      ["https://developer.mozilla.org/en-US/docs/Web/API/WebSocket", "WebSocket - Web APIs | MDN", 0, false, ["Work", "blue"]],
      ["https://en.wikipedia.org/wiki/Time_machine", "Time machine - Wikipedia", 1],
      ["https://news.ycombinator.com/", "Hacker News", 1],
      ["https://www.example.org/recipes/lentil-soup", "Lentil soup recipe", 1],
    ], { isPreClose: true });
    snapshots.push(before);
    snapshots.push(makeSnapshot("simulated-client", session, t, [
      ["https://mail.example.com/inbox", "Inbox (12)", 0, true],
      ["https://news.ycombinator.com/", "Hacker News", 0],
      ["https://docs.rs/rusqlite/latest/rusqlite/", "This site can’t be reached", 0, false, undefined, true],
    ]));
    const row: RecoveryRow = { id: nextId++, createdAt: t, clientId: "simulated-client", browser: "chrome", sessionId: session, status: "open" };
    const rec = { row, baseline: before, dismissed: new Set<string>() };
    recoveries.push(rec);
    const v = view(rec);
    emit({ type: "recoveryAvailable", recoveryId: row.id, clientId: row.clientId, browser: "chrome", tabsBefore: 7, tabsNow: 3, missing: v.missing.length, suspect: v.suspect.length });
    return v;
  },
};
