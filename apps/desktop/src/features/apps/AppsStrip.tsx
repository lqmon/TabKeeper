// Apps that were running when a snapshot was taken, compared with what runs now. "Launch" starts
// the app again; it does not reopen its documents or windows, and the UI says so. A browser is the
// exception: when its tabs are on record, a notification offers to open them (see TabPicker).
import { AppWindow, Check, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { appKey, backend, type AppEntry, type RunningApp } from "../../backend";
import { browserKeyOf, browserSnapshotFor } from "../../lib/browsers";
import { fmtTime, plural } from "../../lib/format";
import { glyphFor } from "../../lib/glyph";
import { useApp } from "../../store/app";

export function AppsStrip({ snapshotId, onlyMissing = false }: { snapshotId: number; onlyMissing?: boolean }) {
  const toast = useApp((s) => s.toast);
  const [apps, setApps] = useState<AppEntry[] | null>(null);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [launched, setLaunched] = useState<Set<number>>(new Set());

  useEffect(() => {
    let live = true;
    void Promise.all([backend.snapshotApps(snapshotId), backend.runningApps()]).then(([a, r]: [AppEntry[], RunningApp[]]) => {
      if (!live) return;
      setApps(a);
      setRunning(new Set(r.map(appKey)));
      setLaunched(new Set());
    });
    return () => {
      live = false;
    };
  }, [snapshotId]);

  if (!apps || apps.length === 0) return null;
  const shown = onlyMissing ? apps.filter((a) => !running.has(appKey(a))) : apps;
  if (shown.length === 0) return null;

  /** After a browser starts: a notification that opens the tab picker for its old tabs. */
  const offerTabs = (a: AppEntry) => {
    const key = browserKeyOf(a);
    if (!key) return;
    const { timeline, setTabPicker } = useApp.getState();
    const at = timeline.find((e) => e.id === snapshotId)?.lastSeenAt ?? Date.now();
    const snap = browserSnapshotFor(timeline, key, at);
    if (!snap) return;
    toast(
      {
        text: `${a.displayName} started. It had ${plural(snap.tabCount, "tab")} open at ${fmtTime(snap.createdAt)}. Open them again?`,
        action: { label: "Choose tabs…", run: () => setTabPicker({ snapshotId: snap.id, appName: a.displayName }) },
      },
      20_000,
    );
  };

  const launch = async (a: AppEntry) => {
    try {
      await backend.launchApp(a.id);
      setLaunched((s) => new Set([...s, a.id]));
      offerTabs(a);
    } catch (e) {
      toast({ text: `Couldn't start ${a.displayName}: ${String(e)}`, tone: "error" });
    }
  };

  return (
    <section className="mt-6" aria-labelledby={`apps-${snapshotId}`}>
      <h3 id={`apps-${snapshotId}`} className="flex items-center gap-2 text-sm font-semibold">
        <AppWindow className="h-4 w-4 text-accent" aria-hidden /> {onlyMissing ? "Apps that were open and aren't running now" : "Apps running then"}
      </h3>
      <p className="mb-3 mt-0.5 text-xs text-faint">Launch starts the app again. It does not reopen its documents or windows; for a browser, TabKeeper offers to open its old tabs.</p>
      <ul className="flex flex-wrap gap-2">
        {shown.map((a) => {
          const isRunning = running.has(appKey(a)) || launched.has(a.id);
          const g = glyphFor(a.displayName);
          return (
            <li key={a.id} className="flex items-center gap-2 rounded-xl border border-line/10 bg-elev/70 py-1.5 pl-2 pr-1.5 text-sm shadow-card">
              <span aria-hidden className="grid h-5 w-5 place-items-center rounded-md text-[11px] font-semibold text-white" style={{ background: g.color }}>
                {g.letter}
              </span>
              <span className="text-fg">{a.displayName}</span>
              {isRunning ? (
                <span className="chip border-restored/40 bg-restored/10 text-restored">
                  <Check className="h-3 w-3" aria-hidden /> {launched.has(a.id) ? "started" : "running"}
                </span>
              ) : (
                <button className="chip border-accent/40 bg-accent/10 text-accent hover:bg-accent/20" onClick={() => void launch(a)} aria-label={`Launch ${a.displayName}`}>
                  <Play className="h-3 w-3" aria-hidden /> Launch
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
