// Reopens tabs on the app's request, keeping window grouping and position, pinned state and
// (Chromium) tab groups. A tab the browser still remembers closing comes back through the browser's
// own undo, with its scroll position and history. One tab at a time with a short pause, so the
// browser is not flooded. Each tab's outcome is reported back; failures do not stop the rest.
import type { Bounds, OpenResult, ReopenTab } from "@tabkeeper/shared";

export interface OpenedTab {
  windowId: number;
  tabId: number;
}

export interface TabsApi {
  /** A window with this address, or with a tab that is already open. */
  createWindow(content: { url: string } | { tabId: number }, bounds: Bounds | null): Promise<OpenedTab>;
  openWindows(): Promise<number[]>;
  lastFocusedWindow(): Promise<number | null>;
  createTab(p: { windowId: number; url: string; pinned: boolean; index?: number }): Promise<number>;
  /** Ids for `undoClose` by address, newest first. */
  closedTabs(): Promise<Map<string, string[]>>;
  undoClose(sessionId: string): Promise<OpenedTab>;
  /** Whole windows the browser can bring back, newest first. */
  closedWindows(): Promise<{ sessionId: string; urls: string[] }[]>;
  undoCloseWindow(sessionId: string): Promise<void>;
  moveTab(tabId: number, windowId: number, index: number): Promise<void>;
  activate(tabId: number): Promise<void>;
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
  const active: number[] = [];
  let fallbackWindow: number | null | undefined;
  const open = await api.openWindows().catch((): number[] => []);
  const closed = await api.closedTabs().catch(() => new Map<string, string[]>());
  // A window that is missing as a whole comes back as a whole, exactly as it was. Tab by tab, the
  // browser puts each one in some open window first, and the move to a monitor with another pixel
  // density spoils its scroll position.
  const whole = new Set<number>();
  const closedWindows = newWindow ? await api.closedWindows().catch(() => []) : [];
  const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
  for (const key of closedWindows.length ? new Set(tabs.map((t) => t.windowKey)) : []) {
    const mine = tabs.filter((t) => t.windowKey === key);
    if (mine.some((t) => !isReopenable(t.url) || (t.windowId != null && open.includes(t.windowId)))) continue;
    const at = closedWindows.findIndex((w) => same(w.urls, mine.map((t) => t.url)));
    if (at < 0) continue;
    const [w] = closedWindows.splice(at, 1);
    await api.undoCloseWindow(w!.sessionId).then(() => whole.add(key), () => undefined);
  }

  for (const [i, t] of tabs.entries()) {
    if (whole.has(t.windowKey)) {
      results.push({ url: t.url, ok: true });
      continue;
    }
    if (i > 0) await api.sleep(STEP_DELAY_MS);
    if (!isReopenable(t.url)) {
      results.push({ url: t.url, ok: false, error: "This kind of address is not reopened for safety." });
      continue;
    }
    try {
      const sessionId = closed.get(t.url)?.shift();
      const undone = sessionId ? await api.undoClose(sessionId).catch(() => null) : null;
      const home = t.windowId != null && open.includes(t.windowId) ? t.windowId : undefined;
      const index = home !== undefined ? (t.index ?? undefined) : undefined;
      let target: number | null | undefined = windowFor.get(t.windowKey) ?? home;
      // Without a window of its own, a tab the browser brought back stays where the browser put it.
      if (target === undefined && !newWindow) target = undone ? undone.windowId : (fallbackWindow ??= await api.lastFocusedWindow());

      let opened: OpenedTab;
      if (target == null) {
        opened = await api.createWindow(undone ? { tabId: undone.tabId } : { url: t.url }, t.bounds ?? null);
        if (!newWindow) fallbackWindow = opened.windowId;
        if (t.pinned) await api.setPinned(opened.tabId, true);
      } else if (!undone) {
        opened = { windowId: target, tabId: await api.createTab({ windowId: target, url: t.url, pinned: t.pinned, index }) };
      } else {
        opened = { windowId: target, tabId: undone.tabId };
        // The tab is open either way: a wrong place is not a failure.
        const moved = undone.windowId === target && index === undefined ? undefined : api.moveTab(undone.tabId, target, index ?? -1);
        await moved?.catch(() => (opened.windowId = undone.windowId));
        if (t.pinned) await api.setPinned(undone.tabId, true).catch(() => undefined);
      }
      const { windowId, tabId } = opened;
      windowFor.set(t.windowKey, windowId);
      if (t.active) active.push(tabId);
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
  for (const id of active) await api.activate(id).catch(() => undefined);
  return results;
}
