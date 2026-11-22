import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SnapshotPush } from "@tabkeeper/shared";
import { getClientId, getSessionId } from "../src/background/session";
import { DEBOUNCE_MS, Tracker } from "../src/background/tracker";
import type { RawWindow } from "../src/background/snapshot";
import { makeStore, memoryArea } from "../src/lib/store";
import { TransportError, type Transport } from "../src/lib/transport";

function setup(windows: RawWindow[] = [{ id: 1, focused: true, incognito: false, tabs: [{ windowId: 1, index: 0, url: "https://a.com", title: "A", active: true, pinned: false, incognito: false, status: "complete" }] }]) {
  const local = memoryArea();
  const session = memoryArea();
  const store = makeStore(local, session);
  const sent: SnapshotPush[] = [];
  const transport: Transport & { fail?: TransportError } = {
    pair: vi.fn(async () => ({ token: "t".repeat(64) })),
    status: vi.fn(async () => ({ paused: false, clientId: "x" })),
    sendSnapshot: vi.fn(async (_t: string, s: SnapshotPush) => {
      if (transport.fail) throw transport.fail;
      sent.push(s);
      return { snapshotId: sent.length, deduped: false, paused: false };
    }),
  };
  const tracker = new Tracker(store, transport, async () => ({ windows, groups: [] }), "0.1.0", () => 1000);
  return { store, local, session, sent, transport, tracker };
}

describe("session and client ids", () => {
  it("session id is stable within a session and new after storage.session is cleared", async () => {
    const { store, session } = setup();
    const a = await getSessionId(store);
    const b = await getSessionId(store);
    expect(a.isNew).toBe(true);
    expect(b).toEqual({ id: a.id, isNew: false });
    for (const k of Object.keys(session.data)) delete session.data[k]; // browser restart
    const c = await getSessionId(store);
    expect(c.isNew).toBe(true);
    expect(c.id).not.toBe(a.id);
    expect(c.id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("client id survives restarts", async () => {
    const { store, session } = setup();
    const a = await getClientId(store);
    for (const k of Object.keys(session.data)) delete session.data[k];
    expect(await getClientId(store)).toBe(a);
  });
});

describe("Tracker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("records needs_pairing and sends nothing without a token", async () => {
    const { tracker, sent, store } = setup();
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(0);
    expect((await tracker.popupState()).state).toBe("needs_pairing");
    expect((await store.local.get("lastResult"))?.tabCount).toBe(1);
  });

  it("pairs, stores the token and sends a snapshot", async () => {
    const { tracker, sent, store, transport } = setup();
    const r = await tracker.handle({ type: "pair", code: " k7mxq4 " });
    expect(r.ok).toBe(true);
    expect(transport.pair).toHaveBeenCalledWith(expect.objectContaining({ code: "K7MXQ4", extensionVersion: "0.1.0" }));
    expect(await store.local.get("token")).toHaveLength(64);
    expect(sent).toHaveLength(1);
    expect(r.state.state).toBe("paired");
  });

  it("first snapshot of a session is marked startup", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", "t".repeat(64));
    await tracker.send("heartbeat");
    await tracker.send("heartbeat");
    expect(sent.map((s) => s.trigger)).toEqual(["startup", "heartbeat"]);
    expect(sent[0]!.browserSessionId).toBe(sent[1]!.browserSessionId);
  });

  it("debounces bursts into one change snapshot", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", "t".repeat(64));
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
    await store.local.set("token", "t".repeat(64));
    tracker.onChange(true);
    tracker.onChange(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    tracker.onChange(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(sent.map((s) => s.closing)).toEqual([true, false]);
  });

  it("drops the token on unauthorized and asks for pairing again", async () => {
    const { tracker, store, transport } = setup();
    await store.local.set("token", "t".repeat(64));
    transport.fail = new TransportError("unauthorized", "nope");
    await tracker.send("heartbeat");
    expect(await store.local.get("token")).toBeUndefined();
    expect((await tracker.popupState()).state).toBe("needs_pairing");
  });

  it("reports app_not_running when the app cannot be reached", async () => {
    const { tracker, store, transport } = setup();
    await store.local.set("token", "t".repeat(64));
    transport.fail = new TransportError("app_not_running", "connection failed");
    await tracker.send("heartbeat");
    expect((await tracker.popupState()).state).toBe("app_not_running");
  });

  it("sends nothing while paused", async () => {
    const { tracker, sent, store } = setup();
    await store.local.set("token", "t".repeat(64));
    await tracker.handle({ type: "setPaused", paused: true });
    await tracker.send("heartbeat");
    expect(sent).toHaveLength(0);
    expect((await tracker.popupState()).paused).toBe(true);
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
