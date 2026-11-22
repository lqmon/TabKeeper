// Loads the built extension into Playwright's Chromium, pairs it with the real loopback server,
// and checks that snapshots arrive and land in SQLite. Pages are served by Playwright routes, so
// nothing touches the network.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const extPath = resolve(here, "../.output/chrome-mv3");
const serverBin = resolve(here, "../../apps/desktop/src-tauri/target/debug/examples/headless_server");

interface Ev { type: string; tabCount?: number; snapshotId?: number; deduped?: boolean }

let server: ChildProcessWithoutNullStreams;
let dataDir: string;
let ctx: BrowserContext;
const events: Ev[] = [];
let info: { port: number; pairingCode: string };

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "tabkeeper-e2e-"));
  server = spawn(serverBin, [], { env: { ...process.env, TABKEEPER_DATA_DIR: dataDir } });
  if (process.env.TABKEEPER_E2E_LOGS) server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  const lines = createInterface({ input: server.stdout });
  info = await new Promise((res) => {
    let first = true;
    lines.on("line", (l) => {
      if (first) {
        first = false;
        res(JSON.parse(l));
      } else events.push(JSON.parse(l));
    });
  });

  ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });
  await ctx.route("https://*.test/**", (route) => {
    const u = new URL(route.request().url());
    return route.fulfill({ contentType: "text/html", body: `<title>Page ${u.hostname}${u.pathname}</title><h1>${u.href}</h1>` });
  });
});

test.afterAll(async () => {
  await ctx?.close();
  server?.kill();
  rmSync(dataDir, { recursive: true, force: true });
});

async function waitForEvent(pred: (e: Ev) => boolean, timeout = 15_000): Promise<Ev> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const e = events.find(pred);
    if (e) return e;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no matching event; got ${JSON.stringify(events)}`);
}

test("pairs through the popup and records tab snapshots", async () => {
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  const extId = new URL(sw.url()).host;

  for (const u of ["https://alpha.test/one", "https://beta.test/two?utm_source=x", "https://gamma.test/three"]) {
    const p = await ctx.newPage();
    await p.goto(u);
  }

  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await expect(popup.locator("#headline")).toHaveText("Needs pairing");
  await popup.fill("#code", info.pairingCode.toLowerCase());
  await popup.click("button[type=submit]");
  // On failure, the popup's own error text says why (e.g. "The TabKeeper app is not running.").
  await expect(popup.locator("#headline"), (await popup.locator("#error").textContent()) ?? "").toHaveText("Connected");

  const first = await waitForEvent((e) => e.type === "snapshotStored" && (e.tabCount ?? 0) >= 3);
  expect(first.tabCount).toBe(3); // popup tab and about:blank are filtered out

  const db = new DatabaseSync(join(dataDir, "tabkeeper.db"), { readOnly: true });
  const urls = db.prepare("SELECT url, normalized_url FROM tab WHERE snapshot_id = ? ORDER BY window_order, tab_index").all(first.snapshotId!) as { url: string; normalized_url: string }[];
  expect(urls.map((r) => r.url)).toEqual(["https://alpha.test/one", "https://beta.test/two?utm_source=x", "https://gamma.test/three"]);
  expect(urls[1]!.normalized_url).toBe("https://beta.test/two");
  const client = db.prepare("SELECT browser FROM client").get() as { browser: string };
  expect(client.browser).toBe("chrome");
  db.close();

  // Closing a tab produces a debounced change snapshot with one fewer tab.
  const before = events.length;
  const pages = ctx.pages().filter((p) => p.url().includes("gamma.test"));
  await pages[0]!.close();
  const after = await waitForEvent((e) => events.indexOf(e) >= before && e.type === "snapshotStored" && e.tabCount === 2);
  expect(after.deduped).toBe(false);

  // Snapshot now from the popup with nothing changed is deduped.
  const n = events.length;
  await popup.click("#snapshot");
  const again = await waitForEvent((e) => events.indexOf(e) >= n && e.type === "snapshotStored");
  expect(again.deduped).toBe(true);
});

test("rejects requests from a web page origin", async () => {
  const page = await ctx.newPage();
  await page.goto("https://evil.test/");
  const result = await page.evaluate(async (port) => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/v1/hello`);
      return `status ${r.status}`;
    } catch (e) {
      return `blocked ${String(e)}`;
    }
  }, info.port);
  // Either the server's 403 or the browser's CORS/private-network block; never a readable 200.
  expect(result).not.toBe("status 200");
});
