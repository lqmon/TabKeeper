// Tabs grouped by window, each window a folder with an index tab. Virtualized: only rows in view are
// mounted, so a 500-tab snapshot scrolls smoothly.
import { useVirtualizer } from "@tanstack/react-virtual";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TabRow } from "../../backend";
import { Spines } from "../../components/Spines";
import { groupByWindow, plural } from "../../lib/format";
import { noun, type SourceKind } from "../../lib/source";

const MIN_CARD = 250;
const GAP = 6;
const CARD_ROW = 54 + GAP;
/** Space above a folder, its index tab, and the folder edge above the first line. */
const HEADER_ROW = 20 + 36 + 6;
const FOLDER_END = 8;

type Row = { kind: "window"; windowOrder: number; tabs: TabRow[] } | { kind: "cards"; tabs: TabRow[]; key: string; last: boolean };

export function buildRows(tabs: TabRow[], cols: number): Row[] {
  const rows: Row[] = [];
  for (const w of groupByWindow(tabs)) {
    rows.push({ kind: "window", windowOrder: w.windowOrder, tabs: w.tabs });
    for (let i = 0; i < w.tabs.length; i += cols) rows.push({ kind: "cards", tabs: w.tabs.slice(i, i + cols), key: `${w.windowOrder}:${i}`, last: i + cols >= w.tabs.length });
  }
  return rows;
}

export function TabGrid({
  tabs,
  scrollRef,
  renderCard,
  windowLabel,
  kind = "browser",
}: {
  tabs: TabRow[];
  scrollRef: React.RefObject<HTMLElement>;
  renderCard: (t: TabRow) => ReactNode;
  windowLabel?: (windowOrder: number) => string;
  /** Editors: one window, files. This computer: one "window" per app, named after it. */
  kind?: SourceKind;
}) {
  const label = (w: number, rowTabs: TabRow[]) =>
    windowLabel?.(w) ?? (kind === "apps" ? rowTabs[0]?.groupTitle ?? "App" : kind === "editor" ? "Open editors" : `Window ${w + 1}`);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const cols = Math.max(1, Math.floor((width - 16 + GAP) / (MIN_CARD + GAP)));
  const rows = useMemo(() => buildRows(tabs, cols), [tabs, cols]);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const row = rows[i]!;
      return row.kind === "window" ? HEADER_ROW : CARD_ROW + (row.last ? FOLDER_END : 0);
    },
    overscan: 6,
    scrollMargin: box.current?.offsetTop ?? 0,
  });

  return (
    <div ref={box} className="relative w-full" style={{ height: v.getTotalSize() }}>
      {v.getVirtualItems().map((item) => {
        const row = rows[item.index]!;
        return (
          <div key={item.key} className="absolute left-0 right-0" style={{ top: item.start - v.options.scrollMargin, height: item.size }}>
            {row.kind === "window" ? (
              <div className="flex h-full flex-col justify-end">
                <div className="folder-tab max-w-[80%] self-start">
                  <h3 className="narrow truncate text-sm font-semibold text-fg">{label(row.windowOrder, row.tabs)}</h3>
                  <span className="narrow nums shrink-0 text-xs text-faint">{kind === "browser" ? plural(row.tabs.length, "tab") : noun(kind, row.tabs.length)}</span>
                  {kind === "browser" && <Spines tabs={row.tabs} />}
                </div>
                <div className="h-1.5 rounded-tr-folder bg-elev shadow-[0_1px_0_rgb(var(--elev))]" />
              </div>
            ) : (
              <div className={`h-full bg-elev px-2 ${row.last ? "rounded-b-folder" : "shadow-[0_1px_0_rgb(var(--elev))]"}`}>
                <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                  {row.tabs.map((t) => (
                    <div key={t.id} className="min-w-0">{renderCard(t)}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
