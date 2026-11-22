// In-memory backend for `pnpm dev:web`. Phase 4 replaces the tiny seed with 60 days of history.
import type { Backend, ServerEvent, SnapshotWithTabs, Status, TabRow } from "./types";

const now = Date.now();
const urls: [string, string][] = [
  ["https://mail.example.com/inbox", "Inbox (3)"],
  ["https://github.com/tauri-apps/tauri", "tauri-apps/tauri: Build smaller, faster, and more secure desktop apps"],
  ["https://docs.rs/rusqlite/latest/rusqlite/", "rusqlite - Rust"],
  ["https://news.ycombinator.com/", "Hacker News"],
  ["https://en.wikipedia.org/wiki/Time_machine", "Time machine - Wikipedia"],
  ["https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions", "Browser extensions | MDN"],
  ["https://calendar.example.com/week", "Calendar - Week of Nov 17"],
];

const tabs: TabRow[] = urls.map(([url, title], i) => ({
  id: i + 1,
  snapshotId: 1,
  browserWindowId: i < 4 ? 1 : 2,
  windowOrder: i < 4 ? 0 : 1,
  tabIndex: i < 4 ? i : i - 4,
  url,
  normalizedUrl: url,
  title,
  isActive: i === 0 || i === 4,
  isPinnedTab: i === 0,
  groupId: null,
  groupTitle: null,
  groupColor: null,
  flags: 0,
  faviconId: null,
}));

let paused = false;
const latest: SnapshotWithTabs = {
  snapshot: {
    id: 1,
    createdAt: now - 5 * 60_000,
    lastSeenAt: now - 12_000,
    source: "extension",
    browser: "chrome",
    clientId: "mock-client-1",
    browserSessionId: "mock-session",
    trigger: "heartbeat",
    tabCount: tabs.length,
    windowCount: 2,
    contentHash: "mock",
    isPinned: false,
    isPreClose: false,
    isClosing: false,
    note: null,
  },
  tabs,
};

export const mockBackend: Backend = {
  async getStatus(): Promise<Status> {
    return {
      port: 47653,
      pairing: { code: "K7MXQ4", expiresInSecs: 287 },
      clients: [{ id: "mock-client-1", browser: "chrome", extensionVersion: "0.1.0", pairedAt: now - 86_400_000, lastSeenAt: now - 12_000 }],
      paused,
      dataDir: "(mock)",
      dbSizeBytes: 1_234_567,
    };
  },
  latestSnapshot: async () => latest,
  rotatePairingCode: async () => ({ code: "P3RWZ8", expiresInSecs: 300 }),
  setPaused: async (p) => (paused = p),
  getFavicon: async () => null,
  onServerEvent: async (_cb: (e: ServerEvent) => void) => () => {},
};
