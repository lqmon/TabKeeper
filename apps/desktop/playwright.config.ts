import { defineConfig } from "@playwright/test";

// Screenshot pass over the web harness (pnpm dev:web: the real UI on the mock backend).
// `pnpm --filter @tabkeeper/desktop screenshots` writes PNGs to docs/screenshots/.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // On GitHub, failures also show as annotations on the run, readable without opening the log.
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
  use: { baseURL: "http://localhost:5173", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  webServer: { command: "pnpm dev:web", url: "http://localhost:5173", reuseExistingServer: true, timeout: 60_000 },
});
