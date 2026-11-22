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
  timeline: () => invoke("timeline"),
  getSnapshot: (id) => invoke("get_snapshot", { id }),
  search: (query, limit) => invoke("search", { query, limit }),
  setSnapshotPinned: (id, pinned) => invoke("set_snapshot_pinned", { id, pinned }),
  setSnapshotNote: (id, note) => invoke("set_snapshot_note", { id, note }),
  deleteSnapshot: (id) => invoke("delete_snapshot", { id }),
  compareSnapshots: (oldId, newId) => invoke("compare_snapshots", { oldId, newId }),
  getFavicons: (ids) => invoke("get_favicons", { ids }),
  setFaviconColor: (id, color) => invoke("set_favicon_color", { id, color }),
  getSettings: () => invoke("get_settings"),
  updateSettings: (settings) => invoke("update_settings", { settings }),
  prunePreview: (retentionDays, maxSnapshots) => invoke("prune_preview", { retentionDays, maxSnapshots }),
  recentlyClosed: () => invoke("recently_closed"),
};
