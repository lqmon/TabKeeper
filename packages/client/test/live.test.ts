import { describe, expect, it, vi } from "vitest";
import { LiveChannel, type SocketLike } from "../src/live";

function fakeSocket() {
  const sent: unknown[] = [];
  const s: SocketLike & { sent: unknown[]; serverSends(m: object): void } = {
    readyState: 0,
    sent,
    send: (d: string) => void sent.push(JSON.parse(d)),
    close: vi.fn(() => {
      s.readyState = 3;
      s.onclose?.();
    }),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    serverSends: (m) => s.onmessage?.({ data: JSON.stringify(m) }),
  };
  return s;
}

function setup(token: string | null = "a".repeat(64)) {
  const sockets: ReturnType<typeof fakeSocket>[] = [];
  const reopen = vi.fn(async (tabs: { url: string }[]) => tabs.map((t) => ({ url: t.url, ok: true })));
  const live = new LiveChannel({
    wsUrl: async () => "ws://127.0.0.1:47653/v1/ws",
    token: async () => token ?? undefined,
    open: () => {
      const s = fakeSocket();
      sockets.push(s);
      return s;
    },
    reopen,
  });
  return { live, sockets, reopen };
}

describe("LiveChannel", () => {
  it("authenticates first, answers pings, executes reopen and reports results", async () => {
    const { live, sockets, reopen } = setup();
    await live.ensure();
    const s = sockets[0]!;
    s.readyState = 1;
    s.onopen!();
    expect(s.sent[0]).toEqual({ type: "auth", token: "a".repeat(64) });
    s.serverSends({ type: "ready" });
    expect(live.ready).toBe(true);
    s.serverSends({ type: "ping" });
    expect(s.sent[1]).toEqual({ type: "pong" });
    s.serverSends({ type: "reopen", commandId: 9, newWindow: false, view: "v", tabs: [{ url: "https://a.com", pinned: false, windowKey: 0 }] });
    await vi.waitFor(() => expect(s.sent).toHaveLength(3));
    expect(reopen).toHaveBeenCalledWith([{ url: "https://a.com", pinned: false, windowKey: 0 }], false, "v");
    expect(s.sent[2]).toEqual({ type: "result", commandId: 9, results: [{ url: "https://a.com", ok: true }] });
  });

  it("asks the tracker for a snapshot when the app says snapshotNow", async () => {
    const snapshotNow = vi.fn();
    const sockets: ReturnType<typeof fakeSocket>[] = [];
    const live = new LiveChannel({
      wsUrl: async () => "ws://x",
      token: async () => "a".repeat(64),
      open: () => { const s = fakeSocket(); sockets.push(s); return s; },
      reopen: async () => [],
      snapshotNow,
    });
    await live.ensure();
    sockets[0]!.readyState = 1;
    sockets[0]!.serverSends({ type: "snapshotNow" });
    expect(snapshotNow).toHaveBeenCalledTimes(1);
  });

  it("does not open a second socket while one is open, reconnects after close", async () => {
    const { live, sockets } = setup();
    await live.ensure();
    sockets[0]!.readyState = 1;
    await live.ensure();
    expect(sockets).toHaveLength(1);
    sockets[0]!.close();
    expect(live.ready).toBe(false);
    await live.ensure();
    expect(sockets).toHaveLength(2);
  });

  it("stays closed without a token and ignores garbage", async () => {
    const { live, sockets } = setup(null);
    await live.ensure();
    expect(sockets).toHaveLength(0);
    const other = setup();
    await other.live.ensure();
    other.sockets[0]!.readyState = 1;
    other.sockets[0]!.onmessage!({ data: "not json" });
    expect(other.sockets[0]!.sent).toEqual([]);
  });
});
