import type { Browser } from "@tabkeeper/shared";

// Best effort (decisions.md D14). Arc is indistinguishable from Chrome here.
export async function detectBrowser(): Promise<Browser> {
  const g = globalThis as unknown as {
    browser?: { runtime?: { getBrowserInfo?: () => Promise<{ name: string }> } };
    navigator?: Navigator & { brave?: unknown; userAgentData?: { brands?: { brand: string }[] } };
  };
  try {
    const info = await g.browser?.runtime?.getBrowserInfo?.();
    if (info?.name?.toLowerCase().includes("firefox")) return "firefox";
  } catch {
    /* not Firefox */
  }
  const nav = g.navigator;
  if (nav?.brave) return "brave";
  const brands = (nav?.userAgentData?.brands ?? []).map((b) => b.brand.toLowerCase());
  if (brands.some((b) => b.includes("edge"))) return "edge";
  if (brands.some((b) => b.includes("opera"))) return "opera";
  if (brands.some((b) => b.includes("chrome") || b.includes("chromium"))) return "chrome";
  const ua = nav?.userAgent ?? "";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Edg\//.test(ua)) return "edge";
  if (/OPR\//.test(ua)) return "opera";
  if (/Chrome\//.test(ua)) return "chrome";
  return "unknown";
}
