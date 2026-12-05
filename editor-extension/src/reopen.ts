// Reopens editor tabs on the app's request. Only URIs this extension would have recorded are
// opened (the app's database can hold imported data), each as a normal (non-preview) editor in its
// original column, without stealing focus from the first one.
import type { OpenResult, ReopenTab } from "@tabkeeper/shared";
import { isReopenable } from "./model";

export interface EditorApi {
  open(uri: string, column: number | undefined, pinned: boolean): Promise<void>;
}

/** The reopen command carries no column, so tabs open in the active column, in the order given. */
export async function reopenEditors(api: EditorApi, tabs: ReopenTab[]): Promise<OpenResult[]> {
  const results: OpenResult[] = [];
  for (const t of tabs) {
    if (!isReopenable(t.url)) {
      results.push({ url: t.url, ok: false, error: "This kind of editor tab is not reopened." });
      continue;
    }
    try {
      await api.open(t.url, undefined, t.pinned);
      results.push({ url: t.url, ok: true });
    } catch (e) {
      results.push({ url: t.url, ok: false, error: e instanceof Error ? e.message : "could not open" });
    }
  }
  return results;
}
