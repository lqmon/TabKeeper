// Fallback favicon: the domain's first letter on a color derived deterministically from the domain,
// so the same site always gets the same glyph. Colors are picked from a fixed set that keeps white
// text above 4.5:1.
const PALETTE = ["#4f46e5", "#0e7490", "#047857", "#b45309", "#be123c", "#7c3aed", "#1d4ed8", "#a21caf", "#15803d", "#c2410c", "#0f766e", "#6d28d9"];

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function glyphFor(domain: string): { letter: string; color: string } {
  const d = domain.replace(/^www\./, "");
  const letter = (d.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
  return { letter, color: PALETTE[hashString(d) % PALETTE.length]! };
}

export const GROUP_COLORS: Record<string, string> = {
  grey: "#8a8fa0", blue: "#4c8dff", red: "#ff5a68", yellow: "#f2c14e", green: "#3ecf8e",
  pink: "#ff6fb5", purple: "#a07cff", cyan: "#2bd4e0", orange: "#ff9f43",
};

/** Average color of an image, ignoring transparent and near-white/near-black pixels. */
export function dominantColor(img: HTMLImageElement): string | null {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [R, G, B, A] = [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
      const max = Math.max(R, G, B), min = Math.min(R, G, B);
      if (A < 128 || max < 30 || min > 225) continue;
      r += R; g += G; b += B; n++;
    }
    if (!n) return null;
    const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, "0");
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  } catch {
    return null;
  }
}
