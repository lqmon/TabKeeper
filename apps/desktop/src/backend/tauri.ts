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
};
