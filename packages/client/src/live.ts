// The live channel to the app (/v1/ws). The app sends reopen commands over it; it also keeps a
// Chromium MV3 service worker alive while open (the app pings every 20 s). If it drops, the next
// heartbeat or snapshot reconnects. While it is down, the app falls back to opening URLs itself.
import type { OpenResult, ReopenTab, WsClientMessage, WsServerMessage } from "@tabkeeper/shared";

export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface LiveDeps {
  wsUrl(): Promise<string>;
  token(): Promise<string | undefined>;
  /** Editor windows write as `<install>-w<id>` and say so when they authenticate. */
  clientId?(): string | undefined;
  open(url: string): SocketLike;
  reopen(tabs: ReopenTab[], newWindow: boolean, view?: string | null): Promise<OpenResult[]>;
  /** The app asked for a snapshot now. */
  snapshotNow?(): void;
}

const OPEN = 1;
const CONNECTING = 0;

export class LiveChannel {
  private socket: SocketLike | null = null;
  ready = false;

  constructor(private deps: LiveDeps) {}

  /** Connects if not connected. Safe to call often. */
  async ensure(): Promise<void> {
    if (this.socket && (this.socket.readyState === OPEN || this.socket.readyState === CONNECTING)) return;
    const token = await this.deps.token();
    if (!token) return;
    let url: string;
    try {
      url = await this.deps.wsUrl();
    } catch {
      return; // app not running
    }
    const s = this.deps.open(url);
    this.socket = s;
    const send = (m: WsClientMessage) => s.readyState === OPEN && s.send(JSON.stringify(m));
    const clientId = this.deps.clientId?.();
    s.onopen = () => send(clientId ? { type: "auth", token, clientId } : { type: "auth", token });
    s.onclose = s.onerror = () => {
      if (this.socket === s) {
        this.socket = null;
        this.ready = false;
      }
    };
    s.onmessage = (e) => {
      let m: WsServerMessage;
      try {
        m = JSON.parse(String(e.data)) as WsServerMessage;
      } catch {
        return;
      }
      if (m.type === "ready") this.ready = true;
      else if (m.type === "ping") send({ type: "pong" });
      else if (m.type === "snapshotNow") this.deps.snapshotNow?.();
      else if (m.type === "reopen") {
        void this.deps
          .reopen(m.tabs, m.newWindow, m.view)
          .then((results) => send({ type: "result", commandId: m.commandId, results }));
      }
    };
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
    this.ready = false;
  }
}
