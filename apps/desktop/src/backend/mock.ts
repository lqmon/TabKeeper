// In-memory backend for `pnpm dev:web` and UI tests. Mirrors the Rust commands closely enough to
// exercise every screen in a plain browser: 60 days of seeded history (see seed.ts), search,
// compare, pin/note/delete, settings and the recovery flow.
import { installOf } from "../lib/source";
import { buildSeed, DAY } from "./seed";
import type {
  AppEntry,
  Backend,
  DocumentsAccess,
  IslandFit,
  NativeReport,
  RunningApp,
  CompareView,
  RecoveryRow,
  RecoveryView,
  RestoreRequest,
  SearchHit,
  ServerEvent,
  Settings,
  SnapshotRow,
  SnapshotWithTabs,
  Status,
  TabRow,
  TimelineEntry,
} from "./types";
import { FLAG_BROKEN } from "./types";

const now = Date.now();
const seed = buildSeed(now);
const snapshots: SnapshotWithTabs[] = seed.snapshots;
const favicons = seed.favicons;
let nextId = 1_000_000;
const listeners = new Set<(e: ServerEvent) => void>();
const emit = (e: ServerEvent) => listeners.forEach((l) => l(e));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let settings: Settings = {
  paused: false, retentionDays: 30, retentionBySource: { "local-apps": 7 }, trackDocuments: true, nativeBrowsers: ["safari"], maxSnapshots: 2000, heartbeatSeconds: 60, notifications: true, trackApps: true,
  launchAtLogin: false, excludedPatterns: [], stripQueryStrings: false, includeInternalPages: false, includePrivateWindows: false,
  shortcutPalette: "CmdOrCtrl+Alt+K", shortcutSnapshot: "CmdOrCtrl+Alt+S", island: false,
};

// Apps: a stable set with a couple that come and go, so "not running now" shows up.
const APP_POOL: RunningApp[] = [
  ["Slack", "com.tinyspeck.slackmacgap"], ["Google Chrome", "com.google.Chrome"], ["Figma", "com.figma.Desktop"], ["Visual Studio Code", "com.microsoft.VSCode"],
  ["Terminal", "com.apple.Terminal"], ["Spotify", "com.spotify.client"], ["Notes", "com.apple.Notes"], ["Linear", "com.linear"],
].map(([name, id]) => ({ exePath: `/Applications/${name}.app`, displayName: name!, appId: id!, foreground: false }));
const appsFor = (snapshotId: number): AppEntry[] =>
  APP_POOL.filter((_, i) => i < 3 || (snapshotId + i) % 3 === 0).map((a, i) => ({ ...a, id: snapshotId * 10 + i, snapshotId }));
// Chrome isn't running, so its Launch button (and the offer to open its old tabs) can be tried.
const RUNNING_NOW = APP_POOL.filter((a) => a.appId !== "com.google.Chrome").slice(0, 4);
let paired = true;
let documentsAccess: DocumentsAccess = "needsPermission";
const recoveries: { row: RecoveryRow; baseline: SnapshotWithTabs; dismissed: Set<string> }[] = [];

/** Lets the harness start in onboarding (?onboarding) with no paired browser. */
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("onboarding")) paired = false;

const byId = (id: number) => snapshots.find((s) => s.snapshot.id === id);
const latestFor = (clientId: string) =>
  snapshots.filter((s) => s.snapshot.clientId === clientId).sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt || b.snapshot.id - a.snapshot.id)[0]!;

/** Same rules as core::recovery::compare: multiset by normalized URL, exact URL paired first. */
function diff(old: TabRow[], cur: TabRow[], dismissed = new Set<string>()) {
  const pool = new Map<string, TabRow[]>();
  for (const t of cur) pool.set(t.normalizedUrl, [...(pool.get(t.normalizedUrl) ?? []), t]);
  const pairs = new Map<number, number>();
  for (const exact of [true, false]) {
    for (const o of old) {
      if (pairs.has(o.id)) continue;
      const c = pool.get(o.normalizedUrl);
      if (!c?.length) continue;
      const i = exact ? c.findIndex((n) => n.url === o.url) : 0;
      if (i < 0) continue;
      pairs.set(o.id, c.splice(i, 1)[0]!.id);
    }
  }
  const used = new Set(pairs.values());
  return {
    matched: [...pairs.entries()] as [number, number][],
    missing: old.filter((o) => !pairs.has(o.id) && !dismissed.has(o.normalizedUrl)),
    dismissed: old.filter((o) => !pairs.has(o.id) && dismissed.has(o.normalizedUrl)),
    extra: cur.filter((n) => !used.has(n.id)),
    suspect: cur.filter((n) => (n.flags & FLAG_BROKEN) !== 0),
  };
}

function view(r: (typeof recoveries)[number]): RecoveryView {
  const current = latestFor(r.row.clientId);
  const d = diff(r.baseline.tabs, current.tabs, r.dismissed);
  if (r.row.status === "open" && d.missing.length === 0 && d.suspect.length === 0) r.row.status = "resolved";
  return { recovery: r.row, baseline: r.baseline.snapshot, current: current.snapshot, ...d };
}

function addSnapshot(clientId: string, browser: string, session: string, at: number, tabs: Omit<TabRow, "id" | "snapshotId">[], extra: Partial<SnapshotRow> = {}) {
  const id = nextId++;
  const rows = tabs.map((t) => ({ ...t, id: nextId++, snapshotId: id }));
  const s: SnapshotWithTabs = {
    snapshot: {
      id, createdAt: at, lastSeenAt: at, source: "extension", browser, clientId, browserSessionId: session, trigger: "change",
      tabCount: rows.length, windowCount: new Set(rows.map((t) => t.windowOrder)).size, contentHash: String(id),
      isPinned: false, isPreClose: false, isClosing: false, note: null, sourceKind: "browser", sourceName: null, sourceApp: null, ...extra,
    },
    tabs: rows,
  };
  snapshots.push(s);
  return s;
}

const tab = (url: string, title: string, window: number, index: number, extra: Partial<TabRow> = {}): Omit<TabRow, "id" | "snapshotId"> => {
  const host = new URL(url).hostname;
  const fav = [...favicons.values()].find((f) => f.domain === host);
  return {
    browserWindowId: 100 + window, windowOrder: window, tabIndex: index, url, normalizedUrl: url.replace(/\/$/, "").toLowerCase(), title,
    isActive: index === 0, isPinnedTab: false, groupId: null, groupTitle: null, groupColor: null, flags: 0, faviconId: fav?.id ?? null, appId: null, ...extra,
  };
};

function timelineOf(): TimelineEntry[] {
  const prev = new Map<string, Map<string, number>>();
  return [...snapshots]
    .sort((a, b) => a.snapshot.createdAt - b.snapshot.createdAt || a.snapshot.id - b.snapshot.id)
    .map(({ snapshot: s, tabs }) => {
      const counts = new Map<string, number>();
      const domains = new Map<string, number>();
      for (const t of tabs) {
        counts.set(t.normalizedUrl, (counts.get(t.normalizedUrl) ?? 0) + 1);
        const h = new URL(t.url).hostname;
        if (h) domains.set(h, (domains.get(h) ?? 0) + 1);
      }
      const before = prev.get(s.clientId);
      let added = 0;
      let removed = 0;
      if (before) {
        for (const [u, n] of counts) added += Math.max(0, n - (before.get(u) ?? 0));
        for (const [u, n] of before) removed += Math.max(0, n - (counts.get(u) ?? 0));
      } else added = tabs.length;
      prev.set(s.clientId, counts);
      return {
        id: s.id, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, browser: s.browser, clientId: s.clientId,
        sourceKind: s.sourceKind, sourceName: s.sourceName, sourceApp: s.sourceApp, tabCount: s.tabCount,
        windowCount: s.windowCount, isPinned: s.isPinned, isPreClose: s.isPreClose, note: s.note, added, removed,
        topDomains: [...domains.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([d]) => d),
      };
    });
}

function ranges(text: string, words: string[]): [number, number][] {
  const lower = text.toLowerCase();
  const out: [number, number][] = [];
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) {
      if (i === 0 || !/[\p{L}\p{N}]/u.test(lower[i - 1]!)) out.push([i, i + w.length]);
      i = lower.indexOf(w, i + w.length);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export const mockBackend: Backend = {
  async getStatus(): Promise<Status> {
    return {
      port: 47653,
      pairing: { code: "K7MXQ4", expiresInSecs: 287 },
      clients: paired
        ? [
            { id: "chrome-main", browser: "chrome", extensionVersion: "0.1.0", kind: "browser", name: null, pairedAt: now - 60 * DAY, lastSeenAt: Date.now() - 12_000 },
            { id: "firefox-reading", browser: "firefox", extensionVersion: "0.1.0", kind: "browser", name: null, pairedAt: now - 59 * DAY, lastSeenAt: now - 2 * DAY },
            { id: "vscode-7f3a9c", browser: "unknown", extensionVersion: "0.2.0", kind: "editor", name: "Visual Studio Code · No folder", pairedAt: now - 58 * DAY, lastSeenAt: now - 3 * 3_600_000 },
          ]
        : [],
      paused: settings.paused,
      dataDir: "~/Library/Application Support/TabKeeper",
      dbSizeBytes: 18_734_592,
    };
  },
  latestSnapshot: async () => [...snapshots].sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt)[0] ?? null,
  rotatePairingCode: async () => ({ code: "P3RWZ8", expiresInSecs: 300 }),
  setPaused: async (p) => {
    settings = { ...settings, paused: p };
    emit({ type: "pausedChanged", paused: p });
    return p;
  },
  getFavicon: async (id) => favicons.get(id)?.dataUrl ?? null,
  onServerEvent: async (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  listRecoveries: async () => recoveries.filter((r) => r.row.status === "open").map((r) => r.row),
  getRecovery: async (id) => {
    const r = recoveries.find((x) => x.row.id === id);
    return r ? view(r) : null;
  },
  dismissRecovery: async (id) => {
    const r = recoveries.find((x) => x.row.id === id);
    if (r) r.row.status = "dismissed";
  },
  dismissMissing: async (recoveryId, tabId) => {
    const r = recoveries.find((x) => x.row.id === recoveryId);
    const t = r?.baseline.tabs.find((x) => x.id === tabId);
    if (!r || !t) return null;
    r.dismissed.add(t.normalizedUrl);
    return view(r);
  },
  async restore(req: RestoreRequest) {
    const r = req.recoveryId !== undefined ? recoveries.find((x) => x.row.id === req.recoveryId) : undefined;
    let tabsToOpen: TabRow[];
    let clientId: string;
    if (r) {
      const v = view(r);
      tabsToOpen = req.tabIds ? v.missing.filter((t) => req.tabIds!.includes(t.id)) : v.missing;
      clientId = r.row.clientId;
    } else {
      const s = byId(req.snapshotId ?? -1);
      if (!s) throw new Error("snapshot not found");
      tabsToOpen = req.tabIds ? s.tabs.filter((t) => req.tabIds!.includes(t.id)) : s.tabs;
      clientId = s.snapshot.clientId;
    }
    await wait(650); // a real browser takes a moment
    const cur = latestFor(clientId);
    const merged = [...cur.tabs, ...tabsToOpen.map((t, i) => ({ ...t, windowOrder: 0, tabIndex: cur.tabs.length + i, flags: 0 }))];
    addSnapshot(clientId, cur.snapshot.browser, cur.snapshot.browserSessionId, Date.now(), merged);
    emit({ type: "restoreFinished", recoveryId: r?.row.id ?? null, opened: tabsToOpen.length, failed: 0, via: "simulated" });
    emit({ type: "snapshotStored", snapshotId: 0, clientId, deduped: false, newSession: false, tabCount: merged.length });
    return { via: "simulated", opened: tabsToOpen.map((t) => t.id), failed: [], skipped: [] };
  },
  async simulateBadRestore() {
    const t = Date.now();
    const session = `sim-${t}`;
    const work = { groupId: 1, groupTitle: "Work", groupColor: "blue" };
    const before = addSnapshot("simulated-client", "chrome", `${session}-old`, t - 90_000, [
      tab("https://mail.example.com/inbox", "Inbox (12)", 0, 0, { isPinnedTab: true }),
      tab("https://github.com/tauri-apps/tauri/issues/9812", "Tray icon flickers on Windows 11 · Issue #9812", 0, 1, work),
      tab("https://docs.rs/rusqlite/latest/rusqlite/", "rusqlite - Rust", 0, 2, work),
      tab("https://developer.mozilla.org/en-US/docs/Web/API/WebSocket", "WebSocket - Web APIs | MDN", 0, 3, work),
      tab("https://en.wikipedia.org/wiki/Time_machine", "Time machine - Wikipedia", 1, 0),
      tab("https://news.ycombinator.com/", "Hacker News", 1, 1),
      tab("https://www.example.org/recipes/lentil-soup", "Lentil soup recipe", 1, 2),
    ], { isPreClose: true });
    addSnapshot("simulated-client", "chrome", session, t, [
      tab("https://mail.example.com/inbox", "Inbox (12)", 0, 0, { isPinnedTab: true }),
      tab("https://news.ycombinator.com/", "Hacker News", 0, 1),
      tab("https://docs.rs/rusqlite/latest/rusqlite/", "This site can’t be reached", 0, 2, { flags: FLAG_BROKEN }),
    ]);
    const row: RecoveryRow = { id: nextId++, createdAt: t, clientId: "simulated-client", browser: "chrome", sessionId: session, status: "open" };
    const rec = { row, baseline: before, dismissed: new Set<string>() };
    recoveries.push(rec);
    const v = view(rec);
    emit({ type: "recoveryAvailable", recoveryId: row.id, clientId: row.clientId, browser: "chrome", sourceKind: "browser", sourceName: null, tabsBefore: 7, tabsNow: 3, missing: v.missing.length, suspect: v.suspect.length });
    return v;
  },
  timeline: async () => timelineOf(),
  getSnapshot: async (id) => byId(id) ?? null,
  async search(query, limit = 50) {
    const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length) return [];
    const best = new Map<string, SearchHit>();
    for (const { snapshot: s, tabs } of snapshots) {
      for (const t of tabs) {
        const hay = `${t.title} ${t.url}`.toLowerCase();
        if (!words.every((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(hay))) continue;
        const prevHit = best.get(t.normalizedUrl);
        if (prevHit && prevHit.createdAt >= s.createdAt) {
          prevHit.seenIn++;
          continue;
        }
        best.set(t.normalizedUrl, {
          tabId: t.id, snapshotId: s.id, createdAt: s.createdAt, browser: s.browser, title: t.title, url: t.url, faviconId: t.faviconId,
          titleMatches: ranges(t.title, words), urlMatches: ranges(t.url, words), seenIn: (prevHit?.seenIn ?? 0) + 1,
        });
      }
    }
    return [...best.values()].sort((a, b) => b.titleMatches.length - a.titleMatches.length || b.createdAt - a.createdAt).slice(0, limit);
  },
  setSnapshotPinned: async (id, pinned) => {
    const s = byId(id);
    if (s) s.snapshot.isPinned = pinned;
  },
  setSnapshotNote: async (id, note) => {
    const s = byId(id);
    if (s) s.snapshot.note = note?.trim() || null;
  },
  deleteSnapshot: async (id) => {
    const i = snapshots.findIndex((s) => s.snapshot.id === id);
    if (i >= 0) snapshots.splice(i, 1);
    return i >= 0;
  },
  async compareSnapshots(oldId, newId): Promise<CompareView | null> {
    const a = byId(oldId);
    const b = byId(newId);
    if (!a || !b) return null;
    const d = diff(a.tabs, b.tabs);
    return {
      old: a.snapshot, new: b.snapshot, oldTabs: a.tabs, newTabs: b.tabs, matched: d.matched,
      missing: d.missing.map((t) => t.id), extra: d.extra.map((t) => t.id), suspect: d.suspect.map((t) => t.id),
    };
  },
  getFavicons: async (ids) => ids.map((id) => favicons.get(id)).filter((f): f is NonNullable<typeof f> => Boolean(f)),
  setFaviconColor: async (id, color) => {
    const f = favicons.get(id);
    if (f) f.dominantColor = color;
  },
  getSettings: async () => ({ ...settings, excludedPatterns: [...settings.excludedPatterns] }),
  async updateSettings(next) {
    const pausedChanged = next.paused !== settings.paused;
    settings = { ...next };
    if (pausedChanged) emit({ type: "pausedChanged", paused: next.paused });
    emit({ type: "settingsChanged" });
    return settings;
  },
  async prunePreview(retentionDays, maxSnapshots, bySource = {}) {
    const sorted = [...snapshots].sort((a, b) => a.snapshot.lastSeenAt - b.snapshot.lastSeenAt);
    const cutoffFor = (clientId: string) => Date.now() - (bySource[clientId] ?? bySource[installOf(clientId)] ?? retentionDays) * DAY;
    const protectedIds = new Set<number>();
    const latest = new Map<string, SnapshotWithTabs>();
    const preClose = new Map<string, SnapshotWithTabs>();
    for (const s of sorted) {
      latest.set(s.snapshot.clientId, s);
      if (s.snapshot.isPreClose) preClose.set(s.snapshot.clientId, s);
      if (s.snapshot.isPinned) protectedIds.add(s.snapshot.id);
    }
    for (const s of [...latest.values(), ...preClose.values()]) protectedIds.add(s.snapshot.id);
    const del = new Set(sorted.filter((s) => !protectedIds.has(s.snapshot.id) && s.snapshot.lastSeenAt < cutoffFor(s.snapshot.clientId)).map((s) => s.snapshot.id));
    let remaining = sorted.length - del.size;
    for (const s of sorted) {
      if (remaining <= maxSnapshots) break;
      if (!protectedIds.has(s.snapshot.id) && !del.has(s.snapshot.id)) {
        del.add(s.snapshot.id);
        remaining--;
      }
    }
    const kept = sorted.filter((s) => !del.has(s.snapshot.id));
    return {
      snapshots: del.size,
      tabs: sorted.filter((s) => del.has(s.snapshot.id)).reduce((n, s) => n + s.tabs.length, 0),
      oldestKept: kept.length ? Math.min(...kept.map((s) => s.snapshot.createdAt)) : null,
      totalSnapshots: sorted.length,
    };
  },
  snapshotApps: async (id) => (["chrome-main", "simulated-client"].includes(byId(id)?.snapshot.clientId ?? "") ? appsFor(id) : []),
  runningApps: async () => RUNNING_NOW,
  launchApp: async () => {
    await wait(300);
  },
  documentsAccess: async () => documentsAccess,
  requestDocumentsAccess: async () => (documentsAccess = "granted"),
  async nativeBrowsers() {
    const names: [string, string][] = [["safari", "Safari"], ["chrome", "Chrome"], ["edge", "Edge"], ["brave", "Brave"], ["arc", "Arc"], ["vivaldi", "Vivaldi"]];
    // Chrome has the extension in the seeded history; Safari is read without it.
    const state = (id: string, on: boolean) => (!on ? "off" : id === "safari" ? "ok" : id === "chrome" ? "extension" : "notRunning");
    return {
      supported: true,
      method: "appleEvents" as const,
      browsers: names.map(([id, name]) => {
        const enabled = settings.nativeBrowsers.includes(id);
        const s = state(id, enabled) as NativeReport["browsers"][number]["state"];
        return { id, name, enabled, state: s, tabs: s === "ok" ? 6 : null, checkedAt: enabled ? Date.now() - 4000 : null };
      }),
    };
  },
  snapshotNow: async () => (paired ? 1 : 0),
  showMainWindow: async () => {},
  // ?fit=wayland (or notch, topEdge) pretends to be another computer.
  islandFit: async () => (new URLSearchParams(location.search).get("fit") as IslandFit | null) ?? "menuBar",
  // ?notch draws the island around a pretend camera notch.
  islandResize: async () => (new URLSearchParams(location.search).has("notch") ? { notchWidth: 185, notchHeight: 32, barHeight: 32 } : { notchWidth: 0, notchHeight: 0, barHeight: 30 }),
  hideTrayPopover: async () => {},
  quitApp: async () => {},
  exportHistory: async () => snapshots.length,
  importHistory: async () => ({ snapshotsAdded: 0, snapshotsSkipped: snapshots.length, tabsAdded: 0, tabsExcluded: 0 }),
  async deleteAllData() {
    snapshots.splice(0, snapshots.length);
    recoveries.splice(0, recoveries.length);
    paired = false;
    emit({ type: "settingsChanged" });
  },
  onOpenPalette: async () => () => {},
  onOpenTarget: async () => () => {},
  recentlyClosed: async () => [
    { clientId: "chrome-main", browser: "chrome", url: "https://www.figma.com/file/x81Kq/TabKeeper-UI", title: "TabKeeper UI – Figma", closedAt: Date.now() - 4 * 60_000 },
    { clientId: "chrome-main", browser: "chrome", url: "https://stackoverflow.com/questions/31424561/sqlite-fts5-prefix-query", title: "SQLite FTS5 prefix query - Stack Overflow", closedAt: Date.now() - 22 * 60_000 },
  ],
};

/** Harness hook: when paired from onboarding in web mode, flip to paired and announce it. */
export function mockCompletePairing() {
  paired = true;
  emit({ type: "paired", clientId: "chrome-main", browser: "chrome" });
}
