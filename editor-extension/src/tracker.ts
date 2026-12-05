// Sends this window's editor tabs to the app: debounced on change, on a heartbeat, and a few times
// after startup so the app can see the restored tabs settle. Independent of `vscode` for tests.
import type { SnapshotPush, Trigger } from "@tabkeeper/shared";
import { TransportError, type Transport } from "@tabkeeper/client";

export const DEBOUNCE_MS = 1500;
export const STARTUP_FOLLOW_UPS_MS = [3000, 10_000];

export interface EditorTrackerDeps {
  transport: Transport;
  token(): Promise<string | undefined>;
  /** Builds the snapshot of this window as it is now. */
  capture(trigger: Trigger, buffered: boolean): SnapshotPush;
  onStatus?(s: TrackerStatus): void;
  onDelivered?(): void;
  schedule?(fn: () => void, ms: number): unknown;
  cancel?(handle: unknown): void;
}

export type TrackerStatus = "not-paired" | "app-not-running" | "paused" | "ok" | "error";

export class EditorTracker {
  private timer: unknown;
  /** Set while the app can't be reached; the next successful send carries `buffered: true`. */
  private missed = false;
  private chain: Promise<unknown> = Promise.resolve();
  status: TrackerStatus = "ok";

  constructor(private deps: EditorTrackerDeps) {}

  private schedule(fn: () => void, ms: number): unknown {
    return (this.deps.schedule ?? setTimeout)(fn, ms);
  }

  onChange(): void {
    if (this.timer !== undefined) (this.deps.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = this.schedule(() => {
      this.timer = undefined;
      void this.send("change");
    }, DEBOUNCE_MS);
  }

  startup(): void {
    void this.send("startup");
    for (const ms of STARTUP_FOLLOW_UPS_MS) this.schedule(() => void this.send("heartbeat"), ms);
  }

  /** Sends now; calls run one at a time so the app receives them in capture order. */
  send(trigger: Trigger): Promise<void> {
    const run = this.chain.then(() => this.sendNow(trigger));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private setStatus(s: TrackerStatus) {
    this.status = s;
    this.deps.onStatus?.(s);
  }

  private async sendNow(trigger: Trigger): Promise<void> {
    const token = await this.deps.token();
    if (!token) return this.setStatus("not-paired");
    const snapshot = this.deps.capture(trigger, this.missed);
    try {
      const ack = await this.deps.transport.sendSnapshot(token, snapshot);
      this.missed = false;
      this.setStatus(ack.paused ? "paused" : "ok");
      this.deps.onDelivered?.();
    } catch (e) {
      if (e instanceof TransportError && e.kind === "app_not_running") {
        // Only the latest state matters for an editor; it is captured again when the app returns.
        this.missed = true;
        this.setStatus("app-not-running");
      } else if (e instanceof TransportError && e.kind === "unauthorized") {
        this.setStatus("not-paired");
      } else {
        this.setStatus("error");
      }
    }
  }
}
