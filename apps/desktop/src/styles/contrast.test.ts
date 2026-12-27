// WCAG AA check of the design tokens in both themes: text colors on the background and on cards,
// button text on the accent fill, status colors (used for chip text) on the background.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "tokens.css"), "utf8");
function tokens(selector: string): Record<string, number[]> {
  const start = css.indexOf(selector);
  const block = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const out: Record<string, number[]> = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+)/g)) out[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])];
  return out;
}
const lum = ([r, g, b]: number[]) => {
  const c = [r!, g!, b!].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
export const ratio = (a: number[], b: number[]) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

for (const [name, sel] of [["dark", '[data-theme="dark"]'], ["light", '[data-theme="light"]']] as const) {
  describe(`${name} theme contrast`, () => {
    const t = tokens(sel);
    const pairs: [string, string][] = [
      ["fg", "bg"], ["muted", "bg"], ["faint", "bg"], ["fg", "elev"], ["muted", "elev"], ["faint", "elev"],
      ["fg", "well"], ["muted", "well"], ["faint", "well"],
      ["accent", "elev"], ["missing", "elev"], ["suspect", "elev"], ["restored", "elev"], ["accent-fg", "accent-strong"], ["accent", "bg"], ["missing", "bg"], ["suspect", "bg"], ["restored", "bg"],
      ["bg", "missing"], // text on the "Delete everything" button
    ];
    it.each(pairs)("%s on %s is at least 4.5:1", (fg, bg) => {
      expect(ratio(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5);
    });
  });
}
