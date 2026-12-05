// Same wording as server::recovery::message_for in Rust (notification text); tested to match.
export function browserName(b: string): string {
  return ({ chrome: "Chrome", edge: "Edge", brave: "Brave", firefox: "Firefox", arc: "Arc", opera: "Opera", safari: "Safari" } as Record<string, string>)[b] ?? "Your browser";
}

type Kind = "browser" | "editor" | "apps";

export interface MessageSource {
  browser: string;
  sourceKind?: string | null;
  sourceName?: string | null;
}

function kind(s: MessageSource): Kind {
  return s.sourceKind === "editor" || s.sourceKind === "apps" ? s.sourceKind : "browser";
}

/** "Chrome reopened with 3 tabs…", "Visual Studio Code · api reopened with 2 files…", "This Mac restarted with 1 document open…". */
export function recoveryMessage(source: MessageSource | string, before: number, now: number, missing: number, suspect: number): string {
  const s = typeof source === "string" ? { browser: source } : source;
  const k = kind(s);
  const word = k === "editor" ? "file" : k === "apps" ? "document" : "tab";
  const count = (n: number) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);
  const name = s.sourceName || browserName(s.browser);
  let out = k === "apps" ? `${name} restarted with ${count(now)} open. You had ${before}.` : `${name} reopened with ${count(now)}. You had ${before}.`;
  if (missing > 0) out += ` ${missing} ${missing === 1 ? "is" : "are"} missing.`;
  if (suspect > 0) out += ` ${suspect} ${suspect === 1 ? "is" : "are"} not loading.`;
  return out;
}

export function headline(missing: number, source?: MessageSource): string {
  const k = source ? kind(source) : "browser";
  const word = k === "editor" ? "file" : k === "apps" ? "document" : "tab";
  return missing === 1 ? `1 ${word} didn't come back` : `${missing} ${word}s didn't come back`;
}
