import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedTab, SnapshotPush, StatusResponse } from "@tabkeeper/shared";
import { getClientId, getSessionId } from "../src/background/session";
import { DEBOUNCE_MS, FAVICON_REFRESH_MS, Tracker } from "../src/background/tracker";
import type { RawTab, RawWindow } from "../src/background/snapshot";
import { makeStore, memoryArea } from "../src/lib/store";
import { TransportError, type Transport } from "@tabkeeper/client";

const TOKEN = "t".repeat(64);
const rawTab = (index: number, url: string, extra: Partial<RawTab> = {}): RawTab => ({
  id: 100 + index, windowId: 1, index, url, title: url, active: index === 0, pinned: false, incognito: false, status: "complete", ...extra,
});

function setup(initialUrls = ["https://a.com"]) {
  const local = memoryArea();
  const session = memoryArea();
  const store = makeStore(local, session);
  const sent: SnapshotPush[] = [];
  let clock = 1_000_000;
  let windows: RawWindow[] = [{ id: 1, focused: true, incognito: false, tabs: initialUrls.map((u, i) => rawTab(i, u)) }];
  let closed: ClosedTab[] = [];
  const appStatus: StatusResponse = { paused: false, clientId: "x", includeInternalPages: false, includePrivateWindows: false, heartbeatSeconds: 60 };
  const transport: Transport & { fail?: TransportError; down: boolean } = {
    down: false,
    wsUrl: async () => "ws://127.0.0.1:47653/v1/ws",
    pair: vi.fn(async () => ({ token: TOKEN, serverKey: "k".repeat(64) })),
    status: vi.fn(async () => {
      if (transport.down) throw new TransportError("app_not_running", "down");
      return { ...appStatus };
    }),
    setPaused: vi.fn(async (_t: string, paused: boolean) => {
      if (transport.down) throw new TransportError("app_not_running", "down");
      appStatus.paused = paused;
      return { ...appStatus };
    }),
    sendSnapshot: vi.fn(async (_t: string, s: SnapshotPush) => {
      if (transport.down) throw new TransportError("app_not_running", "connection failed");
      if (transport.fail) throw transport.fail;
      sent.push(structuredClone(s));
      return { snapshotId: sent.length, deduped: false, paused: appStatus.paused };
    }),
  };
  const readFavicon = vi.fn(async (pageUrl: string) => `data:image/png;base64,${btoa(new URL(pageUrl).hostname)}`);
  const onHeartbeatChange = vi.fn();
  const followUps: { fn: () => void; ms: number }[] = [];
  const onDelivered = vi.fn();
  const tracker = new Tracker({
    store,
    transport,
    readTabs: async () => ({ windows, groups: [] }),
    readFavicon,
    readRecentlyClosed: async () => closed,
    onHeartbeatChange,
    onDelivered,
    schedule: (fn, ms) => followUps.push({ fn, ms }),
    extensionVersion: "0.1.0",
    now: () => clock,
    bufferSize: 5,
  });
  return {
    store, local, session, sent, transport, tracker, readFavicon, appStatus, onHeartbeatChange, followUps, onDelivered,
    setTabs: (urls: string[], extra: Partial<RawTab> = {}) => (windows = [{ id: 1, focused: true, incognito: false, tabs: urls.map((u, i) => rawTab(i, u, extra)) }]),
    placeWindow: () => Object.assign(windows[0]!, { left: 0, top: 0, width: 800, height: 600 }),
    setClosed: (c: ClosedTab[]) => (closed = c),
    tick: (ms: number) => (clock += ms),
    restartBrowser: () => { for (const k of Object.keys(session.data)) delete session.data[k]; },
  };
}

describe("session and client ids", () => {
  it("session id is stable within a session and new after storage.session is cleared", async () => {
    const { store, restartBrowser } = setup();
    const a = await getSessionId(store);
    const b = await getSessionId(store);
    expect(a.isNew).toBe(true);
    expect(b).toEqual({ id: a.id, isNew: false });
    restartBrowser();
    const c = await getSessionId(store);
    expect(c.isNew).toBe(true);
    expect(c.id).not.toBe(a.id);
    expect(c.id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("client id survives restarts", async () => {
    const { store, restartBrowser } = setup();
    const a = await getClientId(store);
    restartBrowser();
    expect(await getClientId(store)).toBe(a);
  });
});

describe("Tracker basics", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("buffers and reports needs_pairing without a token", async () => {
    const { tracker, sent, store } = setup();
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(0);
    expect((await tracker.popupState()).state).toBe("needs_pairing");
    expect(await store.local.get("buffer")).toHaveLength(1);
  });

  it("an app that refuses window positions still gets the snapshot", async () => {
    const { tracker, sent, store, transport, placeWindow } = setup();
    await store.local.set("token", TOKEN);
    placeWindow();
    const accept = transport.sendSnapshot;
    transport.sendSnapshot = async (t, s) => {
      if (s.windows.some((w) => w.bounds)) throw new TransportError("rejected", "400 bad_request");
      return accept(t, s);
    };
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.tabs).toHaveLength(1);
  });

  it("pairs, stores the token and sends a snapshot", async () => {
    const { tracker, sent, store, transport } = setup();
    const r = await tracker.handle({ type: "pair", code: " k7mxq4 " });
    expect(r.ok).toBe(true);
    expect(transport.pair).toHaveBeenCalledWith(expect.objectContaining({ code: "K7MXQ4", extensionVersion: "0.1.0" }));
    expect(await store.local.get("token")).toHaveLength(64);
    expect(sent.at(-1)!.buffered).toBe(false);
    expect(r.state.state).toBe("paired");
  });

  it("first snapshot of a session is marked startup", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", TOKEN);
    await tracker.send("heartbeat");
    await tracker.send("heartbeat");
    expect(sent.map((s) => s.trigger)).toEqual(["startup", "heartbeat"]);
    expect(sent[0]!.browserSessionId).toBe(sent[1]!.browserSessionId);
  });

  it("debounces bursts into one change snapshot", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", TOKEN);
    await tracker.send("heartbeat");
    for (let i = 0; i < 10; i++) {
      tracker.onChange();
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.trigger).toBe("change");
  });

  it("marks a snapshot closing when the burst included window-closing removals", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", TOKEN);
    tracker.onChange(true);
    tracker.onChange(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    tracker.onChange(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(sent.map((s) => s.closing)).toEqual([true, false]);
  });

  it("drops the token on unauthorized and asks for pairing again", async () => {
    const { tracker, store, transport } = setup();
    await store.local.set("token", TOKEN);
    transport.fail = new TransportError("unauthorized", "nope");
    await tracker.send("change");
    expect(await store.local.get("token")).toBeUndefined();
    expect((await tracker.popupState()).state).toBe("needs_pairing");
  });

  it("keeps the old pairing when pairing again fails", async () => {
    const { tracker, store, transport } = setup();
    await store.local.set("token", TOKEN);
    await store.local.set("serverKey", "old");
    transport.pair = vi.fn(async () => {
      expect(await store.local.get("token")).toBeUndefined();
      throw new TransportError("app_not_running", "down");
    });
    await tracker.handle({ type: "pair", code: "AAAAAA" });
    expect([await store.local.get("token"), await store.local.get("serverKey")]).toEqual([TOKEN, "old"]);
  });

  it("explains a wrong pairing code", async () => {
    const { tracker, transport } = setup();
    transport.pair = vi.fn(async () => {
      throw new TransportError("bad_pairing_code", "x");
    });
    const r = await tracker.handle({ type: "pair", code: "AAAAAA" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/wrong or expired/);
  });
});

describe("startup settle follow-ups", () => {
  it("a new browser session schedules quick follow-up snapshots once", async () => {
    const { tracker, store, followUps, sent, restartBrowser } = setup();
    await store.local.set("token", TOKEN);
    await tracker.send("startup");
    await tracker.send("heartbeat");
    expect(followUps.map((f) => f.ms)).toEqual([2000, 5000, 10_000, 20_000]);
    followUps[0]!.fn();
    await tracker.send("heartbeat"); // wait for the queued follow-up to finish
    expect(sent.map((s) => s.trigger)).toEqual(["startup", "heartbeat", "change", "heartbeat"]);
    restartBrowser();
    await tracker.send("startup");
    expect(followUps).toHaveLength(8);
  });

  it("reports delivery so the live channel can connect", async () => {
    const { tracker, store, onDelivered, transport } = setup();
    await store.local.set("token", TOKEN);
    await tracker.send("change");
    expect(onDelivered).toHaveBeenCalledTimes(1);
    transport.down = true;
    await tracker.send("change");
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });
});

describe("offline buffer", () => {
  it("buffers while the app is down and flushes in order, original times kept, when it returns", async () => {
    const { tracker, sent, store, transport, setTabs, tick } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    const times: number[] = [];
    for (const urls of [["https://a.com"], ["https://a.com", "https://b.com"], ["https://c.com"]]) {
      setTabs(urls);
      times.push(tick(60_000));
      await tracker.send("change");
    }
    expect((await tracker.popupState())).toMatchObject({ state: "app_not_running", buffered: 3 });
    expect(sent).toHaveLength(0);

    // Hours later the app is back.
    tick(5 * 3600_000);
    transport.down = false;
    await tracker.send("heartbeat");
    expect(sent.map((s) => [s.buffered, s.capturedAt])).toEqual([
      [true, times[0]], [true, times[1]], [true, times[2]], [false, times[2]! + 5 * 3600_000],
    ]);
    expect(await store.local.get("buffer")).toEqual([]);
  });

  it("identical heartbeats do not fill the buffer", async () => {
    const { tracker, store, transport, tick } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    const first = tick(1);
    for (let i = 0; i < 30; i++) {
      tick(60_000);
      await tracker.send("heartbeat");
    }
    const buf = (await store.local.get("buffer"))!;
    expect(buf).toHaveLength(1);
    expect(buf[0]!.capturedAt).toBe(first + 60_000);
  });

  it("keeps the last snapshot of an earlier browser session when the buffer overflows", async () => {
    const { tracker, store, transport, setTabs, restartBrowser } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    setTabs(["https://1.com", "https://2.com", "https://3.com", "https://4.com", "https://5.com", "https://6.com", "https://7.com"]);
    await tracker.send("change");
    const sevenTabSession = (await store.local.get("buffer"))![0]!.browserSessionId;
    restartBrowser();
    for (let i = 0; i < 10; i++) {
      setTabs([`https://new${i}.com`]);
      await tracker.send("change");
    }
    const buf = (await store.local.get("buffer"))!;
    expect(buf).toHaveLength(5);
    const kept = buf.find((s) => s.browserSessionId === sevenTabSession);
    expect(kept?.tabs).toHaveLength(7);
  });

  it("drops a buffered snapshot the app rejects instead of blocking the queue", async () => {
    const { tracker, sent, store, transport } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    await tracker.send("change");
    transport.down = false;
    let first = true;
    transport.sendSnapshot = vi.fn(async (_t: string, s: SnapshotPush) => {
      if (first) {
        first = false;
        throw new TransportError("rejected", "400 bad_request");
      }
      sent.push(s);
      return { snapshotId: 1, deduped: false, paused: false };
    });
    await tracker.send("manual");
    expect(sent).toHaveLength(1);
    expect(await store.local.get("buffer")).toEqual([]);
  });

  it("keeps everything while the app is busy, and sends it later", async () => {
    const { tracker, sent, store, transport, setTabs } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    await tracker.send("change");
    transport.down = false;
    setTabs(["https://b.com"]);
    transport.fail = new TransportError("busy", "429 rate_limited");
    await tracker.send("change");
    expect(await store.local.get("buffer")).toHaveLength(2);
    transport.fail = undefined;
    await tracker.send("change");
    expect(sent).toHaveLength(3);
  });

  it("snapshots taken before re-pairing are delivered after pairing", async () => {
    const { tracker, sent, store, transport } = setup();
    await store.local.set("token", TOKEN);
    transport.fail = new TransportError("unauthorized", "revoked");
    await tracker.send("change");
    transport.fail = undefined;
    await tracker.handle({ type: "pair", code: "ABCDEF" });
    expect(sent.map((s) => s.buffered)).toEqual([true, false]);
  });
});

describe("favicons and recently closed", () => {
  it("sends each domain's favicon once, and again after a failed send", async () => {
    const { tracker, sent, store, transport, setTabs, readFavicon } = setup(["https://a.com/1", "https://a.com/2", "https://b.com"]);
    await store.local.set("token", TOKEN);
    await tracker.send("change");
    expect(sent[0]!.favicons!.map((f) => f.domain)).toEqual(["a.com", "b.com"]);
    setTabs(["https://a.com/1", "https://b.com", "https://c.com"]);
    transport.down = true;
    await tracker.send("change");
    transport.down = false;
    await tracker.send("change");
    expect(sent.at(-1)!.favicons!.map((f) => f.domain)).toEqual(["c.com"]);
    readFavicon.mockClear();
    await tracker.send("change");
    expect(sent.at(-1)!.favicons).toBeUndefined();
    expect(readFavicon).not.toHaveBeenCalled();
  });

  it("refreshes favicons after a week but only sends changed ones", async () => {
    const { tracker, sent, store, tick, readFavicon } = setup(["https://a.com"]);
    await store.local.set("token", TOKEN);
    await tracker.send("change");
    tick(FAVICON_REFRESH_MS + 1);
    await tracker.send("change");
    expect(readFavicon).toHaveBeenCalledTimes(2);
    expect(sent.at(-1)!.favicons).toBeUndefined();
  });

  it("sends the recently closed list only when it changes", async () => {
    const { tracker, sent, store, setClosed } = setup();
    await store.local.set("token", TOKEN);
    setClosed([{ url: "https://x.com", title: "x", closedAt: 1 }]);
    await tracker.send("change");
    await tracker.send("change");
    setClosed([]);
    await tracker.send("change");
    expect(sent.map((s) => s.recentlyClosed?.length)).toEqual([1, undefined, 0]);
  });
});

describe("settings and pause sync", () => {
  it("adopts app settings on heartbeat and reschedules the alarm", async () => {
    const { tracker, store, appStatus, onHeartbeatChange, sent, setTabs } = setup();
    await store.local.set("token", TOKEN);
    appStatus.includeInternalPages = true;
    appStatus.heartbeatSeconds = 300;
    setTabs(["https://a.com", "chrome://settings"]);
    await tracker.send("heartbeat");
    expect(onHeartbeatChange).toHaveBeenCalledWith(300);
    expect(sent.at(-1)!.tabs.map((t) => t.url)).toEqual(["https://a.com", "chrome://settings"]);
  });

  it("pause in the popup reaches the app; resume in the app reaches the extension", async () => {
    const { tracker, store, appStatus, sent, transport } = setup();
    await store.local.set("token", TOKEN);
    await tracker.handle({ type: "setPaused", paused: true });
    expect(transport.setPaused).toHaveBeenCalledWith(TOKEN, true);
    expect(appStatus.paused).toBe(true);
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(0);
    appStatus.paused = false; // resumed from the app's tray
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(1);
    expect((await tracker.popupState()).paused).toBe(false);
  });

  it("a popup pause made while the app is down is applied when it comes back", async () => {
    const { tracker, store, appStatus, transport } = setup();
    await store.local.set("token", TOKEN);
    transport.down = true;
    await tracker.handle({ type: "setPaused", paused: true });
    expect(await store.local.get("pausePending")).toBe(true);
    transport.down = false;
    await tracker.send("heartbeat");
    expect(appStatus.paused).toBe(true);
    expect(await store.local.get("pausePending")).toBeUndefined();
  });

  it("an app reply saying paused pauses the extension", async () => {
    const { tracker, store, appStatus } = setup();
    await store.local.set("token", TOKEN);
    await tracker.send("change");
    appStatus.paused = true;
    await tracker.send("change");
    expect(await store.local.get("paused")).toBe(true);
  });
});

describe("broken tab history", () => {
  it("a tab that turns into about:blank after a real page is recorded as broken", async () => {
    const { tracker, sent, store, setTabs } = setup(["https://a.com/doc"]);
    await store.local.set("token", TOKEN);
    await tracker.send("change");
    setTabs(["about:blank"]);
    await tracker.send("change");
    expect(sent.at(-1)!.tabs).toEqual([expect.objectContaining({ url: "about:blank", broken: true })]);
  });
});
