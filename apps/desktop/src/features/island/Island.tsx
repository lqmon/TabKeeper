// The island: a small always-on-top control at the top of the screen (decisions.md D56). At rest it
// shows that recording works and how many tabs are open. It grows by itself only when tabs didn't
// come back; a click opens the controls. Always dark, so it reads as part of the notch.
import { AppWindow, Camera, Check, EyeOff, Pause, Play, RotateCcw, Search } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { backend, type IslandPlace, type OpenTarget, type TabRow } from "../../backend";
import { usePulse } from "../../components/LivePulse";
import { Spines } from "../../components/Spines";
import { fmtFull, fmtTime, plural } from "../../lib/format";
import { useMotionSafe } from "../../lib/motion";
import { kindOf, sourceLabel } from "../../lib/source";
import { useApp } from "../../store/app";
import { headline } from "../recovery/message";
import { shapeFor, type Mode } from "./shape";

const GROW_MS = 260;
const RECENT = 48;
const NO_PLACE: IslandPlace = { notchWidth: 0, notchHeight: 0, barHeight: 30 };

export function Island({ onOpenApp }: { onOpenApp(target?: OpenTarget): void }) {
  const timeline = useApp((s) => s.timeline);
  const toasts = useApp((s) => s.toasts);
  const recovery = useApp((s) => s.recovery);
  const paused = useApp((s) => s.status?.paused ?? false);
  const { reduce } = useMotionSafe();
  const pulse = usePulse();
  const [place, setPlace] = useState<IslandPlace>(NO_PLACE);
  const [open, setOpen] = useState(false);
  /** The recovery the user answered with "Not now", so it doesn't grow again by itself. */
  const [later, setLater] = useState<number | null>(null);
  const [body, setBody] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  const browsers = timeline.filter((e) => kindOf(e) === "browser" && e.clientId !== "simulated-client");
  const latest = browsers[browsers.length - 1];
  const waiting = recovery && recovery.recovery.status === "open" && recovery.missing.length > 0 ? recovery : null;
  const [restored, setRestored] = useState<number | null>(null);
  const message = toasts[toasts.length - 1];
  const mode: Mode = open ? "open" : restored !== null || (waiting && waiting.recovery.id !== later) ? "alert" : message ? "peek" : "rest";
  const shape = shapeFor(mode, place, body);
  const notch = place.notchWidth > 0;

  const close = useCallback(() => {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }, []);

  // After every render on purpose: any text may have changed the height. An equal height is a no-op.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (content.current) setBody(content.current.offsetHeight);
  });

  // The window grows before the shape does and shrinks after it, so the shape is never cut off.
  // Asking again now and then follows a changed screen or a moved menu bar.
  const { width, height } = shape;
  const [drawn, setDrawn] = useState({ width, height });
  const last = useRef({ width: 0, height: 0 });
  useEffect(() => {
    let live = true;
    const fit = (w: number, h: number) =>
      backend.islandResize(w, h).then(
        (p) => live && setPlace((old) => (old.notchWidth === p.notchWidth && old.notchHeight === p.notchHeight && old.barHeight === p.barHeight ? old : p)),
        () => {},
      );
    const roomW = Math.max(width, last.current.width);
    const roomH = Math.max(height, last.current.height);
    void fit(roomW, roomH).then(() => live && setDrawn({ width, height }));
    last.current = { width: roomW, height: roomH };
    const settle = setTimeout(() => {
      last.current = { width, height };
      void fit(width, height);
    }, reduce ? 60 : GROW_MS + 80);
    const again = setInterval(() => void fit(width, height), 10_000);
    return () => {
      live = false;
      clearTimeout(settle);
      clearInterval(again);
    };
  }, [width, height, reduce]);

  useEffect(() => {
    const onBlur = () => setOpen(false);
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKey);
    };
  }, [close]);

  useEffect(() => {
    if (restored === null) return;
    const t = setTimeout(() => setRestored(null), 2600);
    return () => clearTimeout(t);
  }, [restored]);

  const go = (target?: OpenTarget) => {
    setOpen(false);
    onOpenApp(target);
  };

  const dot = waiting ? "bg-missing" : pulse.color;
  const label = waiting ? headline(waiting.missing.length, waiting.baseline) : pulse.label;
  const showBody = mode === "alert" || mode === "open" || (mode === "peek" && notch);

  return (
    <div
      data-theme="dark"
      data-mode={mode}
      role="region"
      aria-label="TabKeeper island"
      className="absolute left-1/2 top-0 -translate-x-1/2 overflow-hidden bg-black text-fg"
      style={{
        width: drawn.width,
        height: drawn.height,
        borderRadius: notch ? `0 0 ${shape.radius}px ${shape.radius}px` : shape.radius,
        transition: reduce ? "none" : `width ${GROW_MS}ms cubic-bezier(.2,.9,.25,1), height ${GROW_MS}ms cubic-bezier(.2,.9,.25,1), border-radius ${GROW_MS}ms`,
      }}
    >
      <button
        ref={toggle}
        aria-expanded={open}
        aria-label={`${label}. ${latest ? `${plural(latest.tabCount, "tab")} open` : "No tabs yet"}. ${open ? "Close" : "Open"} the island`}
        className="flex w-full items-center justify-between rounded-[inherit] text-xs outline-offset-[-3px]"
        style={{ height: shape.bar, paddingInline: notch ? 16 : 13 }}
        onClick={() => setOpen(!open)}
      >
        {mode === "peek" && !notch ? (
          <span className="narrow mx-auto truncate font-medium">{message?.text}</span>
        ) : (
          <>
            <span className="flex items-center gap-2">
              <span className="relative inline-flex h-2 w-2">
                {pulse.state === "live" && !waiting && <span key={pulse.at} className={`absolute inset-0 animate-ping1 rounded-full ${dot}`} />}
                <span className={`relative h-2 w-2 rounded-full ${dot}`} />
              </span>
            </span>
            {!notch && mode === "rest" && latest && <LatestSpines id={latest.id} />}
            <span className="narrow nums font-semibold">{waiting ? waiting.missing.length : latest?.tabCount ?? 0}</span>
          </>
        )}
      </button>

      {showBody && (
        <div ref={content} className="absolute left-1/2 -translate-x-1/2" style={{ top: shape.bar, width: shape.width }}>
          {mode === "peek" && <p className="narrow truncate px-5 pt-1.5 text-center text-xs font-medium" role="status">{message?.text}</p>}
          {mode === "alert" && (
            <Alert
              restored={restored}
              onRestored={setRestored}
              onLater={() => setLater(waiting?.recovery.id ?? null)}
              onReview={() => waiting && go({ type: "recovery", id: waiting.recovery.id })}
            />
          )}
          {mode === "open" && (
            <div className="px-4 pb-4 pt-2">
              {waiting ? (
                <button className="mb-3 flex w-full items-center justify-between rounded-md border border-dashed border-missing/80 px-3 py-2 text-left text-sm" onClick={() => go({ type: "recovery", id: waiting.recovery.id })}>
                  <span>{headline(waiting.missing.length, waiting.baseline)}</span>
                  <span className="font-medium text-accent">Review</span>
                </button>
              ) : (
                <p className="mb-2 text-sm font-medium" role="status">
                  {pulse.label}
                  {latest && <span className="font-normal text-muted">, {sourceLabel(latest)} with {plural(latest.tabCount, "tab")}</span>}
                </p>
              )}
              {browsers.length > 0 && <Drawer entries={browsers.slice(-RECENT)} onPick={(id) => go({ type: "snapshot", id })} />}
              <div className="mt-3 grid grid-cols-[1.4fr_1fr_1fr] gap-1.5 whitespace-nowrap text-sm">
                <button className="btn justify-center px-2" onClick={() => useApp.getState().snapshotNow()}><Camera className="h-4 w-4" aria-hidden /> Snapshot now</button>
                <button className="btn justify-center px-2" onClick={() => void useApp.getState().setPaused(!paused)}>
                  {paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />} {paused ? "Resume" : "Pause"}
                </button>
                <button className="btn justify-center px-2" onClick={() => go({ type: "search" })}><Search className="h-4 w-4" aria-hidden /> Search</button>
              </div>
              <div className="mt-1.5 flex justify-between">
                <button className="btn btn-ghost px-2 text-muted" onClick={() => void hide()}><EyeOff className="h-4 w-4" aria-hidden /> Hide the island</button>
                <button className="btn btn-ghost px-2 text-accent" onClick={() => go()}><AppWindow className="h-4 w-4" aria-hidden /> Open TabKeeper</button>
              </div>
              {message && <p className="narrow mt-1 truncate text-xs text-muted" role="status">{message.text}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Turns the setting off; the window closes in response. Settings › Appearance brings it back. */
async function hide() {
  await useApp.getState().saveSettings({ ...(await backend.getSettings()), island: false });
}

function useTabs(id: number | undefined): TabRow[] {
  const [tabs, setTabs] = useState<TabRow[]>([]);
  useEffect(() => {
    if (id === undefined) return;
    let live = true;
    void backend.getSnapshot(id).then((s) => {
      if (!live || !s) return;
      setTabs(s.tabs);
      void useApp.getState().loadFavicons(s.tabs.map((t) => t.faviconId));
    });
    return () => {
      live = false;
    };
  }, [id]);
  return tabs;
}

function LatestSpines({ id }: { id: number }) {
  return <Spines tabs={useTabs(id)} max={10} height={12} />;
}

/** Tabs didn't come back: the drawer with its gaps, and one button that fills them. */
function Alert({ restored, onRestored, onLater, onReview }: { restored: number | null; onRestored(n: number): void; onLater(): void; onReview(): void }) {
  const view = useApp((s) => s.recovery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const before = useTabs(view?.baseline.id);
  if (!view) return null;
  const done = restored !== null;
  const missing = new Set(done ? [] : view.missing.map((t) => t.id));

  const bringBack = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await backend.restore({ what: "missing", recoveryId: view.recovery.id });
      if (out.failed.length > 0) setError(`${plural(out.failed.length, "tab")} couldn't be opened.`);
      else onRestored(out.opened.length);
    } catch {
      setError("Couldn't reopen them. Open TabKeeper to try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-5 pb-4 pt-2" role="alert">
      <div className="flex items-center justify-between gap-3">
        <p className="wide truncate text-base font-bold">{done ? "Everything's back" : headline(view.missing.length, view.baseline)}</p>
        {/* The same bars before and after, so the gaps are seen filling in. */}
        <Spines tabs={before} missing={missing} max={16} height={18} />
      </div>
      {restored !== null ? (
        <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-restored"><Check className="h-4 w-4" aria-hidden /> {plural(restored, "tab")} reopened</p>
      ) : (
        <>
          <p className="mt-0.5 text-[13px] text-muted">{error ?? `${sourceLabel(view.baseline)} reopened with ${plural(view.current.tabCount, "tab")}. You had ${view.baseline.tabCount}.`}</p>
          <div className="mt-3 flex items-center gap-1.5">
            <button className="btn btn-primary" disabled={busy} onClick={() => void bringBack()}>
              <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? "Bringing them back…" : "Bring them back"}
            </button>
            <button className="btn btn-ghost" onClick={onReview}>Review</button>
            <span className="flex-1" />
            <button className="btn btn-ghost text-muted" onClick={onLater}>Not now</button>
          </div>
        </>
      )}
    </div>
  );
}

type Entry = ReturnType<typeof useApp.getState>["timeline"][number];

/** The latest snapshots, one divider each: drag or use the arrows to choose, then open. */
function Drawer({ entries, onPick }: { entries: Entry[]; onPick(id: number): void }) {
  const [i, setI] = useState(entries.length - 1);
  const at = Math.min(i, entries.length - 1);
  const cur = entries[at]!;
  const most = Math.max(...entries.map((e) => e.tabCount), 1);
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setI(Math.max(0, Math.min(entries.length - 1, Math.floor(((e.clientX - r.left) / r.width) * entries.length))));
  };
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (d) setI(Math.max(0, Math.min(entries.length - 1, at + d)));
    else if (e.key === "Home") setI(0);
    else if (e.key === "End") setI(entries.length - 1);
    else if (e.key === "Enter") onPick(cur.id);
    else return;
    e.preventDefault();
  };
  return (
    <div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Recent snapshots"
        aria-valuemin={1}
        aria-valuemax={entries.length}
        aria-valuenow={at + 1}
        aria-valuetext={`${fmtFull(cur.createdAt)}, ${plural(cur.tabCount, "tab")}`}
        className="flex h-10 touch-none items-end gap-px border-b border-line/30"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          pick(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && pick(e)}
        onKeyDown={key}
      >
        {entries.map((e, n) => (
          <span key={e.id} className="flex h-full flex-1 items-end justify-center">
            <span
              className={`w-[3px] rounded-t-sm ${n === at ? "bg-accent" : e.isPreClose ? "bg-missing" : "bg-line/45"}`}
              style={{ height: n === at ? "100%" : `${20 + 60 * (e.tabCount / most)}%` }}
            />
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[13px]">
        <span className="nums text-muted">{fmtTime(cur.createdAt)}, {plural(cur.tabCount, "tab")}{cur.isPreClose ? ", before a restart" : ""}</span>
        <button className="rounded font-medium text-accent hover:underline" onClick={() => onPick(cur.id)}>Open this snapshot</button>
      </div>
    </div>
  );
}
