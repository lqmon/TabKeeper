import { defineConfig } from "@playwright/test";

// End-to-end: the built Chrome extension talking to the real Rust server (headless_server example).
// Run `pnpm build` and `cargo build --example headless_server` first; `pnpm test:e2e` does both.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  // One retry in CI only. Playwright still reports a test that needed it as "flaky", so it stays
  // visible. A single unexplained failure was seen once on a first run after a fresh build.
  retries: process.env.CI ? 1 : 0,
  // On GitHub, failures also show as annotations on the run, readable without opening the log.
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
});
