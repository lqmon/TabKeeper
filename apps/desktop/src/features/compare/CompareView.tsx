// Compare two snapshots ("then" = the snapshot selected on the scrubber, "now" = the newest one of
// the same browser by default). The "then" layout is kept: tabs that are gone appear as ghost
// cards in their old places, tabs still open stay solid. Tabs opened since are listed after.
import { ArrowRight, Plus, RotateCcw, Unlink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { backend, type CompareView as Cmp, type TabRow } from "../../backend";
import { CardSkeletons } from "../../components/Skeleton";
import { fmtFull, plural } from "../../lib/format";
import { useApp } from "../../store/app";
import { TabGrid } from "../timeline/TabGrid";
import { RewindCard } from "./RewindCard";

export function CompareView() {
  const compare = useApp((s) => s.compare);
  const selectedId = useApp((s) => s.selectedId);
  const timeline = useApp((s) => s.timeline);
  const loadFavicons = useApp((s) => s.loadFavicons);
  const toast = useApp((s) => s.toast);
  const [data, setData] = useState<Cmp | null>(null);
  const [restored, setRestored] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // "Then" follows the scrubber; "now" is the newest snapshot of the same browser install.
  const oldId = selectedId ?? compare?.oldId ?? null;
  const oldEntry = timeline.find((e) => e.id === oldId);
  const newId = useMemo(() => {
    if (!oldEntry) return compare?.newId ?? null;
    const same = timeline.filter((e) => e.clientId === oldEntry.clientId);
    return same[same.length - 1]?.id ?? null;
  }, [oldEntry, timeline, compare?.newId]);

  useEffect(() => {
    if (oldId === null || newId === null) return;
    let live = true;
    setRestored(new Set());
    void backend.compareSnapshots(oldId, newId).then((d) => {
      if (!live) return;
      setData(d);
      if (d) void loadFavicons([...d.oldTabs, ...d.newTabs].map((t) => t.faviconId));
    });
    return () => {
      live = false;
    };
  }, [oldId, newId, loadFavicons]);

  if (!data) return <div className="p-6"><CardSkeletons /></div>;
  const missing = new Set(data.missing);
  const extraTabs = data.newTabs.filter((t) => data.extra.includes(t.id));
  const pending = data.missing.filter((id) => !restored.has(id));

  const reopen = async (ids: number[]) => {
    setBusy(true);
    try {
      const out = await backend.restore({ what: "tabs", snapshotId: data.old.id, tabIds: ids });
      setRestored((r) => new Set([...r, ...out.opened]));
      if (out.failed.length) toast({ text: `${plural(out.failed.length, "tab")} could not be opened.`, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const card = (t: TabRow) => (
    <RewindCard tab={t} state={missing.has(t.id) ? (restored.has(t.id) ? "restored" : "ghost") : "solid"} onReopen={missing.has(t.id) ? () => void reopen([t.id]) : undefined} />
  );

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto px-6 pb-8 pt-5">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-faint">Compare</div>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {fmtFull(data.old.createdAt)} <ArrowRight className="h-4 w-4 text-faint" aria-label="to" /> {data.new.id === data.old.id ? "same snapshot" : fmtFull(data.new.createdAt)}
          </h1>
          <p className="nums mt-1 flex flex-wrap gap-3 text-sm">
            <span className="inline-flex items-center gap-1 text-missing"><Unlink className="h-3.5 w-3.5" aria-hidden /> {pending.length} gone</span>
            <span className="inline-flex items-center gap-1 text-restored"><Plus className="h-3.5 w-3.5" aria-hidden /> {extraTabs.length} new</span>
            <span className="text-muted">{data.matched.length} still open</span>
            {data.suspect.length > 0 && <span className="text-suspect">{data.suspect.length} not loading</span>}
          </p>
        </div>
        {pending.length > 0 && (
          <button className="btn btn-primary" disabled={busy} onClick={() => void reopen(pending)}>
            <RotateCcw className="h-4 w-4" aria-hidden /> Reopen {plural(pending.length, "gone tab")}
          </button>
        )}
      </header>
      <p className="mb-2 text-xs text-faint">Drag the timeline to pick “then”. Dashed cards are tabs that are no longer open.</p>
      <TabGrid tabs={data.oldTabs} scrollRef={scrollRef} renderCard={card} windowLabel={(w) => `Then · window ${w + 1}`} />
      {extraTabs.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 text-sm font-semibold">Opened since</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
            {extraTabs.map((t) => <RewindCard key={t.id} tab={t} state="solid" />)}
          </div>
        </section>
      )}
    </div>
  );
}
