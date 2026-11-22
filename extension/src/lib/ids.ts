/** URL-safe random id, matches the protocol's `^[A-Za-z0-9_-]{8,64}$`. */
export function randomId(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return prefix + "-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
