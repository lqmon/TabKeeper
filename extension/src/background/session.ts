import { randomId } from "@tabkeeper/client";
import type { Store } from "../lib/store";

/**
 * Browser session id. storage.session is wiped when the browser fully restarts, so a missing id
 * means a new browser session. (It is also wiped on extension reload, which only looks like a
 * restart with nothing missing; see decisions.md D15.)
 */
export async function getSessionId(store: Store): Promise<{ id: string; isNew: boolean }> {
  const existing = await store.session.get("sessionId");
  if (existing) return { id: existing, isNew: false };
  const id = randomId("sess");
  await store.session.set("sessionId", id);
  return { id, isNew: true };
}

/** Per-install id, created once and kept in storage.local (decisions.md D6). */
export async function getClientId(store: Store): Promise<string> {
  const existing = await store.local.get("clientId");
  if (existing) return existing;
  const id = randomId("client");
  await store.local.set("clientId", id);
  return id;
}
