import { mockBackend } from "./mock";
import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

export const backend: Backend = __WEB_MODE__ ? mockBackend : tauriBackend;
export * from "./types";
