// Popup <-> service worker messages.
import type { ConnectionState, LastResult } from "./store";

export type PopupRequest =
  | { type: "getState" }
  | { type: "pair"; code: string }
  | { type: "snapshotNow" }
  | { type: "setPaused"; paused: boolean };

export interface PopupState {
  state: ConnectionState;
  paused: boolean;
  lastResult: LastResult | null;
  /** Snapshots waiting in the offline buffer. */
  buffered: number;
}

export type PopupResponse = { ok: true; state: PopupState } | { ok: false; error: string; state: PopupState };
