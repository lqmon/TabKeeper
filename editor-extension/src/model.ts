// Pure logic, no `vscode` import, so it is tested with plain objects: VS Code's editor tabs to a
// TabKeeper snapshot, and the ids that tie a window's history together across restarts.
import { createHash } from "node:crypto";
import { PROTOCOL_VERSION, type Position, type Project, type Source, type SnapshotPush, type TabInfo, type Trigger } from "@tabkeeper/shared";

/** One editor tab, reduced to what TabKeeper stores. `uri` is absent for terminals, webviews, settings... */
export interface EditorTab {
  label: string;
  uri?: string;
  active: boolean;
  pinned: boolean;
  position?: Position;
}

export interface EditorGroup {
  /** VS Code's view column (1, 2, ...). Becomes the tab group, so split editors come back split. */
  column: number;
  tabs: EditorTab[];
}

/**
 * Only documents that can be opened again by URI. `untitled:` buffers are left out: their text
 * isn't stored, so reopening one would give an empty file.
 */
export const REOPENABLE_SCHEMES = ["file", "vscode-remote", "vscode-vfs", "vscode-notebook"] as const;

export function isReopenable(uri: string): boolean {
  const scheme = uri.slice(0, uri.indexOf(":"));
  return (REOPENABLE_SCHEMES as readonly string[]).includes(scheme);
}

/** VS Code and the forks the desktop app knows how to launch; others get a slug of their name. */
export function appIdFor(appName: string): string {
  const n = appName.toLowerCase();
  if (n.includes("insiders")) return "vscode-insiders";
  if (n.includes("cursor")) return "cursor";
  if (n.includes("windsurf")) return "windsurf";
  if (n.includes("vscodium")) return "vscodium";
  if (n.includes("visual studio code")) return "vscode";
  const slug = n.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return slug || "editor";
}

export function sourceFor(appName: string, workspaceName: string | undefined, project?: Project): Source {
  const name = `${appName} · ${workspaceName ?? "No folder"}`;
  return { kind: "editor", app: appIdFor(appName), name: [...name].slice(0, 120).join(""), ...(project ? { project } : {}) };
}

export interface View {
  /** VS Code's own description of the split (`vscode.getEditorLayout`). */
  layout?: unknown;
  columns: number;
  focused?: number;
}

const MAX_PROJECT_URIS = 20;
const MAX_URI_LENGTH = 8192;
const MAX_VIEW_LENGTH = 8192;

/** What the window has open as its project, within the protocol's limits. */
export function projectFor(uris: string[], view: View): Project {
  const text = JSON.stringify(view);
  return {
    uris: uris.filter((u) => u.length <= MAX_URI_LENGTH).slice(0, MAX_PROJECT_URIS),
    view: text.length <= MAX_VIEW_LENGTH ? text : JSON.stringify({ columns: view.columns, focused: view.focused }),
  };
}

export function parseView(text: string | null | undefined): View {
  try {
    const v = JSON.parse(text ?? "") as Partial<View> | null;
    return {
      layout: v?.layout && typeof v.layout === "object" ? v.layout : undefined,
      columns: Number.isInteger(v?.columns) ? v!.columns! : 0,
      focused: Number.isInteger(v?.focused) ? v!.focused : undefined,
    };
  } catch {
    return { columns: 0 };
  }
}

/** TabKeeper 0.3.0 and older refuse fields they don't know, so they get the snapshot without them. */
export function withoutState(s: SnapshotPush): SnapshotPush {
  const source = s.source && { kind: s.source.kind, app: s.source.app, name: s.source.name };
  return { ...s, source, tabs: s.tabs.map(({ position: _position, ...t }) => t) };
}

export const MAX_POSITIONS = 500;

/** Where the cursor was in each file, by column and address. The oldest are forgotten first. */
export class Positions {
  private map: Map<string, Position>;
  constructor(saved: [string, Position][] = []) {
    this.map = new Map(saved);
  }
  get(column: number, uri: string): Position | undefined {
    return this.map.get(`${column} ${uri}`);
  }
  /** Returns whether anything changed. */
  set(column: number, uri: string, p: Position): boolean {
    const key = `${column} ${uri}`;
    const old = this.map.get(key);
    if (old && old.line === p.line && old.character === p.character && old.top === p.top) return false;
    this.map.delete(key);
    this.map.set(key, p);
    if (this.map.size > MAX_POSITIONS) this.map.delete(this.map.keys().next().value!);
    return true;
  }
  entries(): [string, Position][] {
    return [...this.map];
  }
}

/**
 * The window's sub-client id: the install id plus a hash of the workspace, so the same folder keeps
 * one history across restarts and two windows never overwrite each other's.
 */
export function windowClientId(installId: string, workspaceKey: string | undefined): string {
  const suffix = workspaceKey ? createHash("sha256").update(workspaceKey).digest("hex").slice(0, 12) : "empty";
  return `${installId}-w${suffix}`;
}

/** VS Code's session id, made to fit the protocol's id rule ([A-Za-z0-9_-], 8 to 64). */
export function sessionIdFor(vscodeSessionId: string): string {
  const s = vscodeSessionId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return s.length >= 8 ? s : `session-${s}`.padEnd(8, "0");
}

export interface SnapshotInput {
  clientId: string;
  sessionId: string;
  source: Source;
  groups: EditorGroup[];
  focused: boolean;
  trigger: Trigger;
  now: number;
  buffered?: boolean;
}

export function buildSnapshot(i: SnapshotInput): SnapshotPush {
  const tabs: TabInfo[] = [];
  for (const g of i.groups) {
    let index = 0;
    for (const t of g.tabs) {
      if (!t.uri || !isReopenable(t.uri)) continue;
      tabs.push({
        windowId: 1,
        index: index++,
        url: t.uri,
        title: t.label,
        active: t.active,
        pinned: t.pinned,
        groupId: g.column,
        groupTitle: null,
        groupColor: null,
        discarded: false,
        status: "complete",
        broken: false,
        ...(t.position ? { position: t.position } : {}),
      });
    }
  }
  return {
    protocol: PROTOCOL_VERSION,
    clientId: i.clientId,
    browser: "unknown",
    browserSessionId: i.sessionId,
    trigger: i.trigger,
    capturedAt: i.now,
    buffered: i.buffered ?? false,
    closing: false,
    source: i.source,
    windows: [{ id: 1, order: 0, focused: i.focused, incognito: false }],
    tabs,
  };
}

/** Same content means the same snapshot; used to skip sending unchanged state between heartbeats. */
export function contentKey(s: SnapshotPush): string {
  return JSON.stringify(s.tabs.map((t) => [t.url, t.groupId, t.pinned, t.active]));
}
