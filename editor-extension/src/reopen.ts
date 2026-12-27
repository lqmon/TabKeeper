// Puts a window back as the app recorded it: the split, each file in its column and place, pinned
// tabs, the cursor and scroll position, and the file that was in front. Only URIs this extension
// would have recorded are opened (the app's database can hold imported data).
import type { OpenResult, Position, ReopenTab } from "@tabkeeper/shared";
import { isReopenable, parseView } from "./model";

export interface OpenGroup {
  column: number;
  active: boolean;
  tabs: { uri?: string; active: boolean }[];
}

/** The parts of VS Code this needs; `extension.ts` implements it. */
export interface EditorApi {
  groups(): OpenGroup[];
  setLayout(layout: unknown): Promise<void>;
  /** Opens in `column` and makes it the active editor there. */
  open(uri: string, column: number | undefined, position: Position | undefined): Promise<void>;
  /** Both act on the editor `open` just showed. */
  pin(): Promise<void>;
  moveTo(index: number): Promise<void>;
  focusColumn(column: number): Promise<void>;
}

export async function reopenEditors(api: EditorApi, tabs: ReopenTab[], view?: string | null): Promise<OpenResult[]> {
  const results: OpenResult[] = tabs.map((t) => ({ url: t.url, ok: false, error: "This kind of editor tab is not reopened." }));
  const wanted = tabs.map((t, i) => ({ t, i })).filter(({ t }) => isReopenable(t.url));
  if (!wanted.length) return results;

  const before = api.groups();
  const wasEmpty = before.every((g) => g.tabs.length === 0);
  const saved = parseView(view);
  // Only ever adds columns: a smaller saved split would merge columns that are in use now.
  if (saved.layout && saved.columns > before.length) await api.setLayout(saved.layout).catch(() => undefined);

  // The app sends files in no particular column order; the results must keep the app's order.
  wanted.sort((a, b) => (a.t.column ?? 0) - (b.t.column ?? 0) || (a.t.index ?? a.i) - (b.t.index ?? b.i));
  for (const { t, i } of wanted) {
    try {
      const column = t.column ?? undefined;
      await api.open(t.url, column, t.position ?? undefined);
      results[i] = { url: t.url, ok: true };
      // The file is back; a tab in the wrong place or without its pin isn't a failure.
      if (column !== undefined) {
        if (t.index !== undefined && t.index !== null) await api.moveTo(t.index).catch(() => undefined);
        if (t.pinned) await api.pin().catch(() => undefined);
      }
    } catch (e) {
      results[i] = { url: t.url, ok: false, error: e instanceof Error ? e.message : "could not open" };
    }
  }

  // Bring the right file to the front of each column: the one that was, or the one that is now.
  const columns = new Set(wanted.map(({ t }) => t.column).filter((c): c is number => typeof c === "number"));
  for (const column of columns) {
    const was = wanted.find(({ t, i }) => t.column === column && t.active && results[i]!.ok)?.t;
    const now = before.find((g) => g.column === column)?.tabs.find((x) => x.active)?.uri;
    const front = was?.url ?? now;
    if (front && isReopenable(front)) await api.open(front, column, was?.position ?? undefined).catch(() => undefined);
  }
  const focus = wasEmpty ? saved.focused : before.find((g) => g.active)?.column;
  if (columns.size && focus) await api.focusColumn(focus).catch(() => undefined);
  return results;
}
