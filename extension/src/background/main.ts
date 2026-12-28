// Wires the Tracker to the real browser APIs.
import { browser } from "wxt/browser";
import type { PopupRequest, PopupResponse } from "../lib/messages";
import { makeStore, type StorageArea } from "../lib/store";
import { HttpTransport, LiveChannel, type SocketLike } from "@tabkeeper/client";
import type { Bounds } from "@tabkeeper/shared";
import { flattenClosed } from "./closed";
import { makeFaviconReader } from "./favicon";
import { reopenTabs, type TabsApi } from "./reopen";
import type { RawGroup, RawWindow } from "./snapshot";
import { Tracker } from "./tracker";

const HEARTBEAT_ALARM = "heartbeat";
const DEFAULT_HEARTBEAT_SECONDS = 60;

function wrapArea(area: {
  get(k: string): Promise<Record<string, unknown>>;
  set(i: Record<string, unknown>): Promise<void>;
  remove(k: string): Promise<void>;
}): StorageArea {
  return { get: (k) => area.get(k), set: (i) => area.set(i), remove: (k) => area.remove(k) };
}

const tabsApi: TabsApi = {
  async createWindow(content, bounds) {
    const create = (b: Bounds | null) => browser.windows.create({ ...content, focused: true, ...b });
    // The browser refuses a place that is off the screen (a monitor that is gone now).
    const w = await (bounds ? create(bounds).catch(() => create(null)) : create(null));
    // Firefox leaves the tabs out when the window was made from an existing tab.
    return { windowId: w!.id!, tabId: "tabId" in content ? content.tabId : w!.tabs![0]!.id! };
  },
  async openWindows() {
    return (await browser.windows.getAll({ windowTypes: ["normal"] })).map((w) => w.id!);
  },
  async lastFocusedWindow() {
    try {
      const w = await browser.windows.getLastFocused({ windowTypes: ["normal"] });
      return w.id ?? null;
    } catch {
      return null;
    }
  },
  async createTab({ windowId, url, pinned, index }) {
    const t = await browser.tabs.create({ windowId, url, pinned, index, active: false });
    return t.id!;
  },
  async closedTabs() {
    const ids = new Map<string, string[]>();
    for (const s of (await browser.sessions?.getRecentlyClosed()) ?? []) {
      for (const t of s.tab ? [s.tab] : (s.window?.tabs ?? [])) {
        if (t.url && t.sessionId) ids.set(t.url, [...(ids.get(t.url) ?? []), t.sessionId]);
      }
    }
    return ids;
  },
  async undoClose(sessionId) {
    const { tab } = await browser.sessions.restore(sessionId);
    return { windowId: tab!.windowId!, tabId: tab!.id! };
  },
  async closedWindows() {
    return ((await browser.sessions?.getRecentlyClosed()) ?? []).flatMap(({ window: w }) =>
      w?.sessionId ? [{ sessionId: w.sessionId, urls: (w.tabs ?? []).map((t) => t.url ?? "") }] : [],
    );
  },
  async undoCloseWindow(sessionId) {
    await browser.sessions.restore(sessionId);
  },
  async moveTab(tabId, windowId, index) {
    await browser.tabs.move(tabId, { windowId, index });
  },
  async activate(tabId) {
    await browser.tabs.update(tabId, { active: true });
  },
  async setPinned(tabId, pinned) {
    await browser.tabs.update(tabId, { pinned });
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

// Tab groups: Chromium has tabs.group + tabGroups.update. Elsewhere tabs stay ungrouped.
const chromeLike = browser as unknown as {
  tabs: { group?(o: { tabIds: number[]; createProperties: { windowId: number } }): Promise<number> };
  tabGroups?: { update(id: number, p: { title?: string; color?: string }): Promise<unknown> };
};
if (chromeLike.tabs.group && chromeLike.tabGroups) {
  tabsApi.group = async (windowId, tabIds, title, color) => {
    const id = await chromeLike.tabs.group!({ tabIds, createProperties: { windowId } });
    await chromeLike.tabGroups!.update(id, { ...(title ? { title } : {}), ...(color ? { color } : {}) });
  };
}

function scheduleHeartbeat(seconds: number) {
  // Chrome's minimum alarm period is 30 seconds.
  void browser.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: Math.max(30, seconds) / 60 });
}

export function startBackground(): void {
  const store = makeStore(wrapArea(browser.storage.local), wrapArea(browser.storage.session));
  const transport = new HttpTransport({
    getServerKey: () => store.local.get("serverKey"),
    getCachedPort: () => store.local.get("cachedPort"),
    setCachedPort: (p) => store.local.set("cachedPort", p),
  });
  const readTabs = async () => {
    const windows = (await browser.windows.getAll({ populate: true })) as unknown as RawWindow[];
    // tabGroups exists only in Chromium.
    const tg = (browser as unknown as { tabGroups?: { query(q: object): Promise<RawGroup[]> } }).tabGroups;
    const groups = tg ? await tg.query({}).catch(() => []) : [];
    return { windows, groups };
  };
  const readRecentlyClosed = async () => {
    if (!browser.sessions?.getRecentlyClosed) return [];
    const sessions = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
    return flattenClosed(sessions as never, {
      includeInternalPages: (await store.local.get("includeInternalPages")) ?? false,
      includePrivateWindows: (await store.local.get("includePrivateWindows")) ?? false,
    }, Date.now());
  };
  // eslint-disable-next-line prefer-const -- assigned below; the live channel calls it later
  let tracker: Tracker;
  const live = new LiveChannel({
    wsUrl: () => transport.wsUrl(),
    token: () => store.local.get("token"),
    open: (url) => new WebSocket(url) as unknown as SocketLike,
    reopen: (tabs, newWindow) => reopenTabs(tabsApi, tabs, newWindow),
    snapshotNow: () => void tracker.send("manual"),
  });
  tracker = new Tracker({
    onDelivered: () => void live.ensure(),
    store,
    transport,
    readTabs,
    readRecentlyClosed,
    readFavicon: makeFaviconReader(import.meta.env.BROWSER !== "firefox", (p) => browser.runtime.getURL(p as never)),
    onHeartbeatChange: scheduleHeartbeat,
    extensionVersion: browser.runtime.getManifest().version,
  });
  const changed = () => tracker.onChange();

  browser.tabs.onCreated.addListener(changed);
  browser.tabs.onUpdated.addListener((_id, info) => {
    // Title-only and favicon-only updates do not change what would be restored.
    if (info.url !== undefined || info.status !== undefined || info.pinned !== undefined || info.discarded !== undefined || "groupId" in info) changed();
  });
  browser.tabs.onRemoved.addListener((_id, info) => tracker.onChange(info.isWindowClosing));
  browser.tabs.onMoved.addListener(changed);
  browser.tabs.onAttached.addListener(changed);
  browser.tabs.onDetached.addListener(changed);
  browser.tabs.onActivated.addListener(changed);
  browser.windows.onCreated.addListener(changed);
  browser.windows.onRemoved.addListener(changed);

  browser.runtime.onStartup.addListener(() => void tracker.send("startup"));
  // Every service worker start (including wake-ups) tries to reopen the live channel.
  void live.ensure();
  browser.runtime.onInstalled.addListener(() => void tracker.send("startup"));

  void store.local.get("heartbeatSeconds").then((s) => scheduleHeartbeat(s ?? DEFAULT_HEARTBEAT_SECONDS));
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === HEARTBEAT_ALARM) {
      void tracker.send("heartbeat");
      void live.ensure();
    }
  });

  browser.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse: (r: PopupResponse) => void) => {
    const req = msg as PopupRequest;
    const work = req.type === "getState" ? tracker.popupState().then((state) => ({ ok: true as const, state })) : tracker.handle(req);
    void work.then(sendResponse);
    return true; // keep the channel open for the async response
  });
}
