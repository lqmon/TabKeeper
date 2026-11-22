// How the extension reaches the desktop app. One implementation today (loopback HTTP); native
// messaging can be added behind the same interface later (decisions.md D1).
import {
  AUTH_HEADER,
  DEFAULT_PORT,
  PORT_RANGE_END,
  type ErrorResponse,
  type HelloResponse,
  type PairRequest,
  type PairResponse,
  type PauseRequest,
  type SnapshotAck,
  type SnapshotPush,
  type StatusResponse,
} from "@tabkeeper/shared";

export type TransportErrorKind = "app_not_running" | "unauthorized" | "bad_pairing_code" | "rejected";

export class TransportError extends Error {
  constructor(
    public kind: TransportErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface Transport {
  pair(req: PairRequest): Promise<PairResponse>;
  status(token: string): Promise<StatusResponse>;
  sendSnapshot(token: string, snapshot: SnapshotPush): Promise<SnapshotAck>;
  setPaused(token: string, paused: boolean): Promise<StatusResponse>;
  /** ws:// URL of the live channel; throws app_not_running when the app cannot be found. */
  wsUrl(): Promise<string>;
}

type FetchFn = typeof fetch;

export interface HttpTransportOptions {
  fetch?: FetchFn;
  /** Last port that worked, tried first. */
  getCachedPort(): Promise<number | undefined>;
  setCachedPort(port: number | undefined): Promise<void>;
  probeTimeoutMs?: number;
}

export class HttpTransport implements Transport {
  private fetch: FetchFn;
  constructor(private opts: HttpTransportOptions) {
    this.fetch = opts.fetch ?? fetch.bind(globalThis);
  }

  private async probe(port: number): Promise<boolean> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.opts.probeTimeoutMs ?? 500);
    try {
      const r = await this.fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: ctl.signal });
      if (!r.ok) return false;
      const body = (await r.json()) as Partial<HelloResponse>;
      return body.app === "tabkeeper" && body.protocol === 1;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Cached port first, then 47653..47663 in order (decisions.md D2). */
  async discover(): Promise<number> {
    const cached = await this.opts.getCachedPort();
    if (cached && (await this.probe(cached))) return cached;
    for (let p = DEFAULT_PORT; p <= PORT_RANGE_END; p++) {
      if (p === cached) continue;
      if (await this.probe(p)) {
        await this.opts.setCachedPort(p);
        return p;
      }
    }
    await this.opts.setCachedPort(undefined);
    throw new TransportError("app_not_running", "TabKeeper app not found on 127.0.0.1");
  }

  private async request<T>(method: "GET" | "POST", path: string, token?: string, body?: unknown): Promise<T> {
    const port = await this.discover();
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers[AUTH_HEADER] = token;
    let r: Response;
    try {
      r = await this.fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      await this.opts.setCachedPort(undefined);
      throw new TransportError("app_not_running", "connection failed");
    }
    if (r.ok) return (await r.json()) as T;
    const err = (await r.json().catch(() => ({ error: "internal" }))) as ErrorResponse;
    if (err.error === "unauthorized") throw new TransportError("unauthorized", err.detail ?? "unauthorized");
    if (err.error === "bad_pairing_code") throw new TransportError("bad_pairing_code", "wrong or expired code");
    throw new TransportError("rejected", `${r.status} ${err.error}${err.detail ? `: ${err.detail}` : ""}`);
  }

  pair(req: PairRequest) {
    return this.request<PairResponse>("POST", "/v1/pair", undefined, req);
  }
  status(token: string) {
    return this.request<StatusResponse>("GET", "/v1/status", token);
  }
  sendSnapshot(token: string, snapshot: SnapshotPush) {
    return this.request<SnapshotAck>("POST", "/v1/snapshot", token, snapshot);
  }
  async wsUrl() {
    return `ws://127.0.0.1:${await this.discover()}/v1/ws`;
  }
  setPaused(token: string, paused: boolean) {
    return this.request<StatusResponse>("POST", "/v1/pause", token, { paused } satisfies PauseRequest);
  }
}
