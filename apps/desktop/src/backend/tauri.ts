import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Backend, ServerEvent } from "./types";

export const tauriBackend: Backend = {
  getStatus: () => invoke("get_status"),
  latestSnapshot: () => invoke("latest_snapshot"),
  rotatePairingCode: () => invoke("rotate_pairing_code"),
  setPaused: (paused) => invoke("set_paused", { paused }),
  getFavicon: (id) => invoke("get_favicon", { id }),
  onServerEvent: (cb) => listen<ServerEvent>("server-event", (e) => cb(e.payload)),
  listRecoveries: () => invoke("list_recoveries"),
  getRecovery: (id) => invoke("get_recovery", { id }),
  dismissRecovery: (id) => invoke("dismiss_recovery", { id }),
  dismissMissing: (recoveryId, tabId) => invoke("dismiss_missing", { recoveryId, tabId }),
  restore: (request) => invoke("restore", { request }),
  simulateBadRestore: () => invoke("simulate_bad_restore"),
};
