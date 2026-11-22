import { defineConfig } from "@playwright/test";

// End-to-end: the built Chrome extension talking to the real Rust server (headless_server example).
// Run `pnpm build` and `cargo build --example headless_server` first; `pnpm test:e2e` does both.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
});
