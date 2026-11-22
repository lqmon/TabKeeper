// The recovery sheet (functional version; Phase 4 adds the ghost-card animation and styling).
// Nothing opens without a click on "Bring them back" or a per-tab "Reopen".
import { useState } from "react";
import { backend, type RecoveryView, type RestoreOutcome, type TabRow } from "../../backend";
import { domainOf } from "../../lib";
import { headline, recoveryMessage } from "./message";

interface Props {
  view: RecoveryView;
  onChange(v: RecoveryView | null): void;
  onClose(): void;
}

export function RecoverySheet({ view, onChange, onClose }: Props) {
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(view.missing.map((t) => t.id)));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RestoreOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = view.recovery.id;

  const refresh = async () => onChange(await backend.getRecovery(id));

  const bringBack = async (tabIds?: number[]) => {
    setBusy(true);
    setError(null);
    try {
      const out = await backend.restore({ what: "missing", recoveryId: id, tabIds });
      setOutcome(out);
      // Give the extension a moment to report the new tabs, then recompute.
      setTimeout(() => void refresh(), 1500);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const alreadyHave = async (t: TabRow) => onChange(await backend.dismissMissing(id, t.id));
  const dismiss = async () => {
    await backend.dismissRecovery(id);
    onClose();
  };

  const opened = new Set(outcome?.opened ?? []);
  const failed = new Map((outcome?.failed ?? []).map((f) => [f.tabId, f.error]));
  const done = view.missing.length === 0 && view.suspect.length === 0;

  return (
    <div className="sheet-backdrop" role="presentation">
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby="recovery-title">
        <header>
          <h2 id="recovery-title">{done ? "All back" : headline(view.missing.length)}</h2>
          <p className="muted">
            {done
              ? `All ${view.baseline.tabCount} tabs from before the restart are open again.`
              : recoveryMessage(view.recovery.browser, view.baseline.tabCount, view.current.tabCount, view.missing.length, view.suspect.length)}
          </p>
        </header>

        {view.missing.length > 0 && (
          <ul className="ghosts" aria-label="Missing tabs">
            {view.missing.map((t) => (
              <li key={t.id} className={`ghost ${opened.has(t.id) ? "restored" : ""}`}>
                {choosing && (
                  <input
                    type="checkbox"
                    aria-label={`Include ${t.title || t.url}`}
                    checked={picked.has(t.id)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(t.id);
                      else next.delete(t.id);
                      setPicked(next);
                    }}
                  />
                )}
                <span className="title">{t.title || t.url}</span>
                <span className="mono muted">{domainOf(t.url)}</span>
                {t.isPinnedTab && <span className="chip">pinned</span>}
                {t.groupTitle && <span className="chip">{t.groupTitle}</span>}
                {failed.has(t.id) && <span className="chip warn" title={failed.get(t.id)}>failed</span>}
                <button className="link" onClick={() => void bringBack([t.id])} disabled={busy}>Reopen</button>
                <button className="link" onClick={() => void alreadyHave(t)} disabled={busy}>I already have this</button>
              </li>
            ))}
          </ul>
        )}

        {view.suspect.length > 0 && (
          <>
            <h3>Open but not loading</h3>
            <ul className="ghosts" aria-label="Tabs that are open but broken">
              {view.suspect.map((t) => (
                <li key={t.id} className="ghost suspect">
                  <span className="chip warn">broken</span>
                  <span className="title">{t.title || t.url}</span>
                  <span className="mono muted">{domainOf(t.url)}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {outcome && (
          <p role="status" className={outcome.failed.length ? "warn" : "ok"}>
            {outcome.opened.length} reopened
            {outcome.via === "system" && " by your system (the extension was not connected, so windows and groups were not restored)"}
            {outcome.failed.length > 0 && `, ${outcome.failed.length} failed. They stay in the list so you can try again.`}
          </p>
        )}
        {error && <p role="alert" className="error">{error}</p>}

        <footer>
          {!done && view.missing.length > 0 && (
            choosing ? (
              <button className="primary" disabled={busy || picked.size === 0} onClick={() => void bringBack([...picked])}>
                Reopen {picked.size} selected
              </button>
            ) : (
              <button className="primary" disabled={busy} onClick={() => void bringBack()} autoFocus>
                {busy ? "Opening…" : "Bring them back"}
              </button>
            )
          )}
          {!done && view.missing.length > 1 && !choosing && <button onClick={() => setChoosing(true)}>Choose which</button>}
          <button onClick={done ? onClose : () => void dismiss()}>{done ? "Close" : "Dismiss"}</button>
        </footer>
      </section>
    </div>
  );
}
