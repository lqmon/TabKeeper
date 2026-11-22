import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

// The mock (and its seeded history) is only loaded in web mode, so release builds never ship it.
export const backend: Backend = __WEB_MODE__ ? (await import("./mock")).mockBackend : tauriBackend;
export * from "./types";
