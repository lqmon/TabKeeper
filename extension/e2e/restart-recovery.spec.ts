// The product's defining scenario, in a real browser: 7 tabs open, the browser closes, it comes
// back with 3. The app must report the 4 missing tabs, and "reopen" must reach the extension over
// the live channel and open them in the same browser profile.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type BrowserContext } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const extPath = resolve(here, "../.output/chrome-mv3");
const serverBin = resolve(here, "../../apps/desktop/src-tauri/target/debug/examples/headless_server");

type Line = Record<string, unknown> & { type?: string };
let server: ChildProcessWithoutNullStreams;
let dataDir: string;
let profileDir: string;
const lines: Line[] = [];
let pairingCode = "";

const SEVEN = [1, 2, 3, 4, 5, 6, 7].map((i) => `https://site${i}.test/page`);
const MONITORS = ["--screen-info={800x600}{800x600}"]; // side by side
const BACK = [SEVEN[0]!, SEVEN[2]!, SEVEN[6]!];

async function launch(args: string[] = []): Promise<BrowserContext> {
  const ctx = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless: true,
    viewport: null, // the default forces every window to 1280x720
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`, ...args],
  });
  await ctx.route("https://*.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: `<title>${new URL(route.request().url()).hostname}</title>ok` }),
  );
  return ctx;
}

async function waitLine(pred: (l: Line) => boolean, from = 0, timeout = 40_000): Promise<Line> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const l = lines.slice(from).find(pred);
    if (l) return l;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out; lines: ${JSON.stringify(lines.slice(from))}`);
}

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "tabkeeper-e2e-rec-"));
  profileDir = mkdtempSync(join(tmpdir(), "tabkeeper-e2e-profile-"));
  server = spawn(serverBin, [], { env: { ...process.env, TABKEEPER_DATA_DIR: dataDir } });
  if (process.env.TABKEEPER_E2E_LOGS) server.stderr.on("data", (d) => process.stderr.write(`[server] ${d}`));
  createInterface({ input: server.stdout }).on("line", (l) => lines.push(JSON.parse(l)));
  pairingCode = String((await waitLine((l) => "pairingCode" in l)).pairingCode);
});

test.afterAll(() => {
  server?.kill();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(profileDir, { recursive: true, force: true });
});

test("browser restart that loses 4 of 7 tabs is detected and repaired through the extension", async () => {
  test.setTimeout(120_000);
  // Session 1: pair and open 7 tabs.
  let ctx = await launch();
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  const extId = new URL(sw.url()).host;
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.fill("#code", pairingCode);
  await popup.click("button[type=submit]");
  await expect(popup.locator("#headline")).toHaveText("Connected");
  for (const u of SEVEN) await (await ctx.newPage()).goto(u);
  await popup.close();
  await waitLine((l) => l.type === "snapshotStored" && l.tabCount === 7);

  // The browser closes. A fresh launch of the same profile is a new browser session
  // (storage.session is empty), and only 3 tabs come back.
  await ctx.close();
  const mark = lines.length;
  ctx = await launch();
  for (const u of BACK) await (await ctx.newPage()).goto(u);

  const rec = await waitLine((l) => l.type === "recoveryAvailable", mark);
  expect(rec).toMatchObject({ tabsBefore: 7, tabsNow: 3, missing: 4, browser: "chrome" });

  // The extension's live channel must be up for the reopen to go through it.
  await waitLine((l) => l.type === "extensionLink" && l.connected === true, mark);

  // "Bring them back".
  server.stdin.write(`restore-missing ${rec.recoveryId}\n`);
  const done = (await waitLine((l) => "restore" in l, mark)).restore as { via: string; opened: number[]; failed: unknown[] };
  expect(done.via).toBe("extension");
  expect(done.opened).toHaveLength(4);
  expect(done.failed).toEqual([]);

  // The 4 tabs are really open in the browser now. Asked of the browser itself: Playwright's
  // ctx.pages() does not track tabs that an extension creates.
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const openUrls = () =>
    worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl || ""));
  await expect
    .poll(async () => (await openUrls()).filter((u) => u.endsWith(".test/page")).sort(), { timeout: 15_000 })
    .toEqual([...SEVEN].sort());

  // The extension reports them, the recovery resolves, and the restore was logged.
  await waitLine((l) => l.type === "snapshotStored" && l.tabCount === 7, mark);
  const db = new DatabaseSync(join(dataDir, "tabkeeper.db"), { readOnly: true });
  const events = db.prepare("SELECT kind, result FROM restore_event").all();
  expect(events).toHaveLength(4);
  expect(events.every((e) => (e as { result: string }).result === "opened")).toBe(true);
  db.close();
  await ctx.close();
});

test("a lost window comes back on its own monitor, with its tabs scrolled where they were", async () => {
  test.setTimeout(120_000);
  const site = createServer((_req, res) => res.setHeader("content-type", "text/html").end('<div style="height:9000px">tall</div>'));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const [a, b, c, d] = ["a", "b", "c", "d"].map((p) => `http://127.0.0.1:${(site.address() as AddressInfo).port}/${p}`) as [string, string, string, string];
  const left = { left: 0, top: 30, width: 500, height: 450 };
  const right = { left: 900, top: 60, width: 500, height: 450 }; // on the second monitor
  const worker = async (ctx: BrowserContext) => ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));

  // The profile is paired already (test above). Two windows side by side, the right one scrolled.
  let mark = lines.length;
  let ctx = await launch(MONITORS);
  await (await worker(ctx)).evaluate(
    async ([l, r]) => {
      const start = await chrome.windows.getLastFocused();
      await chrome.windows.create(l);
      await chrome.windows.create(r);
      await chrome.windows.remove(start.id!);
    },
    [{ url: [a, b], ...left }, { url: [c, d], ...right }] as const,
  );
  await expect.poll(() => ctx.pages().filter((p) => p.url().startsWith("http://127")).length).toBe(4);
  for (const url of [c, d]) {
    const page = ctx.pages().find((p) => p.url() === url)!;
    await page.bringToFront();
    await page.mouse.wheel(0, 2500);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(2500);
  }
  await waitLine((l) => l.type === "snapshotStored" && l.tabCount === 4, mark);
  await new Promise((r) => setTimeout(r, 3000)); // the browser saves scroll positions with a delay
  await ctx.close();

  // Only one tab of the left window comes back.
  mark = lines.length;
  ctx = await launch(MONITORS);
  const home = await (await worker(ctx)).evaluate(async (url) => {
    const start = await chrome.windows.getLastFocused();
    const w = await chrome.windows.create({ url });
    await chrome.windows.remove(start.id!);
    return w!.id!;
  }, a);
  const rec = await waitLine((l) => l.type === "recoveryAvailable" && l.missing === 3, mark);
  await waitLine((l) => l.type === "extensionLink" && l.connected === true, mark);
  server.stdin.write(`restore-missing ${rec.recoveryId}\n`);
  const done = (await waitLine((l) => "restore" in l, mark)).restore as { via: string; opened: number[] };
  expect(done).toMatchObject({ via: "extension", failed: [] });

  const windows = await (await worker(ctx)).evaluate(async () =>
    (await chrome.windows.getAll({ populate: true })).map((w) => ({ id: w.id, left: w.left, top: w.top, width: w.width, height: w.height, urls: w.tabs!.map((t) => t.url || t.pendingUrl) })),
  );
  expect(windows).toHaveLength(2);
  expect(windows.find((w) => w.id === home)!.urls).toEqual([a, b]);
  expect(windows.find((w) => w.id !== home)).toMatchObject({ ...right, urls: [c, d] });
  for (const url of [c, d]) {
    const page = ctx.pages().find((p) => p.url() === url)!;
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(2500);
  }
  await ctx.close();
  site.close();
});
