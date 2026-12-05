// Tabs grouped by window, as a virtualized grid: only rows in view are mounted, so a 500-tab
// snapshot scrolls smoothly and only visible cards animate.
import { useVirtualizer } from "@tanstack/react-virtual";
import { motion } from "framer-motion";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TabRow } from "../../backend";
import { Favicon } from "../../components/Favicon";
import { groupByWindow, plural } from "../../lib/format";
import { GROUP_COLORS } from "../../lib/glyph";
import { useMotionSafe } from "../../lib/motion";
import { noun, type SourceKind } from "../../lib/source";

const MIN_CARD = 230;
const GAP = 12;
const CARD_ROW = 88 + GAP;
const HEADER_ROW = 52;

type Row = { kind: "window"; windowOrder: number; tabs: TabRow[] } | { kind: "cards"; tabs: TabRow[]; key: string };

export function buildRows(tabs: TabRow[], cols: number): Row[] {
  const rows: Row[] = [];
  for (const w of groupByWindow(tabs)) {
    rows.push({ kind: "window", windowOrder: w.windowOrder, tabs: w.tabs });
    for (let i = 0; i < w.tabs.length; i += cols) rows.push({ kind: "cards", tabs: w.tabs.slice(i, i + cols), key: `${w.windowOrder}:${i}` });
  }
  return rows;
}

/** A slightly fanned stack of the window's first tabs; it spreads out on hover or focus. */
function WindowStack({ tabs }: { tabs: TabRow[] }) {
  const top = tabs.slice(0, 5);
  return (
    <div aria-hidden className="group/stack relative h-7 shrink-0" style={{ width: 26 + (top.length - 1) * 9 + (top.length - 1) * 9 }}>
      {top.map((t, i) => (
        <div
          key={t.id}
          className="stack-card absolute top-0 grid h-[26px] w-[26px] place-items-center rounded-[8px] border border-line/15 bg-elev shadow-card"
          style={{ left: i * 9, zIndex: 10 - i, ["--r" as string]: `${(i - (top.length - 1) / 2) * 5}deg`, ["--spread" as string]: `${i * 9}px` }}
        >
          <Favicon faviconId={t.faviconId} url={t.url} size={16} />
        </div>
      ))}
    </div>
  );
}

function groupsIn(tabs: TabRow[]): { title: string; color: string; count: number }[] {
  const m = new Map<string, { title: string; color: string; count: number }>();
  for (const t of tabs) {
    if (!t.groupTitle && !t.groupColor) continue;
    const k = `${t.groupTitle}|${t.groupColor}`;
    const g = m.get(k) ?? { title: t.groupTitle ?? "Group", color: GROUP_COLORS[t.groupColor ?? "grey"] ?? GROUP_COLORS.grey!, count: 0 };
    g.count++;
    m.set(k, g);
  }
  return [...m.values()];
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
  const { reduce } = useMotionSafe();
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
  const cols = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)));
  const rows = useMemo(() => buildRows(tabs, cols), [tabs, cols]);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]!.kind === "window" ? HEADER_ROW : CARD_ROW),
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
              <div className="group/hdr flex h-full items-center gap-3 pb-2 pt-3">
                {kind === "browser" && <WindowStack tabs={row.tabs} />}
                <h3 className="text-sm font-semibold text-fg">{label(row.windowOrder, row.tabs)}</h3>
                <span className="nums text-xs text-faint">{kind === "browser" ? plural(row.tabs.length, "tab") : noun(kind, row.tabs.length)}</span>
                <div className="flex flex-wrap gap-1.5">
                  {(kind === "browser" ? groupsIn(row.tabs) : []).map((g) => (
                    <span key={g.title + g.color} className="chip border-line/10 text-muted">
                      <span className="h-2 w-2 rounded-full" style={{ background: g.color }} aria-hidden />
                      {g.title} <span className="nums text-faint">{g.count}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {row.tabs.map((t, i) => (
                  <motion.div
                    key={t.id}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={reduce ? { duration: 0.15 } : { type: "spring", stiffness: 520, damping: 38, delay: Math.min(i * 0.015, 0.12) }}
                  >
                    {renderCard(t)}
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
