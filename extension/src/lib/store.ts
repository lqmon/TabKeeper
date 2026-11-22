// Typed access to extension storage. MV3 service workers are killed at any time, so anything that
// must outlive one event lives here, never in module variables.
//
// local:   survives browser restarts (pairing token, client id, settings, last result)
// session: cleared when the browser fully restarts; that is how a new browser session is detected

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export type ConnectionState = "paired" | "app_not_running" | "needs_pairing";

export interface LastResult {
  at: number;
  state: ConnectionState;
  tabCount: number;
  error?: string;
}

interface LocalSchema {
  clientId: string;
  token: string;
  cachedPort: number;
  paused: boolean;
  lastResult: LastResult;
  includeInternalPages: boolean;
  includePrivateWindows: boolean;
}

interface SessionSchema {
  sessionId: string;
}

function typed<S>(area: StorageArea) {
  return {
    async get<K extends keyof S & string>(key: K): Promise<S[K] | undefined> {
      return (await area.get(key))[key] as S[K] | undefined;
    },
    async set<K extends keyof S & string>(key: K, value: S[K] | undefined): Promise<void> {
      if (value === undefined) await area.remove(key);
      else await area.set({ [key]: value });
    },
  };
}

export function makeStore(local: StorageArea, session: StorageArea) {
  return { local: typed<LocalSchema>(local), session: typed<SessionSchema>(session) };
}

export type Store = ReturnType<typeof makeStore>;

/** In-memory StorageArea for tests. */
export function memoryArea(): StorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(key) {
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data[k] = structuredClone(v);
    },
    async remove(key) {
      delete data[key];
    },
  };
}
