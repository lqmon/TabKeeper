// Screenshot pass over every key screen, dark and light, plus small-window, 150% scale and
// reduced-motion runs. Also fails on any console error. Output goes to SCREENSHOT_DIR
// (docs/screenshots for the README) or to test-results/.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OUT = resolve(process.env.SCREENSHOT_DIR ?? "test-results/screens");
mkdirSync(OUT, { recursive: true });

async function open(page: Page, scheme: "dark" | "light", path = "/") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript(() => localStorage.removeItem("tabkeeper.theme"));
  await page.goto(path);
  await page.waitForTimeout(900);
  return errors;
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });

for (const scheme of ["dark", "light"] as const) {
  test.describe(scheme, () => {
    test("timeline", async ({ page }) => {
      const errors = await open(page, scheme);
      await expect(page.getByRole("slider", { name: "Snapshot timeline" })).toBeVisible();
      // Step back to a busy research-week snapshot so the grid is full.
      await page.getByRole("slider", { name: "Snapshot timeline" }).focus();
      for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.waitForTimeout(700);
      await shot(page, `timeline-${scheme}`);
      // Hover a tick for the preview card.
      const box = (await page.getByRole("slider").boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.5);
      await page.waitForTimeout(300);
      await shot(page, `scrubber-preview-${scheme}`);
      expect(errors).toEqual([]);
    });

    test("recovery", async ({ page }) => {
      const errors = await open(page, scheme);
      await page.getByRole("button", { name: /Simulate bad restore/ }).click();
      await expect(page.getByRole("heading", { name: "4 tabs didn't come back" })).toBeVisible();
      await page.waitForTimeout(1100); // let the cascade finish
      await shot(page, `recovery-${scheme}`);
      await page.getByRole("button", { name: "Bring them back" }).click();
      await expect(page.getByRole("heading", { name: "Everything's back" })).toBeVisible({ timeout: 5000 });
      await page.waitForTimeout(1200);
      await shot(page, `recovery-done-${scheme}`);
      expect(errors).toEqual([]);
    });

    test("compare", async ({ page }) => {
      const errors = await open(page, scheme);
      await page.getByRole("slider", { name: "Snapshot timeline" }).focus();
      for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft");
      await page.getByRole("button", { name: "Compare", exact: true }).click();
      await expect(page.getByText(/still open/)).toBeVisible();
      await page.waitForTimeout(800);
      await shot(page, `compare-${scheme}`);
      expect(errors).toEqual([]);
    });

    test("palette", async ({ page }) => {
      const errors = await open(page, scheme);
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("rust");
      await expect(page.getByText(/pages$/)).toBeVisible();
      await page.waitForTimeout(400);
      await shot(page, `palette-${scheme}`);
      expect(errors).toEqual([]);
    });

    test("settings", async ({ page }) => {
      const errors = await open(page, scheme);
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByLabel("Keep snapshots for").fill("14");
      await expect(page.getByText(/This would delete/)).toBeVisible();
      await shot(page, `settings-${scheme}`);
      expect(errors).toEqual([]);
    });

    test("onboarding", async ({ page }) => {
      const errors = await open(page, scheme, "/?onboarding");
      await page.getByRole("button", { name: /I've installed it/ }).click();
      await page.waitForTimeout(600);
      await shot(page, `onboarding-${scheme}`);
      await page.getByRole("button", { name: /Simulate pairing/ }).click();
      await expect(page.getByText("Extension connected")).toBeVisible({ timeout: 5000 });
      expect(errors).toEqual([]);
    });

    test("tray popover", async ({ page }) => {
      const errors = await open(page, scheme, "/?view=tray");
      await page.setViewportSize({ width: 380, height: 560 });
      await page.waitForTimeout(400);
      await shot(page, `tray-${scheme}`);
      expect(errors).toEqual([]);
    });
  });
}

test("delete all needs the word typed, apps can be launched", async ({ page }) => {
  const errors = await open(page, "dark");
  // Apps strip under the newest snapshot's tabs.
  await page.locator("#main-scroll").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.getByRole("heading", { name: "Apps running then" })).toBeVisible();
  const launch = page.getByRole("button", { name: /^Launch / }).first();
  if (await launch.count()) {
    await launch.click();
    await expect(page.getByText("started").first()).toBeVisible();
  }
  await shot(page, "apps-strip");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: /Delete all/ }).click();
  const confirm = page.getByRole("button", { name: "Delete everything" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/Type delete to confirm/).fill("delete");
  await expect(confirm).toBeEnabled();
  await shot(page, "delete-all-confirm");
  await confirm.click();
  await expect(page.getByText("Set up TabKeeper")).toBeVisible();
  expect(errors).toEqual([]);
});

test("small window 720x520 still works", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 520 });
  const errors = await open(page, "dark");
  await expect(page.getByRole("slider", { name: "Snapshot timeline" })).toBeVisible();
  // Nothing overflows horizontally.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "small-720x520");
  expect(errors).toEqual([]);
});

test.describe("150% scale", () => {
  test.use({ deviceScaleFactor: 1.5, viewport: { width: 1280 / 1.25, height: 800 / 1.25 } });
  test("timeline at 125%/150% density", async ({ page }) => {
    const errors = await open(page, "light");
    await shot(page, "scaled-150");
    expect(errors).toEqual([]);
  });
});

test("reduced motion: recovery still completes", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = await open(page, "dark");
  await page.getByRole("button", { name: /Simulate bad restore/ }).click();
  await page.getByRole("button", { name: "Bring them back" }).click();
  await expect(page.getByRole("heading", { name: "Everything's back" })).toBeVisible({ timeout: 5000 });
  expect(errors).toEqual([]);
});

for (const [name, path] of [["pill", "/?view=island"], ["notch", "/?view=island&notch"]] as const) {
  test(`island ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 320 });
    const errors = await open(page, "light", path);
    const island = page.getByRole("region", { name: "TabKeeper island" });
    await shot(page, `island-${name}`);
    await page.getByRole("button", { name: /Open the island/ }).click();
    await expect(page.getByRole("slider", { name: "Recent snapshots" })).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, `island-${name}-open`);
    await page.keyboard.press("Escape");
    await expect(island).toHaveAttribute("data-mode", "rest");
    await page.getByRole("button", { name: /Simulate bad restore/ }).click();
    await expect(page.getByText("4 tabs didn't come back")).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, `island-${name}-alert`);
    await page.getByRole("button", { name: "Bring them back" }).click();
    await expect(page.getByText("Everything's back")).toBeVisible({ timeout: 5000 });
    expect(errors).toEqual([]);
  });
}

test("a failed recovery says so on top of the recovery window", async ({ page }) => {
  await open(page, "light");
  await page.evaluate(async () => {
    const path = "/src/backend/mock.ts";
    const { mockBackend } = await import(path);
    mockBackend.restore = () => Promise.reject(new Error("disk is full"));
  });
  await page.getByRole("button", { name: "Simulate bad restore" }).click();
  await page.getByRole("button", { name: "Bring them back" }).click();
  // A click only lands if nothing covers the message.
  await page.getByRole("alert").getByRole("button", { name: "Dismiss" }).click({ timeout: 5000 });
});

test("a recently closed tab reopens with a click, and says so when it can't", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "light");
  const figma = page.getByRole("button", { name: /^Reopen TabKeeper UI/ });
  await figma.click();
  await expect(figma).toHaveCount(0);
  await page.evaluate(async () => {
    const path = "/src/backend/mock.ts";
    const { mockBackend } = await import(path);
    mockBackend.reopenClosed = () => Promise.reject(new Error("no browser"));
  });
  const other = page.getByRole("button", { name: /^Reopen SQLite/ });
  await other.click();
  await expect(page.getByRole("alert")).toContainText("Couldn't reopen it");
  await expect(other).toBeVisible();
});
