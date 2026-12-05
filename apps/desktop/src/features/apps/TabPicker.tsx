// "Open old tabs": opened from the notification shown after launching a browser from a snapshot's
// apps. Lists that browser's tabs from the snapshot, all ticked, and opens only the ticked ones.
import * as Dialog from "@radix-ui/react-dialog";
import { RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { backend, type SnapshotWithTabs } from "../../backend";
import { Favicon } from "../../components/Favicon";
import { domainOf, fmtFull, groupByWindow, plural } from "../../lib/format";
import { useApp } from "../../store/app";

export function TabPicker() {
  const picker = useApp((s) => s.tabPicker);
  const setPicker = useApp((s) => s.setTabPicker);
  const toast = useApp((s) => s.toast);
  const loadFavicons = useApp((s) => s.loadFavicons);
  const [snap, setSnap] = useState<SnapshotWithTabs | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSnap(null);
    if (!picker) return;
    let live = true;
    void backend.getSnapshot(picker.snapshotId).then((s) => {
      if (!live || !s) return;
      setSnap(s);
      setPicked(new Set(s.tabs.map((t) => t.id)));
      void loadFavicons(s.tabs.map((t) => t.faviconId));
    });
    return () => {
      live = false;
    };
  }, [picker, loadFavicons]);

  if (!picker) return null;
  const close = () => setPicker(null);
  const tabs = snap?.tabs ?? [];
  const windows = groupByWindow(tabs);
  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPicked(next);
  };

  const open = async () => {
    if (!snap || picked.size === 0) return;
    setBusy(true);
    try {
      const out = await backend.restore({ what: "tabs", snapshotId: snap.snapshot.id, tabIds: [...picked], newWindow: true });
      toast({
        text: `${plural(out.opened.length, "tab")} opened in ${picker.appName}${out.failed.length ? `, ${out.failed.length} failed` : ""}.`,
        tone: out.failed.length ? "warn" : "ok",
      });
      close();
    } catch (e) {
      toast({ text: `Couldn't open the tabs: ${String(e)}`, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content className="glass fixed left-1/2 top-1/2 z-50 flex max-h-[84vh] w-[min(560px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-panel outline-none">
          <div className="flex items-start justify-between gap-4 px-6 pb-3 pt-6">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold">Open {picker.appName}'s old tabs</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                {snap ? `${plural(tabs.length, "tab")} from ${fmtFull(snap.snapshot.createdAt)}. Untick the ones you don't want.` : "Loading…"}
              </Dialog.Description>
            </div>
            <Dialog.Close className="btn btn-ghost -mr-2 -mt-1 px-2" aria-label="Close">
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>

          {snap && (
            <div className="flex items-center gap-3 px-6 pb-2 text-xs">
              <button className="text-accent hover:underline" onClick={() => toggle(tabs.map((t) => t.id), true)}>
                Select all
              </button>
              <button className="text-accent hover:underline" onClick={() => setPicked(new Set())}>
                Select none
              </button>
              <span className="nums ml-auto text-faint">{picked.size} selected</span>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2" role="group" aria-label="Tabs to open">
            {windows.map((w, wi) => {
              const ids = w.tabs.map((t) => t.id);
              const all = ids.every((id) => picked.has(id));
              return (
                <section key={w.windowOrder} className="mb-2">
                  {windows.length > 1 && (
                    <label className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium uppercase tracking-wider text-faint">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--accent-strong))]" checked={all} onChange={(e) => toggle(ids, e.target.checked)} />
                      Window {wi + 1} · {plural(w.tabs.length, "tab")}
                    </label>
                  )}
                  <ul>
                    {w.tabs.map((t) => (
                      <li key={t.id}>
                        <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-line/5">
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0 accent-[rgb(var(--accent-strong))]"
                            checked={picked.has(t.id)}
                            onChange={(e) => toggle([t.id], e.target.checked)}
                          />
                          <Favicon faviconId={t.faviconId} url={t.url} size={18} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-fg">{t.title || t.url}</span>
                            <span className="block truncate text-xs text-faint">{domainOf(t.url)}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 border-t border-line/10 px-6 py-4">
            <Dialog.Close className="btn">Not now</Dialog.Close>
            <button className="btn btn-primary" onClick={() => void open()} disabled={busy || picked.size === 0}>
              <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? "Opening…" : `Open ${plural(picked.size, "tab")}`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
