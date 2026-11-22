import { describe, expect, it, vi } from "vitest";
import { HttpTransport, TransportError } from "../src/lib/transport";

function fakeFetch(appPort: number | null, handlers: Record<string, (init?: RequestInit) => Response> = {}) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (Number(url.port) !== appPort) throw new TypeError("Failed to fetch");
    if (url.pathname === "/v1/hello") return Response.json({ app: "tabkeeper", protocol: 1, version: "0.1.0" });
    const h = handlers[url.pathname];
    return h ? h(init) : new Response("{}", { status: 404 });
  });
}

function transport(fetch: ReturnType<typeof fakeFetch>, cached?: number) {
  let port = cached;
  return {
    t: new HttpTransport({ fetch: fetch as unknown as typeof globalThis.fetch, getCachedPort: async () => port, setCachedPort: async (p) => void (port = p) }),
    port: () => port,
  };
}

describe("HttpTransport", () => {
  it("probes the range and caches the port", async () => {
    const f = fakeFetch(47656);
    const { t, port } = transport(f);
    expect(await t.discover()).toBe(47656);
    expect(port()).toBe(47656);
    f.mockClear();
    expect(await t.discover()).toBe(47656);
    expect(f).toHaveBeenCalledTimes(1); // cached port answered first time
  });

  it("reports app_not_running when nothing answers", async () => {
    const { t, port } = transport(fakeFetch(null), 47653);
    await expect(t.discover()).rejects.toMatchObject({ kind: "app_not_running" });
    expect(port()).toBeUndefined();
  });

  it("sends the token header and JSON body", async () => {
    const f = fakeFetch(47653, {
      "/v1/snapshot": (init) => {
        expect((init!.headers as Record<string, string>)["x-tabkeeper-token"]).toBe("tok");
        expect(JSON.parse(String(init!.body)).tabs).toEqual([]);
        return Response.json({ snapshotId: 1, deduped: false, paused: false });
      },
    });
    const { t } = transport(f);
    const ack = await t.sendSnapshot("tok", { tabs: [] } as never);
    expect(ack.snapshotId).toBe(1);
  });

  it("maps error responses to error kinds", async () => {
    const f = fakeFetch(47653, {
      "/v1/status": () => Response.json({ error: "unauthorized" }, { status: 401 }),
      "/v1/pair": () => Response.json({ error: "bad_pairing_code" }, { status: 403 }),
      "/v1/snapshot": () => Response.json({ error: "too_large" }, { status: 413 }),
    });
    const { t } = transport(f);
    await expect(t.status("x")).rejects.toMatchObject({ kind: "unauthorized" });
    await expect(t.pair({} as never)).rejects.toMatchObject({ kind: "bad_pairing_code" });
    const e = await t.sendSnapshot("x", {} as never).catch((e) => e);
    expect(e).toBeInstanceOf(TransportError);
    expect(e.kind).toBe("rejected");
  });
});
