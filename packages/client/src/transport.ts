// How the extension reaches the desktop app. One implementation today (loopback HTTP); native
// messaging can be added behind the same interface later (decisions.md D1).
import {
  AUTH_HEADER,
  DEFAULT_PORT,
  HELLO_PROOF_PREFIX,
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

/** `busy`: the app could not take it now (too many requests, or its own error); worth sending again. */
export type TransportErrorKind = "app_not_running" | "unauthorized" | "bad_pairing_code" | "busy" | "rejected";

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
  /**
   * Key from pairing. When set, a port only counts as the app if it proves it knows this key, so a
   * program squatting on the port range never receives the token or any tabs (SECURITY.md, M1).
   */
  getServerKey?(): Promise<string | undefined>;
  /** Last port that worked, tried first. */
  getCachedPort(): Promise<number | undefined>;
  setCachedPort(port: number | undefined): Promise<void>;
  probeTimeoutMs?: number;
  /**
   * Sent with every request. The editor extension runs in Node, where fetch sends no Origin, and
   * the app only accepts writes that carry an extension Origin.
   */
  headers?: Record<string, string>;
}

function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** HMAC-SHA256(key, "tabkeeper-hello:" + nonce) as hex; the app computes the same in Rust. */
export async function helloProof(keyHex: string, nonce: string): Promise<string> {
  const keyBytes = new Uint8Array((keyHex.match(/../g) ?? []).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(HELLO_PROOF_PREFIX + nonce));
  return Array.from(new Uint8Array(sig), (x) => x.toString(16).padStart(2, "0")).join("");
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
      const key = await this.opts.getServerKey?.();
      const nonce = key ? randomHex(16) : undefined;
      const r = await this.fetch(`http://127.0.0.1:${port}/v1/hello${nonce ? `?nonce=${nonce}` : ""}`, { signal: ctl.signal });
      if (!r.ok) return false;
      const body = (await r.json()) as Partial<HelloResponse>;
      if (body.app !== "tabkeeper" || body.protocol !== 1) return false;
      return key && nonce ? body.proof === (await helloProof(key, nonce)) : true;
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
    const headers: Record<string, string> = { ...this.opts.headers };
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
    throw new TransportError(r.status === 429 || r.status >= 500 ? "busy" : "rejected", `${r.status} ${err.error}${err.detail ? `: ${err.detail}` : ""}`);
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
