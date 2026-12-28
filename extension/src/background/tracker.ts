// Snapshot sending, pairing and popup handling, independent of the `browser` global so it can be
// tested with fakes. Everything that must survive the service worker being killed is in storage;
// the only in-memory state is the debounce timer, which is short enough that losing it costs at
// most one change snapshot, and the next heartbeat covers that.
import type { ClosedTab, Favicon, SnapshotPush, StatusResponse, Trigger } from "@tabkeeper/shared";
import { addToBuffer, DEFAULT_BUFFER_SIZE } from "../lib/buffer";
import { detectBrowser } from "../lib/browser-detect";
import type { PopupRequest, PopupResponse, PopupState } from "../lib/messages";
import type { Store } from "../lib/store";
import { TransportError, type Transport } from "@tabkeeper/client";
import { getClientId, getSessionId } from "./session";
import { buildTabs, type RawGroup, type RawWindow } from "./snapshot";

export const DEBOUNCE_MS = 1500;
/** Favicons looked up per snapshot; the rest follow in later snapshots. */
export const FAVICONS_PER_SNAPSHOT = 40;
/** Re-send a domain's favicon after this long, in case the site changed it. */
export const FAVICON_REFRESH_MS = 7 * 24 * 3600 * 1000;

export interface TrackerDeps {
  store: Store;
  transport: Transport;
  readTabs(): Promise<{ windows: RawWindow[]; groups: RawGroup[] }>;
  /** Small PNG/ICO data URL for a tab's site, or null when unavailable. */
  readFavicon?(pageUrl: string, favIconUrl: string | undefined): Promise<string | null>;
  readRecentlyClosed?(): Promise<ClosedTab[]>;
  /** Called when the app changes the heartbeat interval so the alarm can be re-created. */
  onHeartbeatChange?(seconds: number): void;
  /** Called after the app accepted a snapshot (used to (re)open the live channel). */
  onDelivered?(): void;
  /** Timer for the startup follow-ups; tests pass fake timers through setTimeout. */
  schedule?(fn: () => void, ms: number): void;
  extensionVersion: string;
  now?: () => number;
  bufferSize?: number;
}

/**
 * After a browser restart the session is still being restored for a few seconds. These extra
 * snapshots let the app see the tab count settle (two identical snapshots in a row) instead of
 * waiting for its 20 s timeout (decisions.md D13).
 */
export const STARTUP_FOLLOW_UPS_MS = [2000, 5000, 10_000, 20_000];

function domainOf(url: string): string | null {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h || null;
  } catch {
    return null;
  }
}

/** Cheap, stable signature (FNV-1a) for "did this change since the app last accepted it". */
export function sig(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ":" + s.length;
}

/** TabKeeper 0.4.1 and older refuse window positions, so they get the snapshot without them. */
async function sendSnapshot(transport: Transport, token: string, push: SnapshotPush) {
  try {
    return await transport.sendSnapshot(token, push);
  } catch (e) {
    if (!(e instanceof TransportError && e.kind === "rejected") || !push.windows.some((w) => w.bounds)) throw e;
    return transport.sendSnapshot(token, { ...push, windows: push.windows.map(({ bounds: _bounds, ...w }) => w) });
  }
}

export class Tracker {
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private closingSeen = false;
  // Sends run one at a time so snapshots reach the app in capture order.
  private chain: Promise<unknown> = Promise.resolve();
  private now: () => number;

  constructor(private deps: TrackerDeps) {
    this.now = deps.now ?? Date.now;
  }

  private get store() {
    return this.deps.store;
  }

  /** Called for every tab/window event. `closing` marks removals caused by a window closing. */
  onChange(closing = false): void {
    if (closing) this.closingSeen = true;
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      const c = this.closingSeen;
      this.closingSeen = false;
      void this.send("change", c);
    }, DEBOUNCE_MS);
  }

  send(trigger: Trigger, closing = false): Promise<void> {
    const run = this.chain.then(() => this.sendNow(trigger, closing));
    this.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Pushes a popup pause change that has not reached the app, then adopts the app's settings.
   * The app owns pause and the filter settings; the extension keeps a copy for when it is offline.
   */
  async syncConfig(): Promise<void> {
    const token = await this.store.local.get("token");
    if (!token) return;
    let status: StatusResponse;
    const pending = await this.store.local.get("pausePending");
    if (pending !== undefined) {
      status = await this.deps.transport.setPaused(token, pending);
      await this.store.local.set("pausePending", undefined);
    } else {
      status = await this.deps.transport.status(token);
    }
    await this.adopt(status);
  }

  private async adopt(s: StatusResponse): Promise<void> {
    await this.store.local.set("paused", s.paused);
    await this.store.local.set("includeInternalPages", s.includeInternalPages);
    await this.store.local.set("includePrivateWindows", s.includePrivateWindows);
    const before = await this.store.local.get("heartbeatSeconds");
    if (before !== s.heartbeatSeconds) {
      await this.store.local.set("heartbeatSeconds", s.heartbeatSeconds);
      this.deps.onHeartbeatChange?.(s.heartbeatSeconds);
    }
  }

  private async sendNow(trigger: Trigger, closing: boolean): Promise<void> {
    // Heartbeats and startups refresh settings (and are how a paused extension learns it was resumed).
    if (trigger !== "change") {
      await this.syncConfig().catch(() => undefined);
    }
    if (await this.store.local.get("paused")) return;

    const session = await getSessionId(this.store);
    if (session.isNew) {
      const schedule = this.deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
      for (const ms of STARTUP_FOLLOW_UPS_MS) schedule(() => void this.send("change"), ms);
    }
    const clientId = await getClientId(this.store);
    const opts = {
      includeInternalPages: (await this.store.local.get("includeInternalPages")) ?? false,
      includePrivateWindows: (await this.store.local.get("includePrivateWindows")) ?? false,
    };
    const raw = await this.deps.readTabs();
    const previous = (await this.store.session.get("lastRealUrls")) ?? {};
    const { windows, tabs, realUrls } = buildTabs(raw.windows, raw.groups, opts, previous);
    await this.store.session.set("lastRealUrls", realUrls);

    const push: SnapshotPush = {
      protocol: 1,
      clientId,
      browser: await detectBrowser(),
      browserSessionId: session.id,
      trigger: session.isNew && trigger !== "manual" ? "startup" : trigger,
      capturedAt: this.now(),
      buffered: false,
      closing,
      windows,
      tabs,
    };
    const closed = await this.readRecentlyClosed();
    if (closed) push.recentlyClosed = closed.list;
    const favicons = await this.collectFavicons(raw.windows, tabs.map((t) => t.url));
    if (favicons.length) push.favicons = favicons;

    await this.deliver(push, tabs.length, closed?.sig);
  }

  private async readRecentlyClosed(): Promise<{ list: ClosedTab[]; sig: string } | null> {
    if (!this.deps.readRecentlyClosed) return null;
    const list = await this.deps.readRecentlyClosed().catch(() => null);
    if (!list) return null;
    const s = sig(JSON.stringify(list));
    return s === (await this.store.local.get("recentlyClosedSig")) ? null : { list, sig: s };
  }

  /** Favicons for domains the app does not have yet (or has a stale copy of). */
  private async collectFavicons(windows: RawWindow[], urls: string[]): Promise<Favicon[]> {
    if (!this.deps.readFavicon) return [];
    const cache = (await this.store.local.get("faviconCache")) ?? {};
    const favIconUrlByUrl = new Map<string, string | undefined>();
    for (const w of windows) for (const t of w.tabs ?? []) if (t.url) favIconUrlByUrl.set(t.url, t.favIconUrl);
    const out: Favicon[] = [];
    const seen = new Set<string>();
    for (const url of urls) {
      if (out.length >= FAVICONS_PER_SNAPSHOT) break;
      const domain = domainOf(url);
      if (!domain || seen.has(domain)) continue;
      seen.add(domain);
      const c = cache[domain];
      if (c && this.now() - c.at < FAVICON_REFRESH_MS) continue;
      const dataUrl = await this.deps.readFavicon(url, favIconUrlByUrl.get(url)).catch(() => null);
      if (dataUrl && c?.sig === sig(dataUrl)) {
        cache[domain] = { sig: c.sig, at: this.now() }; // unchanged: just refresh the timestamp
        continue;
      }
      if (dataUrl) out.push({ domain, dataUrl });
    }
    await this.store.local.set("faviconCache", cache);
    return out;
  }

  private async markAccepted(push: SnapshotPush, closedSig: string | undefined): Promise<void> {
    if (push.favicons?.length) {
      const cache = (await this.store.local.get("faviconCache")) ?? {};
      for (const f of push.favicons) cache[f.domain] = { sig: sig(f.dataUrl), at: this.now() };
      await this.store.local.set("faviconCache", cache);
    }
    if (closedSig) await this.store.local.set("recentlyClosedSig", closedSig);
  }

  /**
   * Sends anything buffered first (oldest first), then this snapshot. If the app cannot take it,
   * the snapshot goes to the buffer with its original capture time.
   */
  private async deliver(push: SnapshotPush, tabCount: number, closedSig: string | undefined): Promise<void> {
    const token = await this.store.local.get("token");
    try {
      if (!token) throw new TransportError("unauthorized", "not paired");
      await this.flushBuffer(token);
      const ack = await sendSnapshot(this.deps.transport, token, push);
      await this.markAccepted(push, closedSig);
      if (ack.paused) await this.store.local.set("paused", true);
      await this.store.local.set("lastResult", { at: this.now(), state: "paired", tabCount });
      this.deps.onDelivered?.();
    } catch (e) {
      const kind = e instanceof TransportError ? e.kind : "rejected";
      if (kind !== "rejected") {
        const buffer = (await this.store.local.get("buffer")) ?? [];
        await this.store.local.set("buffer", addToBuffer(buffer, push, this.deps.bufferSize ?? DEFAULT_BUFFER_SIZE));
      }
      await this.recordError(e, tabCount);
    }
  }

  /** Throws (leaving the rest buffered) if the app becomes unreachable or busy mid-flush. */
  async flushBuffer(token: string): Promise<number> {
    let sent = 0;
    for (;;) {
      const buffer = (await this.store.local.get("buffer")) ?? [];
      const next = buffer[0];
      if (!next) return sent;
      try {
        await sendSnapshot(this.deps.transport, token, next);
        sent++;
      } catch (e) {
        // The app refused this one for good (validation): drop it rather than block the queue.
        if (!(e instanceof TransportError && e.kind === "rejected")) throw e;
      }
      await this.store.local.set("buffer", buffer.slice(1));
    }
  }

  private async recordError(e: unknown, tabCount: number): Promise<void> {
    const kind = e instanceof TransportError ? e.kind : "rejected";
    if (kind === "unauthorized") {
      await this.store.local.set("token", undefined);
      await this.store.local.set("serverKey", undefined);
      await this.store.local.set("cachedPort", undefined);
    }
    const state = kind === "app_not_running" ? "app_not_running" : kind === "unauthorized" ? "needs_pairing" : "paired";
    await this.store.local.set("lastResult", { at: this.now(), state, tabCount, error: e instanceof Error ? e.message : String(e) });
  }

  async pair(code: string): Promise<void> {
    const clientId = await getClientId(this.store);
    // Pairing with a new code: the old app identity no longer applies. The token goes with it, so it
    // is never sent to an app that hasn't proved its key. Both come back if pairing fails.
    const old = { token: await this.store.local.get("token"), serverKey: await this.store.local.get("serverKey") };
    await this.store.local.set("token", undefined);
    await this.store.local.set("serverKey", undefined);
    const { token, serverKey } = await this.deps.transport
      .pair({
        code: code.trim().toUpperCase(),
        clientId,
        browser: await detectBrowser(),
        extensionVersion: this.deps.extensionVersion,
      })
      .catch(async (e: unknown) => {
        await this.store.local.set("serverKey", old.serverKey);
        await this.store.local.set("token", old.token);
        throw e;
      });
    await this.store.local.set("token", token);
    await this.store.local.set("serverKey", serverKey);
    // A new pairing may be a fresh app database: send favicons and the closed list again.
    await this.store.local.set("faviconCache", {});
    await this.store.local.set("recentlyClosedSig", undefined);
    await this.send("manual");
  }

  /** Pause from the popup. Applied locally at once; reaches the app now or on next contact. */
  async setPaused(paused: boolean): Promise<void> {
    await this.store.local.set("paused", paused);
    await this.store.local.set("pausePending", paused);
    await this.syncConfig().catch(() => undefined);
  }

  async popupState(): Promise<PopupState> {
    const token = await this.store.local.get("token");
    const last = (await this.store.local.get("lastResult")) ?? null;
    const state = !token ? "needs_pairing" : last?.state === "app_not_running" ? "app_not_running" : "paired";
    return {
      state,
      paused: (await this.store.local.get("paused")) ?? false,
      lastResult: last,
      buffered: ((await this.store.local.get("buffer")) ?? []).length,
    };
  }

  async handle(req: PopupRequest): Promise<PopupResponse> {
    try {
      if (req.type === "pair") await this.pair(req.code);
      else if (req.type === "snapshotNow") await this.send("manual");
      else if (req.type === "setPaused") await this.setPaused(req.paused);
      return { ok: true, state: await this.popupState() };
    } catch (e) {
      const msg =
        e instanceof TransportError && e.kind === "bad_pairing_code"
          ? "That code is wrong or expired. Check the code shown in the TabKeeper app."
          : e instanceof TransportError && e.kind === "app_not_running"
            ? "The TabKeeper app is not running."
            : e instanceof Error
              ? e.message
              : String(e);
      return { ok: false, error: msg, state: await this.popupState() };
    }
  }
}
