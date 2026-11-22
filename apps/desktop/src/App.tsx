// Phase 1 UI: connection status, pairing code, and the latest snapshot. Phase 4 replaces this
// with the timeline, scrubber and recovery views.
import { useCallback, useEffect, useRef, useState } from "react";
import { backend, FLAG_BROKEN, FLAG_DISCARDED, type RecoveryView, type ServerEvent, type SnapshotWithTabs, type Status } from "./backend";
import { RecoveryBanner } from "./features/recovery/RecoveryBanner";
import { RecoverySheet } from "./features/recovery/RecoverySheet";
import { domainOf, groupByWindow, timeAgo } from "./lib";

// "Simulate bad restore" is for development: web mode and debug builds of the app.
const SHOW_SIMULATE = __WEB_MODE__ || import.meta.env.DEV;

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [latest, setLatest] = useState<SnapshotWithTabs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<RecoveryView | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const recoveryId = useRef<number | null>(null);
  useEffect(() => {
    recoveryId.current = recovery?.recovery.id ?? null;
  }, [recovery]);
  const [, setTick] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const [s, l, open] = await Promise.all([backend.getStatus(), backend.latestSnapshot(), backend.listRecoveries()]);
      setStatus(s);
      setLatest(l);
      setError(null);
      // Keep the recovery being worked on up to date, else pick up the newest open one.
      const id = recoveryId.current ?? open[0]?.id;
      if (id !== undefined) setRecovery(await backend.getRecovery(id));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    let unlisten: (() => void) | undefined;
    const onEvent = async (e: ServerEvent) => {
      if (e.type === "recoveryAvailable") {
        // Open straight into the recovery sheet; nothing is reopened until the user clicks.
        setRecovery(await backend.getRecovery(e.recoveryId));
        setSheetOpen(true);
      }
      await refresh();
    };
    void backend.onServerEvent((e) => void onEvent(e)).then((u) => (unlisten = u));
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

  const reopenFromBanner = async () => {
    if (!recovery) return;
    setSheetOpen(true);
  };

  const simulate = async () => {
    const v = await backend.simulateBadRestore();
    setRecovery(v);
    setSheetOpen(true);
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

      {recovery && recovery.recovery.status === "open" && !sheetOpen && (
        <RecoveryBanner view={recovery} onReview={() => setSheetOpen(true)} onReopen={() => void reopenFromBanner()} />
      )}
      {recovery && sheetOpen && (
        <RecoverySheet
          key={recovery.recovery.id}
          view={recovery}
          onChange={(v) => setRecovery(v)}
          onClose={() => {
            setSheetOpen(false);
            void refresh();
          }}
        />
      )}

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

      {SHOW_SIMULATE && (
        <p>
          <button onClick={() => void simulate()}>Simulate bad restore</button>{" "}
          <span className="muted">Development only: fakes a Chrome restart that lost 4 of 7 tabs. Nothing opens in a real browser.</span>
        </p>
      )}

      {status && (
        <footer className="muted">
          Data: <span className="mono">{status.dataDir}</span> · {(status.dbSizeBytes / 1024).toFixed(0)} KB
        </footer>
      )}
    </main>
  );
}
