// Favicon capture (decisions.md D12). Chromium reads the browser's own favicon cache through the
// `_favicon/` URL, so nothing is fetched from the site. Firefox has no such cache API: we use
// `tab.favIconUrl`, which is usually already a data: URL or a cached image.
import { MAX_FAVICON_DATA_URL_LENGTH } from "@tabkeeper/shared";

const SIZE = 32;
const ALLOWED = /^data:image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|webp|gif);base64,/;

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/png"};base64,${btoa(bin)}`;
}

/** Re-encodes to a 32px PNG when the browser can (OffscreenCanvas); otherwise passes it through. */
async function normalize(blob: Blob): Promise<string | null> {
  if (typeof OffscreenCanvas !== "undefined" && typeof createImageBitmap !== "undefined" && blob.type !== "image/svg+xml") {
    try {
      const bmp = await createImageBitmap(blob, { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: "high" });
      const canvas = new OffscreenCanvas(SIZE, SIZE);
      canvas.getContext("2d")!.drawImage(bmp, 0, 0);
      blob = await canvas.convertToBlob({ type: "image/png" });
    } catch {
      /* fall through with the original image */
    }
  }
  const url = await blobToDataUrl(blob);
  return ALLOWED.test(url) && url.length <= MAX_FAVICON_DATA_URL_LENGTH ? url : null;
}

function chromiumFaviconUrl(runtimeGetUrl: (p: string) => string, pageUrl: string): string {
  return runtimeGetUrl(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${SIZE}`);
}

/**
 * Firefox gives us the page's own favicon URL, which the page controls. The extension holds host
 * permission for 127.0.0.1, so fetching an arbitrary URL would let a page make the extension send
 * requests to local services. Only data: icons and https icons on public hosts are fetched
 * (SECURITY.md, M2).
 */
export function isSafeFaviconUrl(u: string): boolean {
  if (/^data:image\//.test(u)) return true;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) return false;
  if (h.includes(":")) return false; // IPv6 literal: not a normal favicon host
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  return true;
}

export function makeFaviconReader(isChromium: boolean, runtimeGetUrl: (p: string) => string) {
  // Chromium answers unknown pages with a generic globe. Fetch it once and treat matches as "none",
  // so the UI shows its own generated glyph instead of a hundred identical globes.
  let generic: Promise<string | null> | undefined;
  const fetchChromium = async (pageUrl: string) => {
    const r = await fetch(chromiumFaviconUrl(runtimeGetUrl, pageUrl));
    return r.ok ? normalize(await r.blob()) : null;
  };
  return async (pageUrl: string, favIconUrl: string | undefined): Promise<string | null> => {
    if (isChromium) {
      generic ??= fetchChromium("https://tabkeeper.invalid/").catch(() => null);
      const [icon, globe] = await Promise.all([fetchChromium(pageUrl), generic]);
      return icon && icon !== globe ? icon : null;
    }
    if (!favIconUrl || !isSafeFaviconUrl(favIconUrl)) return null;
    const r = await fetch(favIconUrl, { cache: "force-cache", credentials: "omit" });
    return r.ok ? normalize(await r.blob()) : null;
  };
}
