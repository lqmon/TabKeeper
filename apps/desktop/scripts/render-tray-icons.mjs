// Renders the tray icons (original artwork, SVG below) to PNGs in src-tauri/icons/tray/.
// Run after changing the drawing:  node scripts/render-tray-icons.mjs
//
// template*.png  macOS menu bar: black + alpha only, so the OS tints it for light/dark menu bars.
// color*.png     Windows and Linux: violet on transparent, readable on light and dark taskbars.
// *-badge.png    a recovery is waiting.
import { chromium } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../src-tauri/icons/tray");

function svg({ template, badge }) {
  const ink = template ? "#000" : "#8b7cff";
  const arrow = template ? "#000" : "#ffffff";
  // A browser window with a tab strip, a rewind arrow inside; badge dot top-right.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22" width="22" height="22">
    <rect x="1.8" y="4.2" width="16.4" height="14" rx="3" fill="${template ? "none" : ink}" stroke="${ink}" stroke-width="1.6"/>
    <path d="M1.8 8.6 H18.2" stroke="${template ? ink : "#000"}" stroke-opacity="${template ? 1 : 0.25}" stroke-width="1.4"/>
    <rect x="3.8" y="5.6" width="5.4" height="1.6" rx="0.8" fill="${template ? ink : "#fff"}"/>
    <g transform="translate(20 0) scale(-1 1)">
      <path d="M11.6 11.4 A3.1 3.1 0 1 0 12.4 14.9" fill="none" stroke="${arrow}" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M10.9 9.7 L13.5 11 L11.2 12.8 Z" fill="${arrow}"/>
    </g>
    ${badge ? `<circle cx="18" cy="4.6" r="3.6" fill="${template ? "#000" : "#ff5a6a"}" ${template ? "" : 'stroke="#fff" stroke-width="1"'}/>` : ""}
  </svg>`;
}

const variants = [
  ["template.png", { template: true, badge: false }, 44],
  ["template-badge.png", { template: true, badge: true }, 44],
  ["color.png", { template: false, badge: false }, 32],
  ["color-badge.png", { template: false, badge: true }, 32],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [name, opts, px] of variants) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(opts).replace('width="22" height="22"', `width="${px}" height="${px}"`)}</body></html>`);
  await page.locator("svg").screenshot({ path: `${out}/${name}`, omitBackground: true });
  console.log("wrote", name);
}
await browser.close();
