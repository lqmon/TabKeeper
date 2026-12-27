// Heartbeat dot: pulses on every snapshot, amber when the extension has been quiet for more than
// two heartbeats, red when nothing is paired or nothing for 10 minutes. Text says the same thing,
// so color is never the only signal.
import { useEffect, useState } from "react";
import { timeAgo } from "../lib/format";
import { useApp } from "../store/app";

export type PulseState = "live" | "quiet" | "off" | "paused";

export function pulseState(lastSeen: number | null, heartbeatSeconds: number, paused: boolean, now: number): PulseState {
  if (paused) return "paused";
  if (lastSeen === null) return "off";
  const age = now - lastSeen;
  if (age > 10 * 60_000) return "off";
  if (age > 2 * heartbeatSeconds * 1000 + 15_000) return "quiet";
  return "live";
}

const LABEL: Record<PulseState, string> = { live: "Recording", quiet: "Nothing new", off: "Not connected", paused: "Paused" };
const COLOR: Record<PulseState, string> = { live: "bg-restored", quiet: "bg-suspect", off: "bg-missing", paused: "bg-faint" };

/** Recording state for the header, the tray popover and the island, refreshed every second. */
export function usePulse() {
  const status = useApp((s) => s.status);
  const heartbeat = useApp((s) => s.settings?.heartbeatSeconds ?? 60);
  const pulseAt = useApp((s) => s.pulseAt);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const lastSeen = status?.clients.reduce<number | null>((m, c) => (c.lastSeenAt && (m === null || c.lastSeenAt > m) ? c.lastSeenAt : m), null) ?? null;
  const state = pulseState(lastSeen, heartbeat, status?.paused ?? false, now);
  return { state, label: LABEL[state], color: COLOR[state], lastSeen, now, at: pulseAt };
}

export function LivePulse() {
  const { state, label, color, lastSeen, now, at } = usePulse();
  return (
    <div className="flex min-w-0 items-center gap-2 whitespace-nowrap text-xs text-muted" role="status" aria-live="polite">
      <span className="relative inline-flex h-2.5 w-2.5">
        {state === "live" && <span key={at} className={`absolute inset-0 rounded-full ${color} animate-ping1`} />}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${color}`} />
      </span>
      <span>
        {label}
        {lastSeen !== null && state !== "paused" && <span className="nums hidden text-faint sm:inline">, saved {timeAgo(lastSeen, now)}</span>}
      </span>
    </div>
  );
}
