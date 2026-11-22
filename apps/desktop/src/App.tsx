// Phase 1 UI: connection status, pairing code, and the latest snapshot. Phase 4 replaces this
// with the timeline, scrubber and recovery views.
import { useCallback, useEffect, useState } from "react";
import { backend, FLAG_BROKEN, FLAG_DISCARDED, type SnapshotWithTabs, type Status } from "./backend";
import { domainOf, groupByWindow, timeAgo } from "./lib";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [latest, setLatest] = useState<SnapshotWithTabs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([backend.getStatus(), backend.latestSnapshot()]);
      setStatus(s);
      setLatest(l);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    let unlisten: (() => void) | undefined;
    void backend.onServerEvent(() => void refresh()).then((u) => (unlisten = u));
    // Re-render every few seconds so relative times and the pairing countdown stay current.
    const t = setInterval(() => setTick((n) => n + 1), 5000);
    return () => {
      unlisten?.();
      clearInterval(t);
    };
  }, [refresh]);

  const togglePause = async () => {
    if (!status) return;
    await backend.setPaused(!status.paused);
    await refresh();
  };

  const newCode = async () => {
    await backend.rotatePairingCode();
    await refresh();
  };

  return (
    <main className="app">
      <header className="header">
        <h1>TabKeeper</h1>
        {status && (
          <div className="status" role="status">
            <span className={`dot ${status.clients.length ? "ok" : "off"}`} aria-hidden />
            {status.clients.length ? `${status.clients.length} browser${status.clients.length > 1 ? "s" : ""} paired` : "No browser paired"}
            <span className="muted mono">port {status.port || "…"}</span>
            <button onClick={togglePause} aria-pressed={status.paused}>
              {status.paused ? "Resume tracking" : "Pause tracking"}
            </button>
          </div>
        )}
      </header>

      {error && <p className="error">Backend error: {error}</p>}

      {status && (
        <section className="pairing" aria-label="Pairing">
          <div>
            <div className="label">Pairing code</div>
            <div className="code mono" data-testid="pairing-code">{status.pairing.code}</div>
            <div className="muted">
              Enter this in the TabKeeper extension popup. Expires in {Math.ceil(status.pairing.expiresInSecs / 60)} min.
            </div>
          </div>
          <button onClick={newCode}>New code</button>
        </section>
      )}

      <section aria-label="Latest snapshot">
        {!latest ? (
          <p className="muted">No snapshots yet. Pair the extension and open a few tabs.</p>
        ) : (
          <>
            <h2>
              Latest snapshot <span className="muted">· {latest.snapshot.browser} ·{" "}
              <span className="mono">{latest.snapshot.tabCount}</span> tabs · seen {timeAgo(latest.snapshot.lastSeenAt)}</span>
            </h2>
            {groupByWindow(latest.tabs).map((w) => (
              <div key={w.windowOrder} className="window">
                <div className="label">Window {w.windowOrder + 1}</div>
                <ul>
                  {w.tabs.map((t) => (
                    <li key={t.id} className={t.isActive ? "active" : undefined}>
                      <span className="title">{t.title || t.url}</span>
                      <span className="mono muted">{domainOf(t.url)}</span>
                      {t.isPinnedTab && <span className="chip">pinned</span>}
                      {(t.flags & FLAG_BROKEN) !== 0 && <span className="chip warn">broken</span>}
                      {(t.flags & FLAG_DISCARDED) !== 0 && <span className="chip">discarded</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}
      </section>

      {status && (
        <footer className="muted">
          Data: <span className="mono">{status.dataDir}</span> · {(status.dbSizeBytes / 1024).toFixed(0)} KB
        </footer>
      )}
    </main>
  );
}
