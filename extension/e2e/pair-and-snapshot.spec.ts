// Loads the built extension into Playwright's Chromium, pairs it with the real loopback server,
// and checks that snapshots arrive and land in SQLite. Pages are served by Playwright routes, so
// nothing touches the network.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import http from "node:http";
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

interface Ev { type: string; tabCount?: number; snapshotId?: number; deduped?: boolean; paused?: boolean }

let server: ChildProcessWithoutNullStreams;
let dataDir: string;
let ctx: BrowserContext;
const events: Ev[] = [];
let info: { port: number; pairingCode: string };
let extId: string;
let serverLog = "";

async function startServer(): Promise<void> {
  server = spawn(serverBin, [], { env: { ...process.env, TABKEEPER_DATA_DIR: dataDir } });
  server.stderr.on("data", (d) => {
    serverLog += String(d);
    if (process.env.TABKEEPER_E2E_LOGS) process.stderr.write(`[server] ${d}`);
  });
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
}

async function stopServer(): Promise<void> {
  const exited = new Promise((r) => server.once("exit", r));
  server.kill();
  await exited;
}

// A 16x16 solid PNG, served as each test site's favicon.
const FAVICON_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mP8z8BQz0AEYBxVSF+FAAAiEwH/1rXltgAAAABJRU5ErkJggg==",
  "base64",
);

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "tabkeeper-e2e-"));
  await startServer();

  ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });
  await ctx.route("https://*.test/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/favicon.png") return route.fulfill({ contentType: "image/png", body: FAVICON_PNG });
    return route.fulfill({
      contentType: "text/html",
      body: `<link rel="icon" href="/favicon.png"><title>Page ${u.hostname}${u.pathname}</title><h1>${u.href}</h1>`,
    });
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
  // Remember the id: the service worker is stopped when idle and then not listed.
  extId = new URL(sw.url()).host;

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

function db() {
  return new DatabaseSync(join(dataDir, "tabkeeper.db"), { readOnly: true });
}

async function openPopup() {
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  return popup;
}

test("buffers while the app is down and delivers when it is back", async () => {
  await stopServer();
  const page = await ctx.newPage();
  await page.goto("https://delta.test/while-offline");
  const popup = await openPopup();
  // The debounced change snapshot fails and lands in the buffer.
  await expect(async () => {
    await popup.reload();
    await expect(popup.locator("#headline")).toHaveText("App not running", { timeout: 1000 });
    await expect(popup.locator("#detail")).toContainText("saved here", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });

  // "Saved here" may be about an earlier snapshot; wait until this page's own is in the buffer.
  await expect
    .poll(() => popup.evaluate(async () => JSON.stringify(await (globalThis as unknown as { chrome: { storage: { local: { get(k: string): Promise<unknown> } } } }).chrome.storage.local.get("buffer"))), { timeout: 15_000 })
    .toContain("https://delta.test/while-offline");

  await startServer(); // same data dir, so the token is still valid
  const before = events.length;
  await popup.click("#snapshot");
  await waitForEvent((e) => events.indexOf(e) >= before && e.type === "snapshotStored");
  await expect(popup.locator("#headline")).toHaveText("Connected");

  const d = db();
  const buffered = d
    .prepare("SELECT s.source FROM snapshot s JOIN tab t ON t.snapshot_id = s.id WHERE t.url = 'https://delta.test/while-offline' ORDER BY s.id")
    .all() as { source: string }[];
  expect(buffered[0]!.source).toBe("buffered");
  d.close();
});

test("a program squatting on the port never gets the token or tabs (SECURITY.md M1)", async () => {
  await stopServer();
  const seen: { method: string; url: string; token: boolean }[] = [];
  const impostor = http.createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", token: "x-tabkeeper-token" in req.headers });
    res.setHeader("content-type", "application/json");
    // Looks like TabKeeper, but cannot produce the HMAC proof.
    res.end(JSON.stringify({ app: "tabkeeper", protocol: 1, version: "0.1.0", snapshotId: 1, deduped: false, paused: false }));
  });
  await new Promise<void>((r) => impostor.listen(info.port, "127.0.0.1", r));
  try {
    const page = await ctx.newPage();
    await page.goto("https://squat.test/secret-page");
    const popup = await openPopup();
    await popup.click("#snapshot");
    await new Promise((r) => setTimeout(r, 3000));
    expect(seen.length).toBeGreaterThan(0); // the extension did probe it
    expect(seen.every((r) => r.method === "GET" && r.url.startsWith("/v1/hello?nonce="))).toBe(true);
    expect(seen.some((r) => r.token)).toBe(false);
    await page.close();
  } finally {
    await new Promise((r) => impostor.close(r));
    await startServer();
  }
});

test("never stores Chromium's generic globe as a favicon", async () => {
  // Chromium under Playwright does not fetch page favicons (tab.favIconUrl stays null), so
  // `_favicon/` answers every page with its generic globe. The extension must recognize that and
  // send nothing; real favicon capture is on the README's manual checklist.
  const popup = await openPopup();
  const before = events.length;
  await popup.click("#snapshot");
  await waitForEvent((e) => events.indexOf(e) >= before && e.type === "snapshotStored");
  const d = db();
  const n = (d.prepare("SELECT count(*) AS n FROM favicon").get() as { n: number }).n;
  d.close();
  expect(n).toBe(0);
});

test("pausing in the popup pauses the app", async () => {
  const popup = await openPopup();
  const before = events.length;
  await popup.check("#paused");
  await waitForEvent((e) => events.indexOf(e) >= before && e.type === "pausedChanged");
  const d = db();
  const row = d.prepare("SELECT value FROM kv WHERE key = 'settings'").get() as { value: string };
  d.close();
  expect(JSON.parse(row.value).paused).toBe(true);
  await popup.uncheck("#paused");
  await waitForEvent((e) => events.indexOf(e) > before && e.type === "pausedChanged" && e.paused === false);
});

test("server logs never contain URLs or page titles", async () => {
  // Everything above sent real tabs through the server at the default log level.
  expect(serverLog).toContain("snapshot received");
  for (const leak of [".test", "Page alpha", "while-offline", "utm_source", "secret-page"]) expect(serverLog).not.toContain(leak);
});
