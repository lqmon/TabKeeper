// Compact view for the tray popover window (opened next to the tray icon in Phase 5; in the web
// harness at ?view=tray). Live status, the recovery banner, recent snapshots and quick actions.
import { AppWindow, Camera, Pause, Play, Power, Unlink } from "lucide-react";
import { Mark } from "../../components/Art";
import { LivePulse } from "../../components/LivePulse";
import { fmtTime, plural, timeAgo } from "../../lib/format";
import { useApp } from "../../store/app";
import { browserName, recoveryMessage } from "../recovery/message";

/** `fill`: inside the real tray window, which has no transparency, so the panel fills it edge to edge. */
export function TrayPopover({ onOpenApp, onQuit, fill = false }: { onOpenApp(): void; onQuit(): void; fill?: boolean }) {
  const status = useApp((s) => s.status);
  const timeline = useApp((s) => s.timeline);
  const recovery = useApp((s) => s.recovery);
  const st = useApp.getState();
  const recent = timeline.slice(-5).reverse();
  const latest = recent[0];
  const openRecovery = recovery && recovery.recovery.status === "open" && recovery.missing.length > 0;
  return (
    <div className={fill ? "flex h-full flex-col overflow-hidden bg-elev text-sm" : "glass w-[340px] overflow-hidden rounded-[18px] text-sm"}>
      <div className="flex items-center gap-3 px-4 pb-3 pt-4">
        <Mark size={26} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">TabKeeper</div>
          <LivePulse />
        </div>
        <div className="nums text-right">
          <div className="text-xl font-semibold leading-none">{latest?.tabCount ?? 0}</div>
          <div className="text-[11px] text-faint">tabs now</div>
        </div>
      </div>
      {status && (
        <div className="px-4 pb-3 text-xs text-muted">
          {status.clients.length
            ? status.clients.map((c) => `${c.kind === "editor" ? (c.name?.split(" · ")[0] ?? "Editor") : browserName(c.browser)} ${c.lastSeenAt && Date.now() - c.lastSeenAt < 5 * 60_000 ? "connected" : `last seen ${c.lastSeenAt ? timeAgo(c.lastSeenAt) : "never"}`}`).join(" · ")
            : "No browser paired"}
        </div>
      )}
      {openRecovery && (
        <button
          className="mx-3 mb-3 flex w-[calc(100%-24px)] items-start gap-2 rounded-xl border border-missing/30 bg-missing/10 px-3 py-2.5 text-left"
          onClick={() => {
            useApp.setState({ recoveryOpen: true });
            onOpenApp();
          }}
        >
          <Unlink className="mt-0.5 h-4 w-4 shrink-0 text-missing" aria-hidden />
          <span>
            <span className="block text-fg">{recoveryMessage(recovery.baseline, recovery.baseline.tabCount, recovery.current.tabCount, recovery.missing.length, recovery.suspect.length)}</span>
            <span className="mt-1 block font-medium text-accent">Review and reopen →</span>
          </span>
        </button>
      )}
      <div className="border-t border-line/[0.08] px-2 py-2">
        <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-faint">Recent snapshots</div>
        {recent.map((e) => (
          <button
            key={e.id}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-line/5"
            onClick={() => {
              void st.select(e.id);
              onOpenApp();
            }}
          >
            <span className="nums w-16 shrink-0 text-xs text-muted">{fmtTime(e.createdAt)}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint">{e.topDomains.join("  ")}</span>
            <span className="nums shrink-0 text-xs text-fg">{plural(e.tabCount, "tab")}</span>
          </button>
        ))}
        {latest && <div className="px-2 pt-1 text-[11px] text-faint">Last saved {timeAgo(latest.lastSeenAt)}</div>}
      </div>
      <div className="grid grid-cols-2 gap-1.5 border-t border-line/[0.08] p-2">
        <button className="btn justify-center" onClick={() => void st.setPaused(!status?.paused)}>
          {status?.paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />} {status?.paused ? "Resume" : "Pause"}
        </button>
        <button className="btn justify-center" onClick={st.snapshotNow}><Camera className="h-4 w-4" aria-hidden /> Snapshot now</button>
        <button className="btn btn-primary justify-center" onClick={onOpenApp} autoFocus><AppWindow className="h-4 w-4" aria-hidden /> Open app</button>
        <button className="btn justify-center text-muted" onClick={onQuit}><Power className="h-4 w-4" aria-hidden /> Quit</button>
      </div>
    </div>
  );
}
