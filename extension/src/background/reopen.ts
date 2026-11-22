// Reopens tabs on the app's request, keeping window grouping, pinned state and (Chromium) tab
// groups. One tab at a time with a short pause, so the browser is not flooded. Each tab's
// outcome is reported back; failures do not stop the rest.
import type { OpenResult, ReopenTab } from "@tabkeeper/shared";

export interface TabsApi {
  createWindow(url: string): Promise<{ windowId: number; tabId: number }>;
  lastFocusedWindow(): Promise<number | null>;
  createTab(p: { windowId: number; url: string; pinned: boolean }): Promise<number>;
  /** Chromium only; undefined where tab groups are unsupported. */
  group?(windowId: number, tabIds: number[], title: string | null, color: string | null): Promise<void>;
  setPinned(tabId: number, pinned: boolean): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export const STEP_DELAY_MS = 120;

/**
 * Addresses the extension will open. The app is trusted, but its database can contain imported
 * data, so script-carrying schemes are refused here as well (SECURITY.md, L2).
 */
export function isReopenable(url: string): boolean {
  const scheme = url.slice(0, url.indexOf(":") + 1).toLowerCase();
  return ["http:", "https:", "file:", "ftp:", "chrome:", "edge:", "brave:", "opera:", "vivaldi:", "about:", "moz-extension:", "chrome-extension:"].includes(scheme)
    && !/^about:(config|debugging)/i.test(url);
}

export async function reopenTabs(api: TabsApi, tabs: ReopenTab[], newWindow: boolean): Promise<OpenResult[]> {
  const results: OpenResult[] = [];
  const windowFor = new Map<number, number>(); // windowKey -> browser window id
  const groups = new Map<string, { windowId: number; title: string | null; color: string | null; tabIds: number[] }>();
  let fallbackWindow: number | null | undefined;

  for (const [i, t] of tabs.entries()) {
    if (i > 0) await api.sleep(STEP_DELAY_MS);
    if (!isReopenable(t.url)) {
      results.push({ url: t.url, ok: false, error: "This kind of address is not reopened for safety." });
      continue;
    }
    try {
      let tabId: number;
      let windowId: number;
      const existing = windowFor.get(t.windowKey);
      if (existing !== undefined) {
        windowId = existing;
        tabId = await api.createTab({ windowId, url: t.url, pinned: t.pinned });
      } else if (newWindow) {
        ({ windowId, tabId } = await api.createWindow(t.url));
        windowFor.set(t.windowKey, windowId);
        if (t.pinned) await api.setPinned(tabId, true);
      } else {
        fallbackWindow ??= await api.lastFocusedWindow();
        if (fallbackWindow === null) {
          ({ windowId, tabId } = await api.createWindow(t.url));
          fallbackWindow = windowId;
          if (t.pinned) await api.setPinned(tabId, true);
        } else {
          windowId = fallbackWindow;
          tabId = await api.createTab({ windowId, url: t.url, pinned: t.pinned });
        }
        windowFor.set(t.windowKey, windowId);
      }
      if (t.groupTitle || t.groupColor) {
        const key = `${windowId}\u0000${t.groupTitle ?? ""}\u0000${t.groupColor ?? ""}`;
        const g = groups.get(key) ?? { windowId, title: t.groupTitle ?? null, color: t.groupColor ?? null, tabIds: [] };
        g.tabIds.push(tabId);
        groups.set(key, g);
      }
      results.push({ url: t.url, ok: true });
    } catch (e) {
      results.push({ url: t.url, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) });
    }
  }
  // Grouping is cosmetic: a failure here does not undo opened tabs.
  if (api.group) {
    for (const g of groups.values()) await api.group(g.windowId, g.tabIds, g.title, g.color).catch(() => undefined);
  }
  return results;
}
