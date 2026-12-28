// Turns the browser's window/tab lists into a protocol snapshot.
import type { Bounds, GroupColor, TabInfo, TabStatus, WindowInfo } from "@tabkeeper/shared";
import { MAX_TABS_PER_SNAPSHOT, MAX_URL_LENGTH } from "@tabkeeper/shared";
import { clip, isBrokenTab, isErrorPageUrl, isTrackableUrl } from "../lib/filters";

export interface RawTab {
  id?: number;
  windowId: number;
  index: number;
  url?: string;
  pendingUrl?: string;
  title?: string;
  active: boolean;
  pinned: boolean;
  groupId?: number;
  discarded?: boolean;
  status?: string;
  incognito: boolean;
  favIconUrl?: string;
}

export interface RawWindow {
  id?: number;
  focused: boolean;
  incognito: boolean;
  type?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  tabs?: RawTab[];
}

export interface RawGroup {
  id: number;
  title?: string;
  color: string;
}

export interface BuildOptions {
  includeInternalPages: boolean;
  includePrivateWindows: boolean;
}

function boundsOf({ left, top, width, height }: RawWindow): Bounds | undefined {
  if (left === undefined || top === undefined || width === undefined || height === undefined) return undefined;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}

const COLORS = new Set<GroupColor>(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]);

function status(s: string | undefined, discarded: boolean | undefined): TabStatus {
  if (discarded || s === "unloaded") return "unloaded";
  return s === "loading" ? "loading" : "complete";
}

/**
 * `previousUrls` maps tab id to the last real URL recorded for it in this browser session, so a
 * tab that turned into about:blank (or lost its title) counts as broken. The returned
 * `realUrls` is the updated map to store for next time.
 */
export function buildTabs(
  windows: RawWindow[],
  groups: RawGroup[],
  opts: BuildOptions,
  previousUrls: Record<string, string> = {},
): { windows: WindowInfo[]; tabs: TabInfo[]; realUrls: Record<string, string> } {
  const realUrls: Record<string, string> = {};
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const outWindows: WindowInfo[] = [];
  const outTabs: TabInfo[] = [];
  // Only normal browser windows; popups, devtools and app windows are not "tabs I had open".
  const normal = windows.filter((w) => w.id !== undefined && (w.type === undefined || w.type === "normal"));
  normal.forEach((w, order) => {
    if (w.incognito && !opts.includePrivateWindows) return;
    outWindows.push({ id: w.id!, order, focused: w.focused, incognito: w.incognito, bounds: boundsOf(w) });
    for (const t of w.tabs ?? []) {
      if (t.incognito && !opts.includePrivateWindows) continue;
      // A tab that is still navigating reports the destination in pendingUrl.
      const url = t.url || t.pendingUrl;
      const prev = t.id !== undefined ? previousUrls[String(t.id)] : undefined;
      if (t.id !== undefined) {
        const real = url && url !== "about:blank" && !isErrorPageUrl(url) ? url : prev;
        if (real) realUrls[String(t.id)] = real;
      }
      // about:blank is normally junk, but not when this tab showed a real page before.
      const blankAfterReal = url === "about:blank" && prev !== undefined;
      if (!blankAfterReal && (!isTrackableUrl(url, opts) || url.length > MAX_URL_LENGTH)) continue;
      if (!url || url.length > MAX_URL_LENGTH) continue;
      if (outTabs.length >= MAX_TABS_PER_SNAPSHOT) break;
      const g = t.groupId !== undefined && t.groupId >= 0 ? groupById.get(t.groupId) : undefined;
      outTabs.push({
        windowId: t.windowId,
        index: t.index,
        url,
        title: clip(t.title ?? "", 4096),
        active: t.active,
        pinned: t.pinned,
        groupId: t.groupId !== undefined && t.groupId >= 0 ? t.groupId : null,
        groupTitle: g?.title ? clip(g.title, 256) : null,
        groupColor: g && COLORS.has(g.color as GroupColor) ? (g.color as GroupColor) : null,
        discarded: Boolean(t.discarded),
        status: status(t.status, t.discarded),
        broken: isBrokenTab({ ...t, url }, prev),
      });
    }
  });
  return { windows: outWindows, tabs: outTabs, realUrls };
}
