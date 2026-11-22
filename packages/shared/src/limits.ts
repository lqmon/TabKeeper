// Must match maxItems / maxLength in schema/protocol.schema.json and the constants in
// apps/desktop/src-tauri/src/protocol.rs. The schema test checks the TS side.
export const DEFAULT_PORT = 47653;
export const PORT_RANGE_END = 47663; // inclusive
export const MAX_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_TABS_PER_SNAPSHOT = 5000;
export const MAX_WINDOWS_PER_SNAPSHOT = 500;
export const MAX_URL_LENGTH = 32768;
export const MAX_FAVICON_DATA_URL_LENGTH = 65536;
export const PROTOCOL_VERSION = 1 as const;
export const AUTH_HEADER = "x-tabkeeper-token";
