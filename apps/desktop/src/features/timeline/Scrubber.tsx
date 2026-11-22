// The scrubber: every snapshot is a tick on a time axis. Tick height shows how much changed,
// pre-close snapshots (the last one before a browser restart) carry a red notch, pinned ones a pin.
// Drag to scrub, hover for a preview, arrows to step, Shift+arrows to jump a day, Home/End.
// Exposed to assistive tech as a slider whose value text reads the time and tab count.
import { AnimatePresence, motion } from "framer-motion";
import { Pin } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TimelineEntry } from "../../backend";
import { fmtDay, fmtFull, fmtTime, plural, startOfDay } from "../../lib/format";
import { useMotionSafe } from "../../lib/motion";
import { useApp } from "../../store/app";

const PAD = 14;
const TRACK_H = 46;

export interface Layout {
  x: (t: number) => number;
  days: { x: number; label: string; at: number }[];
}

/** Linear time scale from the first to the last snapshot, with day boundaries for labels. */
export function layoutFor(entries: TimelineEntry[], width: number): Layout {
  const first = entries[0]?.createdAt ?? 0;
  const last = entries[entries.length - 1]?.createdAt ?? first + 1;
  const span = Math.max(1, last - first);
  const inner = Math.max(1, width - PAD * 2);
  const x = (t: number) => PAD + ((t - first) / span) * inner;
  const days: Layout["days"] = [];
  for (let d = startOfDay(first) + 86_400_000; d <= last; d += 86_400_000) days.push({ x: x(d), label: fmtDay(d), at: d });
  return { x, days };
}

export function nearestIndex(entries: TimelineEntry[], layout: Layout, px: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const d = Math.abs(layout.x(entries[i]!.createdAt) - px);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function tickHeight(e: TimelineEntry): number {
  const change = e.added + e.removed;
  return 8 + Math.min(1, Math.log2(1 + change) / 5) * (TRACK_H - 16);
}

export function Scrubber() {
  const entries = useApp((s) => s.visible());
  const selectedId = useApp((s) => s.selectedId);
  const select = useApp((s) => s.select);
  const step = useApp((s) => s.step);
  const stepDay = useApp((s) => s.stepDay);
  const { reduce } = useMotionSafe();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState<{ i: number; x: number } | null>(null);
  const dragging = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => layoutFor(entries, width), [entries, width]);
  const selIndex = entries.findIndex((e) => e.id === selectedId);
  const sel = entries[selIndex];
  // Label every day if there is room, else every Nth so labels never collide.
  const labelEvery = Math.max(1, Math.ceil(70 / Math.max(1, (width - PAD * 2) / Math.max(1, layout.days.length + 1))));

  const pick = useCallback(
    (clientX: number) => {
      const r = ref.current?.getBoundingClientRect();
      if (!r || !entries.length) return;
      const i = nearestIndex(entries, layout, clientX - r.left);
      if (entries[i]!.id !== useApp.getState().selectedId) void select(entries[i]!.id);
    },
    [entries, layout, select],
  );

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") {
      e.preventDefault();
      const dir = k === "ArrowLeft" ? -1 : 1;
      if (e.shiftKey) stepDay(dir);
      else step(dir);
    } else if (k === "PageUp" || k === "PageDown") {
      e.preventDefault();
      step(k === "PageUp" ? -10 : 10);
    } else if (k === "Home" || k === "End") {
      e.preventDefault();
      const target = k === "Home" ? entries[0] : entries[entries.length - 1];
      if (target) void select(target.id);
    }
  };

  const hovered = hover ? entries[hover.i] : undefined;

  return (
    <div className="glass relative rounded-panel px-1 pb-2 pt-3">
      <div className="mb-1 flex items-baseline justify-between px-4 text-xs">
        <span className="font-medium text-fg">
          {sel ? (
            <>
              {fmtDay(sel.createdAt)} <span className="nums text-muted">{fmtTime(sel.createdAt)}</span>
            </>
          ) : (
            "No snapshots yet"
          )}
        </span>
        <span className="hidden text-faint sm:inline">
          <span className="kbd">←</span> <span className="kbd">→</span> step · <span className="kbd">⇧</span> day · <span className="kbd">Home</span>{" "}
          <span className="kbd">End</span>
        </span>
      </div>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="Snapshot timeline"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, entries.length - 1)}
        aria-valuenow={Math.max(0, selIndex)}
        aria-valuetext={sel ? `${fmtFull(sel.createdAt)}, ${plural(sel.tabCount, "tab")}${sel.isPreClose ? ", last before a browser restart" : ""}${sel.isPinned ? ", pinned" : ""}` : "No snapshots"}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          pick(e.clientX);
        }}
        onPointerMove={(e) => {
          const r = ref.current!.getBoundingClientRect();
          if (entries.length) setHover({ i: nearestIndex(entries, layout, e.clientX - r.left), x: e.clientX - r.left });
          if (dragging.current) pick(e.clientX);
        }}
        onPointerLeave={() => setHover(null)}
        className="relative cursor-pointer touch-none select-none rounded-xl outline-offset-0"
        style={{ height: TRACK_H + 26 }}
      >
        <svg width={width} height={TRACK_H + 26} className="block">
          {/* Day boundaries and labels */}
          {layout.days.map((d, i) => (
            <g key={d.at}>
              <line x1={d.x} x2={d.x} y1={4} y2={TRACK_H + 4} stroke="rgb(var(--line))" strokeOpacity="0.08" />
              {i % labelEvery === 0 && (
                <text x={d.x + 4} y={TRACK_H + 20} fontSize="10.5" fill="rgb(var(--faint))" className="nums">
                  {d.label}
                </text>
              )}
            </g>
          ))}
          <line x1={PAD} x2={width - PAD} y1={TRACK_H + 4} y2={TRACK_H + 4} stroke="rgb(var(--line))" strokeOpacity="0.14" />
          {/* Ticks */}
          {entries.map((e, i) => {
            const x = layout.x(e.createdAt);
            const h = tickHeight(e);
            const active = i === selIndex;
            const hot = hover?.i === i;
            return (
              <g key={e.id}>
                <rect
                  x={x - (active ? 1.5 : 1)}
                  y={TRACK_H + 4 - h}
                  width={active ? 3 : 2}
                  height={h}
                  rx={1}
                  fill={active ? "rgb(var(--accent))" : e.isPreClose ? "rgb(var(--missing))" : "rgb(var(--fg))"}
                  opacity={active ? 1 : hot ? 0.8 : e.isPreClose ? 0.75 : 0.28}
                />
                {e.isPreClose && <path d={`M${x - 3.5} ${TRACK_H + 4 - h - 7} h7 l-3.5 5 z`} fill="rgb(var(--missing))" />}
              </g>
            );
          })}
        </svg>
        {/* Pinned markers as icons (HTML so they can use the icon set). */}
        {entries.map((e) =>
          e.isPinned ? (
            <Pin
              key={`pin-${e.id}`}
              aria-hidden
              className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 fill-accent text-accent"
              style={{ left: layout.x(e.createdAt), top: TRACK_H + 4 - tickHeight(e) - 14 }}
            />
          ) : null,
        )}
        {/* Selected handle */}
        {sel && (
          <motion.div
            aria-hidden
            className="pointer-events-none absolute top-0 h-[calc(100%-18px)] w-px bg-accent"
            animate={{ left: layout.x(sel.createdAt) }}
            transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 600, damping: 45 }}
          >
            <div className="absolute -left-[5px] -top-1 h-[11px] w-[11px] rounded-full border-2 border-bg bg-accent shadow-[0_0_14px_rgb(var(--accent)/0.8)]" />
          </motion.div>
        )}
        <AnimatePresence>
          {hovered && hover && (
            <motion.div
              key="preview"
              initial={{ opacity: 0, y: reduce ? 0 : 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="glass pointer-events-none absolute bottom-full mb-3 w-56 rounded-xl p-3 text-xs"
              style={{ left: Math.min(Math.max(8, hover.x - 112), width - 232) }}
            >
              <div className="font-medium text-fg">{fmtFull(hovered.createdAt)}</div>
              <div className="nums mt-0.5 text-muted">
                {plural(hovered.tabCount, "tab")} · {plural(hovered.windowCount, "window")}
                {hovered.added + hovered.removed > 0 && (
                  <>
                    {" "}
                    · <span className="text-restored">+{hovered.added}</span> <span className="text-missing">−{hovered.removed}</span>
                  </>
                )}
              </div>
              {hovered.topDomains.length > 0 && <div className="mt-1.5 truncate font-mono text-[11px] text-faint">{hovered.topDomains.join("  ")}</div>}
              {hovered.isPreClose && <div className="mt-1.5 text-missing">Last snapshot before the browser restarted</div>}
              {hovered.note && <div className="mt-1.5 italic text-muted">“{hovered.note}”</div>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
