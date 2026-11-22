// Turns the browser's window/tab lists into a protocol snapshot.
import type { GroupColor, TabInfo, TabStatus, WindowInfo } from "@tabkeeper/shared";
import { MAX_TABS_PER_SNAPSHOT, MAX_URL_LENGTH } from "@tabkeeper/shared";
import { isBrokenTab, isTrackableUrl } from "../lib/filters";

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
}

export interface RawWindow {
  id?: number;
  focused: boolean;
  incognito: boolean;
  type?: string;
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

const COLORS = new Set<GroupColor>(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]);

function status(s: string | undefined, discarded: boolean | undefined): TabStatus {
  if (discarded || s === "unloaded") return "unloaded";
  return s === "loading" ? "loading" : "complete";
}

export function buildTabs(
  windows: RawWindow[],
  groups: RawGroup[],
  opts: BuildOptions,
): { windows: WindowInfo[]; tabs: TabInfo[] } {
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const outWindows: WindowInfo[] = [];
  const outTabs: TabInfo[] = [];
  // Only normal browser windows; popups, devtools and app windows are not "tabs I had open".
  const normal = windows.filter((w) => w.id !== undefined && (w.type === undefined || w.type === "normal"));
  normal.forEach((w, order) => {
    if (w.incognito && !opts.includePrivateWindows) return;
    outWindows.push({ id: w.id!, order, focused: w.focused, incognito: w.incognito });
    for (const t of w.tabs ?? []) {
      if (t.incognito && !opts.includePrivateWindows) continue;
      // A tab that is still navigating reports the destination in pendingUrl.
      const url = t.url || t.pendingUrl;
      if (!isTrackableUrl(url, opts) || url.length > MAX_URL_LENGTH) continue;
      if (outTabs.length >= MAX_TABS_PER_SNAPSHOT) break;
      const g = t.groupId !== undefined && t.groupId >= 0 ? groupById.get(t.groupId) : undefined;
      outTabs.push({
        windowId: t.windowId,
        index: t.index,
        url,
        title: (t.title ?? "").slice(0, 4096),
        active: t.active,
        pinned: t.pinned,
        groupId: t.groupId !== undefined && t.groupId >= 0 ? t.groupId : null,
        groupTitle: g?.title?.slice(0, 256) ?? null,
        groupColor: g && COLORS.has(g.color as GroupColor) ? (g.color as GroupColor) : null,
        discarded: Boolean(t.discarded),
        status: status(t.status, t.discarded),
        broken: isBrokenTab({ ...t, url }),
      });
    }
  });
  return { windows: outWindows, tabs: outTabs };
}
