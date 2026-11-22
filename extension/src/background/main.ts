// Wires the Tracker to the real browser APIs.
import { browser } from "wxt/browser";
import type { PopupRequest, PopupResponse } from "../lib/messages";
import { makeStore, type StorageArea } from "../lib/store";
import { HttpTransport } from "../lib/transport";
import { flattenClosed } from "./closed";
import { makeFaviconReader } from "./favicon";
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

function scheduleHeartbeat(seconds: number) {
  // Chrome's minimum alarm period is 30 seconds.
  void browser.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: Math.max(30, seconds) / 60 });
}

export function startBackground(): void {
  const store = makeStore(wrapArea(browser.storage.local), wrapArea(browser.storage.session));
  const transport = new HttpTransport({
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
  const tracker = new Tracker({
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
  browser.runtime.onInstalled.addListener(() => void tracker.send("startup"));

  void store.local.get("heartbeatSeconds").then((s) => scheduleHeartbeat(s ?? DEFAULT_HEARTBEAT_SECONDS));
  browser.alarms.onAlarm.addListener((a) => {
    if (a.name === HEARTBEAT_ALARM) void tracker.send("heartbeat");
  });

  browser.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse: (r: PopupResponse) => void) => {
    const req = msg as PopupRequest;
    const work = req.type === "getState" ? tracker.popupState().then((state) => ({ ok: true as const, state })) : tracker.handle(req);
    void work.then(sendResponse);
    return true; // keep the channel open for the async response
  });
}
