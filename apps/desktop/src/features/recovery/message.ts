// Same wording as server::recovery::message in Rust (notification text); tested to match.
export function browserName(b: string): string {
  return ({ chrome: "Chrome", edge: "Edge", brave: "Brave", firefox: "Firefox", arc: "Arc", opera: "Opera", safari: "Safari" } as Record<string, string>)[b] ?? "Your browser";
}

export function recoveryMessage(browser: string, before: number, now: number, missing: number, suspect: number): string {
  const tabs = (n: number) => (n === 1 ? "1 tab" : `${n} tabs`);
  let out = `${browserName(browser)} reopened with ${tabs(now)}. You had ${before}.`;
  if (missing > 0) out += ` ${missing} ${missing === 1 ? "is" : "are"} missing.`;
  if (suspect > 0) out += ` ${suspect} ${suspect === 1 ? "is" : "are"} not loading.`;
  return out;
}

export function headline(missing: number): string {
  return missing === 1 ? "1 tab didn't come back" : `${missing} tabs didn't come back`;
}
