import * as Dialog from "@radix-ui/react-dialog";
import * as Switch from "@radix-ui/react-switch";
import { GitCompare, Pin, RotateCcw, StickyNote, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import { EmptyIllustration } from "../../components/Art";
import { CardSkeletons } from "../../components/Skeleton";
import { fmtFull, plural, timeAgo } from "../../lib/format";
import { kindOf, noun, sourceLabel } from "../../lib/source";
import { useApp, useVisible } from "../../store/app";
import { AppsStrip } from "../apps/AppsStrip";
import { TabCard } from "./TabCard";
import { TabGrid } from "./TabGrid";

export function Toggle({ checked, onChange, label, id, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; id?: string; disabled?: boolean }) {
  return (
    <Switch.Root
      id={id}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      aria-label={label}
      className="relative h-5 w-9 shrink-0 rounded-full bg-line/35 transition-colors data-[state=checked]:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Switch.Thumb className="block h-4 w-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
    </Switch.Root>
  );
}

function RestoreDialog({ open, onOpenChange }: { open: boolean; onOpenChange(v: boolean): void }) {
  const snapshot = useApp((s) => s.snapshot);
  const toast = useApp((s) => s.toast);
  const [openAnyway, setOpenAnyway] = useState(false);
  const [newWindow, setNewWindow] = useState(true);
  const [busy, setBusy] = useState(false);
  if (!snapshot) return null;
  const n = snapshot.tabs.length;
  const kind = kindOf(snapshot.snapshot);
  const go = async () => {
    setBusy(true);
    try {
      const out = await backend.restore({ what: "snapshot", snapshotId: snapshot.snapshot.id, openAnyway, newWindow: newWindow && kind === "browser" });
      toast({
        text: `${noun(kind, out.opened.length)} opened${out.skipped.length ? `, ${out.skipped.length} already open` : ""}${out.failed.length ? `, ${out.failed.length} failed` : ""}.`,
        tone: out.failed.length ? "warn" : "ok",
      });
      onOpenChange(false);
    } catch (e) {
      toast({ text: `Couldn't restore: ${String(e)}`, tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-well/85" />
        <Dialog.Content className="sheet fixed left-1/2 top-1/2 z-50 w-[min(440px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-xl p-6">
          <Dialog.Title className="wide text-xl font-bold">Restore {noun(kind, n)}?</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            From {fmtFull(snapshot.snapshot.createdAt)} in {sourceLabel(snapshot.snapshot)}.
          </Dialog.Description>
          <div className="mt-5 space-y-3 text-sm">
            <label className="flex items-center justify-between gap-4">
              <span>
                Skip {kind === "browser" ? "tabs" : "files"} that are already open
                <span className="block text-xs text-faint">Turn off to open everything again, even duplicates.</span>
              </span>
              <Toggle checked={!openAnyway} onChange={(v) => setOpenAnyway(!v)} label="Skip tabs that are already open" />
            </label>
            {kind === "browser" && <label className="flex items-center justify-between gap-4">
              <span>
                Open in new windows
                <span className="block text-xs text-faint">Keeps the original window grouping. Needs the extension connected.</span>
              </span>
              <Toggle checked={newWindow} onChange={setNewWindow} label="Open in new windows" />
            </label>}
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close className="btn">Cancel</Dialog.Close>
            <button className="btn btn-primary" onClick={() => void go()} disabled={busy}>
              <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? "Opening…" : `Restore ${n}`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NoteField() {
  const snap = useApp((s) => s.snapshot?.snapshot);
  const setNote = useApp((s) => s.setNote);
  const [value, setValue] = useState(snap?.note ?? "");
  useEffect(() => setValue(snap?.note ?? ""), [snap?.id, snap?.note]);
  if (!snap) return null;
  const commit = () => value.trim() !== (snap.note ?? "") && void setNote(snap.id, value);
  return (
    <label className="group flex min-w-0 items-center -ml-2 gap-2 rounded-md px-2 py-1 text-sm text-muted focus-within:bg-line/[0.07] hover:bg-line/[0.07]">
      <StickyNote className="h-4 w-4 shrink-0 text-faint" aria-hidden />
      <span className="sr-only">Note for this snapshot</span>
      <input
        id="snapshot-note"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setValue(snap.note ?? "");
        }}
        placeholder="Add a note…"
        className="w-full min-w-0 bg-transparent text-fg placeholder:text-faint focus:outline-none"
      />
    </label>
  );
}

export function TimelineView() {
  const snapshot = useApp((s) => s.snapshot);
  const loading = useApp((s) => s.snapshotLoading);
  const entries = useVisible();
  const togglePin = useApp((s) => s.togglePin);
  const del = useApp((s) => s.deleteSnapshot);
  const openCompare = useApp((s) => s.openCompare);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);

  if (!entries.length) {
    return (
      <div className="grid h-full place-items-center p-10 text-center">
        <div>
          <EmptyIllustration className="mx-auto w-64" />
          <h2 className="mt-4 text-lg font-semibold">No snapshots yet</h2>
          <p className="mt-1 max-w-sm text-sm text-muted">Connect a browser or an editor in Settings. Tabs show up here within a couple of seconds, and documents from other apps within a minute.</p>
        </div>
      </div>
    );
  }

  const s = snapshot?.snapshot;
  const newest = entries[entries.length - 1];
  return (
    <div ref={scrollRef} className="h-full overflow-y-auto px-6 pb-8 pt-5" id="main-scroll">
      {s && (
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="wide text-[26px] font-bold leading-tight text-accent">{fmtFull(s.createdAt)}</h1>
            <p className="nums mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted">
              <span>
                {sourceLabel(s)}, {kindOf(s) === "browser" ? `${plural(s.tabCount, "tab")} in ${plural(s.windowCount, "window")}` : noun(kindOf(s), s.tabCount)}
              </span>
              {s.id === newest?.id ? <span className="font-medium text-restored">Open now</span> : <span className="text-faint">last seen {timeAgo(s.lastSeenAt)}</span>}
              {s.isPreClose && <span className="font-medium text-missing">Last one before a restart</span>}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button className={`btn btn-ghost ${s.isPinned ? "text-accent" : ""}`} onClick={() => void togglePin(s.id)} aria-pressed={s.isPinned}>
              <Pin className={`h-4 w-4 ${s.isPinned ? "fill-accent" : ""}`} aria-hidden /> {s.isPinned ? "Pinned" : "Pin"}
            </button>
            {newest && newest.id !== s.id && (
              <button className="btn btn-ghost" onClick={() => openCompare(s.id, newest.id)}>
                <GitCompare className="h-4 w-4" aria-hidden /> Compare with now
              </button>
            )}
            <button className="btn btn-ghost" onClick={() => del(s.id)} aria-label="Delete this snapshot">
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
            <button className="btn btn-primary" data-restore onClick={() => setRestoreOpen(true)}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Restore…
            </button>
          </div>
          <div className="w-full max-w-xl">
            <NoteField />
          </div>
        </header>
      )}
      {loading && !snapshot ? (
        <CardSkeletons />
      ) : snapshot ? (
        <>
          <TabGrid tabs={snapshot.tabs} scrollRef={scrollRef} kind={kindOf(snapshot.snapshot)} renderCard={(t) => <TabCard tab={t} />} />
          {useApp.getState().settings?.trackApps !== false && <AppsStrip snapshotId={snapshot.snapshot.id} />}
        </>
      ) : null}
      <RestoreDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
    </div>
  );
}
