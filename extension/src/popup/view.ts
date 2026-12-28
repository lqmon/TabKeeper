// What the popup says for each connection state. Pure, tested in test/popup.test.ts.
import type { PopupState } from "../lib/messages";

export interface PopupView {
  headline: string;
  detail: string;
  tone: "ok" | "warn" | "off";
  showPairing: boolean;
  showActions: boolean;
}

const PAIR_AGAIN = "If it is running and you deleted its data, pair again with the code it shows.";

export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export function viewFor(s: PopupState, now: number): PopupView {
  if (s.state === "needs_pairing") {
    return {
      headline: "Needs pairing",
      detail: "Open the TabKeeper app and enter the 6-character code it shows.",
      tone: "off",
      showPairing: true,
      showActions: false,
    };
  }
  if (s.state === "app_not_running") {
    return {
      headline: "App not running",
      detail:
        s.buffered > 0
          ? `Start the TabKeeper desktop app. ${s.buffered} snapshot${s.buffered === 1 ? " is" : "s are"} saved here and will be sent when it connects. ${PAIR_AGAIN}`
          : `Start the TabKeeper desktop app. Tracking resumes when it connects. ${PAIR_AGAIN}`,
      tone: "warn",
      // After "Delete all data" the app has a new key, which looks the same from here as no app at all.
      showPairing: true,
      showActions: true,
    };
  }
  const last = s.lastResult;
  return {
    headline: s.paused ? "Paused" : "Connected",
    detail: s.paused
      ? "Tabs are not being recorded."
      : last
        ? `Last snapshot ${ago(last.at, now)}, ${last.tabCount} tab${last.tabCount === 1 ? "" : "s"}`
        : "Waiting for the first snapshot.",
    tone: s.paused ? "warn" : "ok",
    showPairing: false,
    showActions: true,
  };
}
