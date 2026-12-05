// The recovery moment. Opens straight into a focused sheet: a big count, the missing tabs as ghost
// cards arriving in a staggered cascade, one primary "Bring them back" and a secondary "Choose
// which". On success a ring draws itself and the cards solidify. Nothing opens without a click.
// This is the one sequence allowed to run longer than 600 ms.
import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleCheck, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { backend, type RecoveryView, type RestoreOutcome } from "../../backend";
import { plural } from "../../lib/format";
import { useMotionSafe } from "../../lib/motion";
import { useApp } from "../../store/app";
import { AppsStrip } from "../apps/AppsStrip";
import { RewindCard } from "../compare/RewindCard";
import { headline, recoveryMessage } from "./message";

function Ring({ reduce }: { reduce: boolean }) {
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
      <circle cx="36" cy="36" r="30" fill="none" stroke="rgb(var(--restored))" strokeOpacity="0.18" strokeWidth="5" />
      <motion.circle
        cx="36"
        cy="36"
        r="30"
        fill="none"
        stroke="rgb(var(--restored))"
        strokeWidth="5"
        strokeLinecap="round"
        transform="rotate(-90 36 36)"
        pathLength={1}
        strokeDasharray="1 1"
        initial={{ strokeDashoffset: reduce ? 0 : 1 }}
        animate={{ strokeDashoffset: 0 }}
        transition={{ duration: reduce ? 0 : 0.7, ease: [0.4, 0, 0.2, 1] }}
      />
      <motion.path
        d="M24 37 l8 8 l16 -18"
        fill="none"
        stroke="rgb(var(--restored))"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray="1 1"
        initial={{ strokeDashoffset: reduce ? 0 : 1 }}
        animate={{ strokeDashoffset: 0 }}
        transition={{ duration: reduce ? 0 : 0.35, delay: reduce ? 0 : 0.6 }}
      />
    </svg>
  );
}

export function RecoverySheet() {
  const view = useApp((s) => s.recovery);
  const open = useApp((s) => s.recoveryOpen);
  const setRecovery = useApp((s) => s.setRecovery);
  const close = useApp((s) => s.closeRecovery);
  const loadFavicons = useApp((s) => s.loadFavicons);
  const { reduce } = useMotionSafe();
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RestoreOutcome | null>(null);
  // Tabs shown in this sheet: the missing list when it opened, so reopened ones stay visible
  // (as restored cards) instead of vanishing when the live comparison updates.
  const [shown, setShown] = useState<RecoveryView["missing"]>([]);
  const id = view?.recovery.id;

  useEffect(() => {
    if (!view) return;
    setShown(view.missing);
    setPicked(new Set(view.missing.map((t) => t.id)));
    setOutcome(null);
    setChoosing(false);
    void loadFavicons([...view.missing, ...view.suspect].map((t) => t.faviconId));
    // Only when a different recovery is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!view) return null;
  const opened = new Set(outcome?.opened ?? []);
  const failed = new Map((outcome?.failed ?? []).map((f) => [f.tabId, f.error]));
  const stillMissing = new Set(view.missing.map((t) => t.id));
  const allBack = shown.length > 0 && shown.every((t) => opened.has(t.id) || !stillMissing.has(t.id));
  const remaining = shown.filter((t) => stillMissing.has(t.id) && !opened.has(t.id));

  const bringBack = async (tabIds?: number[]) => {
    setBusy(true);
    try {
      const out = await backend.restore({ what: "missing", recoveryId: view.recovery.id, tabIds });
      setOutcome((prev) => ({
        ...out,
        opened: [...(prev?.opened ?? []), ...out.opened],
        failed: out.failed,
      }));
      setChoosing(false);
      setTimeout(() => void backend.getRecovery(view.recovery.id).then(setRecovery), 1200);
    } finally {
      setBusy(false);
    }
  };
  const alreadyHave = async (tabId: number) => {
    const v = await backend.dismissMissing(view.recovery.id, tabId);
    setRecovery(v);
    setShown((s) => s.filter((t) => t.id !== tabId));
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <motion.div className="fixed inset-0 z-40 bg-bg/70 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} />
        </Dialog.Overlay>
        <Dialog.Content
          className="glass fixed left-1/2 top-1/2 z-50 flex max-h-[88vh] w-[min(860px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[22px] p-0 outline-none"
          aria-describedby="recovery-desc"
        >
          <div className="flex items-start gap-5 px-8 pb-5 pt-8">
            <AnimatePresence mode="wait" initial={false}>
              {allBack ? (
                <motion.div key="ring" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <Ring reduce={reduce} />
                </motion.div>
              ) : (
                <motion.div
                  key="count"
                  className="nums grid h-[72px] min-w-[72px] place-items-center rounded-2xl bg-missing/10 px-3 text-4xl font-semibold text-missing"
                  initial={reduce ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 420, damping: 22 }}
                  aria-hidden
                >
                  {remaining.length}
                </motion.div>
              )}
            </AnimatePresence>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-3xl font-semibold tracking-tight">
                {allBack ? "Everything's back" : remaining.length === 0 ? "Nothing missing" : headline(remaining.length, view.baseline)}
              </Dialog.Title>
              <Dialog.Description id="recovery-desc" className="mt-1.5 text-[15px] text-muted">
                {allBack
                  ? `${plural(opened.size, "tab")} reopened${outcome?.via === "system" ? " by your system. The extension wasn't connected, so windows and tab groups weren't recreated." : " in the same windows."}`
                  : recoveryMessage(view.baseline, view.baseline.tabCount, view.current.tabCount, view.missing.length, view.suspect.length)}
              </Dialog.Description>
            </div>
            <Dialog.Close className="btn btn-ghost -mr-2 -mt-2 px-2" aria-label="Close">
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-2">
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3" aria-label="Missing tabs">
              {shown.map((t, i) => {
                const state = opened.has(t.id) || !stillMissing.has(t.id) ? "restored" : "ghost";
                return (
                  <motion.li
                    key={t.id}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18, rotate: -1.5 }}
                    animate={{ opacity: 1, y: 0, rotate: 0 }}
                    transition={reduce ? { duration: 0.2 } : { type: "spring", stiffness: 380, damping: 26, delay: 0.12 + i * 0.07 }}
                    className="relative"
                  >
                    {choosing && state === "ghost" && (
                      <input
                        type="checkbox"
                        className="absolute right-2 top-2 z-10 h-4 w-4 accent-[rgb(var(--accent-strong))]"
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
                    <RewindCard tab={t} state={state} onReopen={() => void bringBack([t.id])} />
                    {state === "ghost" && (
                      <div className="mt-1 flex justify-between px-1 text-xs">
                        <button className="text-accent hover:underline" onClick={() => void bringBack([t.id])} disabled={busy}>
                          Reopen
                        </button>
                        <button className="text-faint hover:text-fg hover:underline" onClick={() => void alreadyHave(t.id)}>
                          I already have this
                        </button>
                      </div>
                    )}
                    {failed.has(t.id) && <p className="mt-1 px-1 text-xs text-missing">Couldn't open: {failed.get(t.id)}</p>}
                  </motion.li>
                );
              })}
            </ul>

            <AppsStrip snapshotId={view.baseline.id} onlyMissing />

            {view.suspect.length > 0 && (
              <section className="mt-6">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-suspect">
                  <TriangleAlert className="h-4 w-4" aria-hidden /> Open but not loading
                </h3>
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3" aria-label="Tabs that are open but broken">
                  {view.suspect.map((t) => (
                    <li key={t.id}>
                      <RewindCard tab={t} state="solid" />
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-faint">These tabs came back but show an error page. Reload them in the browser.</p>
              </section>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line/[0.08] px-8 py-5">
            {allBack || remaining.length === 0 ? (
              <button className="btn btn-primary px-5 py-2.5 text-[15px]" onClick={close} autoFocus>
                <Check className="h-4 w-4" aria-hidden /> Done
              </button>
            ) : choosing ? (
              <>
                <button className="btn btn-primary px-5 py-2.5 text-[15px]" disabled={busy || picked.size === 0} onClick={() => void bringBack([...picked].filter((x) => stillMissing.has(x)))}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> Reopen {picked.size} selected
                </button>
                <button className="btn btn-ghost" onClick={() => setChoosing(false)}>Back</button>
              </>
            ) : (
              <>
                <button className="btn btn-primary px-5 py-2.5 text-[15px]" disabled={busy} onClick={() => void bringBack()} autoFocus>
                  <RotateCcw className={`h-4 w-4 ${busy && !reduce ? "animate-spin" : ""}`} aria-hidden /> {busy ? "Bringing them back…" : "Bring them back"}
                </button>
                {remaining.length > 1 && <button className="btn" onClick={() => setChoosing(true)}>Choose which</button>}
              </>
            )}
            <span className="flex-1" />
            {outcome && outcome.failed.length > 0 && (
              <span className="text-sm text-missing" role="status">
                {plural(outcome.failed.length, "tab")} failed and stay in the list.
              </span>
            )}
            {outcome && outcome.failed.length === 0 && !allBack && (
              <span className="flex items-center gap-1.5 text-sm text-restored" role="status">
                <CircleCheck className="h-4 w-4" aria-hidden /> {plural(opened.size, "tab")} back
              </span>
            )}
            {!allBack && remaining.length > 0 && (
              <button className="btn btn-ghost text-muted" onClick={close}>
                Not now
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
