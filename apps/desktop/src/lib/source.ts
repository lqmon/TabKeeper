// Sources beyond browsers: editors (VS Code and forks) and "This computer" (documents open in other
// apps). Their tabs are files, shown by name and folder instead of title and domain.
import { browserName } from "../features/recovery/message";

export type SourceKind = "browser" | "editor" | "apps";

export interface SourceLike {
  browser: string;
  sourceKind?: string | null;
  sourceName?: string | null;
}

export function kindOf(s: SourceLike): SourceKind {
  return s.sourceKind === "editor" || s.sourceKind === "apps" ? s.sourceKind : "browser";
}

/** "Chrome", "Visual Studio Code · api", "This Mac". */
export function sourceLabel(s: SourceLike): string {
  return s.sourceName || browserName(s.browser);
}

/** What one entry is called: tabs in a browser, files in an editor, documents on this computer. */
export function noun(kind: SourceKind, n: number): string {
  const word = kind === "editor" ? "file" : kind === "apps" ? "document" : "tab";
  return n === 1 ? `1 ${word}` : `${n} ${word}s`;
}

/** Editor windows write as `<install>-w<id>`; retention and pairing belong to the install. */
export function installOf(clientId: string): string {
  return clientId.replace(/-w[A-Za-z0-9_]+$/, "");
}

/** Addresses of files rather than web pages. */
export function isFileLike(url: string): boolean {
  return /^(file|vscode-remote|vscode-vfs|vscode-notebook):/i.test(url);
}

/** `file:///Users/me/api/src/main.rs` → { name: "main.rs", folder: "~/api/src" style path }. */
export function fileParts(url: string): { name: string; folder: string; path: string } {
  let path = url;
  try {
    const u = new URL(url);
    path = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1); // file:///C:/x on Windows
    if (u.protocol !== "file:" && u.host) path = `${decodeURIComponent(u.host)}:${path}`;
  } catch {
    // not a URL; show it as is
  }
  const parts = path.split(/[\\/]/);
  const name = parts.pop() || path;
  const folder = parts.join("/").replace(/^\/(Users|home)\/[^/]+/, "~");
  return { name, folder, path };
}
