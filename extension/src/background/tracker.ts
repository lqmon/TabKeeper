// Snapshot sending, pairing and popup handling, independent of the `browser` global so it can be
// tested with fakes. Everything that must survive the service worker being killed is in storage;
// the only in-memory state is the debounce timer, which is short enough that losing it costs at
// most one change snapshot, and the next heartbeat covers that.
import type { SnapshotPush, Trigger } from "@tabkeeper/shared";
import { detectBrowser } from "../lib/browser-detect";
import type { PopupRequest, PopupResponse, PopupState } from "../lib/messages";
import type { Store } from "../lib/store";
import { TransportError, type Transport } from "../lib/transport";
import { getClientId, getSessionId } from "./session";
import { buildTabs, type RawGroup, type RawWindow } from "./snapshot";

export const DEBOUNCE_MS = 1500;

export class Tracker {
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private closingSeen = false;
  // Sends run one at a time so snapshots reach the app in capture order.
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private store: Store,
    private transport: Transport,
    private readTabs: () => Promise<{ windows: RawWindow[]; groups: RawGroup[] }>,
    private extensionVersion: string,
    private now: () => number = Date.now,
  ) {}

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

  private async sendNow(trigger: Trigger, closing: boolean): Promise<void> {
    if (await this.store.local.get("paused")) return;
    const session = await getSessionId(this.store);
    const clientId = await getClientId(this.store);
    const opts = {
      includeInternalPages: (await this.store.local.get("includeInternalPages")) ?? false,
      includePrivateWindows: (await this.store.local.get("includePrivateWindows")) ?? false,
    };
    const raw = await this.readTabs();
    const { windows, tabs } = buildTabs(raw.windows, raw.groups, opts);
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
    const token = await this.store.local.get("token");
    if (!token) {
      await this.store.local.set("lastResult", { at: this.now(), state: "needs_pairing", tabCount: tabs.length });
      return;
    }
    try {
      const ack = await this.transport.sendSnapshot(token, push);
      if (ack.paused !== (await this.store.local.get("paused"))) await this.store.local.set("paused", ack.paused);
      await this.store.local.set("lastResult", { at: this.now(), state: "paired", tabCount: tabs.length });
    } catch (e) {
      await this.recordError(e, tabs.length);
    }
  }

  private async recordError(e: unknown, tabCount: number): Promise<void> {
    const kind = e instanceof TransportError ? e.kind : "rejected";
    if (kind === "unauthorized") await this.store.local.set("token", undefined);
    const state = kind === "app_not_running" ? "app_not_running" : kind === "unauthorized" ? "needs_pairing" : "paired";
    await this.store.local.set("lastResult", { at: this.now(), state, tabCount, error: e instanceof Error ? e.message : String(e) });
  }

  async pair(code: string): Promise<void> {
    const clientId = await getClientId(this.store);
    const { token } = await this.transport.pair({
      code: code.trim().toUpperCase(),
      clientId,
      browser: await detectBrowser(),
      extensionVersion: this.extensionVersion,
    });
    await this.store.local.set("token", token);
    await this.send("manual");
  }

  async popupState(): Promise<PopupState> {
    const token = await this.store.local.get("token");
    const last = (await this.store.local.get("lastResult")) ?? null;
    const state = !token ? "needs_pairing" : last?.state === "app_not_running" ? "app_not_running" : "paired";
    return { state, paused: (await this.store.local.get("paused")) ?? false, lastResult: last };
  }

  async handle(req: PopupRequest): Promise<PopupResponse> {
    try {
      if (req.type === "pair") await this.pair(req.code);
      else if (req.type === "snapshotNow") await this.send("manual");
      else if (req.type === "setPaused") await this.store.local.set("paused", req.paused);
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
