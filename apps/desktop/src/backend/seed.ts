// Deterministic fake history for the web harness and screenshots: 60 days of a Chrome profile
// (7-tab focus days and 40-tab research weeks, a few restarts) and a lighter Firefox profile.
// About 40% of domains have no favicon so the generated glyphs show up too.
import type { FaviconData, SnapshotWithTabs, TabRow } from "./types";
import { FLAG_BROKEN, FLAG_DISCARDED } from "./types";

export const DAY = 86_400_000;

/** mulberry32: small seeded PRNG so every run of the harness shows the same history. */
export function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Site {
  domain: string;
  color?: string; // favicon color; undefined = no favicon
  pages: [path: string, title: string][];
}

const SITES: Site[] = [
  { domain: "github.com", color: "#24292f", pages: [["/tauri-apps/tauri", "tauri-apps/tauri: Build smaller, faster, and more secure desktop applications"], ["/tauri-apps/tauri/issues/9812", "Tray icon flickers on Windows 11 · Issue #9812"], ["/rusqlite/rusqlite/pull/1530", "Add FTS5 helpers by contributor · Pull Request #1530"], ["/pmndrs/zustand", "pmndrs/zustand: Bear necessities for state management in React"], ["/wxt-dev/wxt/discussions/1201", "MV3 service worker keeps dying · Discussion #1201"]] },
  { domain: "docs.rs", color: "#e57324", pages: [["/rusqlite/latest/rusqlite/", "rusqlite - Rust"], ["/axum/latest/axum/extract/ws/", "axum::extract::ws - Rust"], ["/tokio/latest/tokio/sync/broadcast/", "tokio::sync::broadcast - Rust"], ["/url/latest/url/struct.Url.html", "Url in url - Rust"]] },
  { domain: "developer.mozilla.org", color: "#1b1b1b", pages: [["/en-US/docs/Web/API/WebSocket", "WebSocket - Web APIs | MDN"], ["/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs", "tabs - Mozilla | MDN"], ["/en-US/docs/Web/CSS/backdrop-filter", "backdrop-filter - CSS | MDN"], ["/en-US/docs/Web/API/OffscreenCanvas", "OffscreenCanvas - Web APIs | MDN"]] },
  { domain: "en.wikipedia.org", pages: [["/wiki/Time_machine", "Time machine - Wikipedia"], ["/wiki/Write-ahead_logging", "Write-ahead logging - Wikipedia"], ["/wiki/Bloom_filter", "Bloom filter - Wikipedia"], ["/wiki/Okapi_BM25", "Okapi BM25 - Wikipedia"]] },
  { domain: "news.ycombinator.com", color: "#ff6600", pages: [["/", "Hacker News"], ["/item?id=42133417", "Show HN: A local-first tab history for your browser | Hacker News"]] },
  { domain: "mail.example.com", color: "#d93025", pages: [["/inbox", "Inbox (3)"], ["/inbox/thread-7781", "Re: Q4 planning doc"]] },
  { domain: "calendar.example.com", color: "#1a73e8", pages: [["/week", "Calendar - Week of Nov 17"]] },
  { domain: "linear.app", color: "#5e6ad2", pages: [["/team/TK/issue/TK-142", "TK-142 Recovery sheet: ghost cards"], ["/team/TK/board", "TabKeeper · Board"], ["/team/TK/issue/TK-151", "TK-151 Settle detection flakes on slow restores"]] },
  { domain: "www.figma.com", color: "#a259ff", pages: [["/file/x81Kq/TabKeeper-UI", "TabKeeper UI – Figma"], ["/file/x81Kq/TabKeeper-UI?node-id=12-4", "Scrubber explorations – Figma"]] },
  { domain: "stackoverflow.com", color: "#f48024", pages: [["/questions/66618136/chrome-extension-mv3-service-worker-websocket", "Chrome extension MV3 service worker WebSocket - Stack Overflow"], ["/questions/31424561/sqlite-fts5-prefix-query", "SQLite FTS5 prefix query - Stack Overflow"]] },
  { domain: "www.youtube.com", color: "#ff0000", pages: [["/watch?v=dQ9a1z", "Designing motion for interfaces — conference talk"], ["/watch?v=r7fh2k", "Lofi beats to code to"]] },
  { domain: "arxiv.org", pages: [["/abs/2402.01234", "[2402.01234] Learned Index Structures Revisited"], ["/pdf/2311.04551", "2311.04551.pdf"]] },
  { domain: "www.notion.so", color: "#191919", pages: [["/tabkeeper/Roadmap-a81b", "Roadmap"], ["/tabkeeper/Phase-4-UI-c11e", "Phase 4 – UI"]] },
  { domain: "tauri.app", color: "#24c8db", pages: [["/develop/system-tray/", "System Tray | Tauri"], ["/plugin/notification/", "Notifications | Tauri"], ["/distribute/", "Distribute | Tauri"]] },
  { domain: "www.reddit.com", color: "#ff4500", pages: [["/r/rust/comments/1g2x/", "Async drop is finally here? : r/rust"]] },
  { domain: "www.example.org", pages: [["/recipes/lentil-soup", "Lentil soup recipe"], ["/recipes/focaccia", "Overnight focaccia"]] },
  { domain: "maps.example.net", pages: [["/place/kyoto-station", "Kyoto Station – Maps"]] },
  { domain: "www.bbc.co.uk", color: "#bb1919", pages: [["/news/technology-6781", "The browser tabs we never close - BBC News"]] },
  { domain: "tailwindcss.com", color: "#38bdf8", pages: [["/docs/backdrop-blur", "backdrop-blur - Tailwind CSS"]] },
  { domain: "www.framer.com", color: "#0055ff", pages: [["/motion/transition/", "Transitions | Motion"]] },
  { domain: "sqlite.org", pages: [["/fts5.html", "SQLite FTS5 Extension"], ["/wal.html", "Write-Ahead Logging"]] },
  { domain: "web.dev", color: "#3740ff", pages: [["/articles/prefers-reduced-motion", "prefers-reduced-motion: Sometimes less movement is more"]] },
  { domain: "flights.example.com", pages: [["/search?from=SFO&to=KIX", "SFO to KIX · Flights"]] },
  { domain: "localhost:5173", pages: [["/", "TabKeeper (dev)"]] },
];

const GROUPS: [string, string][] = [["Work", "blue"], ["Research", "purple"], ["Trip", "green"], ["Reading", "yellow"]];

function svgFavicon(color: string, letter: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" font-family="Arial" font-weight="700" font-size="17" fill="#fff" text-anchor="middle">${letter}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

export interface SeedData {
  snapshots: SnapshotWithTabs[];
  favicons: Map<number, FaviconData>;
}

export function buildSeed(now: number): SeedData {
  const rand = prng(20261122);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]!;
  let nextId = 1;
  const favicons = new Map<number, FaviconData>();
  const faviconByDomain = new Map<string, number>();
  for (const s of SITES) {
    if (!s.color) continue;
    const id = nextId++;
    favicons.set(id, { id, domain: s.domain, dataUrl: svgFavicon(s.color, s.domain.replace(/^www\./, "")[0]!.toUpperCase()), dominantColor: s.color });
    faviconByDomain.set(s.domain, id);
  }

  type Open = { url: string; title: string; domain: string; window: number; pinned: boolean; group: [string, string] | null; flags: number; appId?: string };
  const page = (): Open => {
    const s = pick(SITES);
    const [path, title] = pick(s.pages);
    return { url: `https://${s.domain}${path}`, title, domain: s.domain, window: 0, pinned: false, group: null, flags: 0 };
  };

  const snapshots: SnapshotWithTabs[] = [];
  const record = (clientId: string, browser: string, session: string, at: number, tabs: Open[], extra: Partial<SnapshotWithTabs["snapshot"]> = {}) => {
    const id = nextId++;
    const perWindow = new Map<number, number>();
    const rows: TabRow[] = tabs.map((t) => {
      const idx = perWindow.get(t.window) ?? 0;
      perWindow.set(t.window, idx + 1);
      return {
        id: nextId++, snapshotId: id, browserWindowId: 100 + t.window, windowOrder: t.window, tabIndex: idx,
        url: t.url, normalizedUrl: t.url.replace(/\/$/, "").toLowerCase(), title: t.title, isActive: idx === 0,
        isPinnedTab: t.pinned, groupId: t.group ? GROUPS.findIndex((g) => g[0] === t.group![0]) + 1 : null,
        groupTitle: t.group?.[0] ?? null, groupColor: t.group?.[1] ?? null, flags: t.flags,
        faviconId: faviconByDomain.get(t.domain) ?? null, appId: t.appId ?? null,
      };
    });
    snapshots.push({
      snapshot: {
        id, createdAt: at, lastSeenAt: at + Math.floor(rand() * 40) * 60_000, source: "extension", browser, clientId,
        browserSessionId: session, trigger: "change", tabCount: rows.length, windowCount: perWindow.size || 0,
        contentHash: String(id), isPinned: false, isPreClose: false, isClosing: false, note: null,
        sourceKind: "browser", sourceName: null, sourceApp: null, ...extra,
      },
      tabs: rows,
    });
    return id;
  };

  // Chrome: day-by-day evolution. Research weeks grow to ~40 tabs over 3 windows; focus weeks ~7.
  const open: Open[] = [];
  let session = 1;
  const start = now - 60 * DAY;
  for (let d = 0; d < 60; d++) {
    const research = Math.floor(d / 7) % 2 === 1;
    const target = research ? 34 + Math.floor(rand() * 10) : 6 + Math.floor(rand() * 3);
    const dayStart = start + d * DAY + 8 * 3_600_000;
    const ticks = 5 + Math.floor(rand() * 6);
    if (d % 9 === 4) {
      // A restart: the last snapshot of the session becomes the recovery baseline.
      const last = snapshots[snapshots.length - 1];
      if (last) last.snapshot.isPreClose = true;
      session++;
    }
    for (let k = 0; k < ticks; k++) {
      const at = dayStart + Math.floor((k / ticks) * 14 * 3_600_000 + rand() * 40 * 60_000);
      // Drift toward the target size, with churn.
      const churn = 1 + Math.floor(rand() * (research ? 5 : 2));
      for (let c = 0; c < churn && open.length > 1; c++) if (rand() < 0.5 || open.length > target) open.splice(1 + Math.floor(rand() * (open.length - 1)), 1);
      while (open.length < target) {
        const p = page();
        if (open.some((o) => o.url === p.url)) continue;
        p.window = research ? Math.floor(rand() * 3) : rand() < 0.2 ? 1 : 0;
        p.group = research && rand() < 0.45 ? pick(GROUPS) : null;
        p.flags = rand() < 0.08 ? FLAG_DISCARDED : 0;
        open.push(p);
        if (!research && open.length >= target) break;
      }
      if (open[0]) {
        open[0] = { ...open[0], url: "https://mail.example.com/inbox", title: "Inbox (3)", domain: "mail.example.com", window: 0, pinned: true, group: null };
      }
      open.sort((a, b) => a.window - b.window || Number(b.pinned) - Number(a.pinned));
      const broken = rand() < 0.04 ? open.map((o, i) => (i === open.length - 1 ? { ...o, flags: FLAG_BROKEN, title: "This site can’t be reached" } : o)) : open;
      record("chrome-main", "chrome", `chrome-s${session}`, at, broken);
    }
  }
  // Friday before the trip, pinned with a note.
  const trip = snapshots.find((s) => s.snapshot.createdAt > now - 18 * DAY);
  if (trip) {
    trip.snapshot.isPinned = true;
    trip.snapshot.note = "Before the Kyoto trip";
  }

  // Firefox: a smaller reading profile, a couple of snapshots every few days.
  let ff: Open[] = [];
  for (let d = 0; d < 60; d += 3) {
    for (let k = 0; k < 2; k++) {
      while (ff.length < 4 + Math.floor(rand() * 4)) ff.push({ ...page(), window: 0 });
      if (rand() < 0.5) ff.splice(Math.floor(rand() * ff.length), 1);
      record("firefox-reading", "firefox", `ff-s${1 + Math.floor(d / 20)}`, start + d * DAY + (19 + k * 2) * 3_600_000, ff);
    }
  }
  ff = [];

  // VS Code: one window on the "api" project; files come and go every couple of days, with a
  // restart that lost two of them.
  const API = "file:///Users/me/code/api/";
  const FILES = ["src/main.rs", "src/server/mod.rs", "src/db/schema.sql", "src/db/snapshots.rs", "Cargo.toml", "README.md", "tests/flow.rs", "src/protocol.rs"];
  const editor = { sourceKind: "editor" as const, sourceName: "Visual Studio Code · api", sourceApp: "vscode" };
  let files: Open[] = [];
  let vsSession = 1;
  for (let d = 0; d < 60; d += 2) {
    if (d % 14 === 10) {
      const last = [...snapshots].reverse().find((s) => s.snapshot.clientId === "vscode-7f3a9c-wb41d2e");
      if (last) last.snapshot.isPreClose = true;
      vsSession++;
      files = files.slice(0, Math.max(1, files.length - 2));
    }
    while (files.length < 4 + Math.floor(rand() * 3)) {
      const f = pick(FILES);
      if (files.some((x) => x.url === API + f)) continue;
      files.push({ url: API + f, title: f.split("/").pop()!, domain: "", window: 0, pinned: false, group: null, flags: 0 });
    }
    if (rand() < 0.4) files.splice(Math.floor(rand() * files.length), 1);
    record("vscode-7f3a9c-wb41d2e", "unknown", `vs-s${vsSession}`, start + d * DAY + 10 * 3_600_000, files, editor);
  }

  // This Mac: documents open in other apps, sampled by the app itself; a reboot every few weeks.
  // Like server::local::build_push: one "window" per app, named after it, apps in name order.
  const DOCS: [string, string, string, string][] = [
    ["file:///Users/me/Documents/Budget.numbers", "Budget", "com.apple.iWork.Numbers", "Numbers"],
    ["file:///Users/me/Documents/Q4%20plan.pages", "Q4 plan", "com.apple.iWork.Pages", "Pages"],
    ["file:///Users/me/Downloads/2311.04551.pdf", "2311.04551.pdf", "com.apple.Preview", "Preview"],
    ["file:///Users/me/Downloads/lease-2026.pdf", "lease-2026.pdf", "com.apple.Preview", "Preview"],
    ["file:///Users/me/Desktop/Kyoto%20itinerary.docx", "Kyoto itinerary", "com.microsoft.Word", "Word"],
  ];
  const local = { sourceKind: "apps" as const, sourceName: "This Mac", sourceApp: "local" };
  for (let d = 0; d < 60; d += 3) {
    const open = DOCS.filter((_, i) => (d + i * 7) % 5 !== 0);
    const apps = [...new Set(open.map((x) => x[3]))];
    record("local-apps", "unknown", `boot-${1 + Math.floor(d / 21)}`, start + d * DAY + 9 * 3_600_000,
      open.map(([url, title, appId, app]) => ({ url, title, domain: "", window: apps.indexOf(app), pinned: false, group: [app, ""] as [string, string], flags: 0, appId })), local);
  }
  snapshots.sort((a, b) => a.snapshot.createdAt - b.snapshot.createdAt);
  // The newest Chrome snapshot was seen moments ago.
  const latest = [...snapshots].reverse().find((s) => s.snapshot.clientId === "chrome-main");
  if (latest) latest.snapshot.lastSeenAt = now - 12_000;
  return { snapshots, favicons };
}
