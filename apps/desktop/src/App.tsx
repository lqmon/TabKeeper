// Layout: sidebar, main view (timeline, compare or settings), the snapshot drawer along the bottom,
// and overlays (recovery sheet, palette, onboarding, toasts).
import { Clock, Code2, FlaskConical, GitCompare, Globe, Monitor, Moon, Pause, Play, Search, Settings as SettingsIcon, Sun } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { backend, type ClosedRow } from "./backend";
import { Mark } from "./components/Art";
import { Favicon } from "./components/Favicon";
import { LivePulse } from "./components/LivePulse";
import { Toasts } from "./components/Toasts";
import { CompareView } from "./features/compare/CompareView";
import { Onboarding } from "./features/onboarding/Onboarding";
import { CommandPalette } from "./features/palette/CommandPalette";
import { RecoveryBanner } from "./features/recovery/RecoveryBanner";
import { RecoverySheet } from "./features/recovery/RecoverySheet";
import { TabPicker } from "./features/apps/TabPicker";
import { SettingsView } from "./features/settings/SettingsView";
import { Scrubber } from "./features/timeline/Scrubber";
import { TimelineView } from "./features/timeline/TimelineView";
import { domainOf, timeAgo } from "./lib/format";
import { kindOf, sourceLabel } from "./lib/source";
import { watchSystemTheme } from "./lib/theme";
import { useApp, type View } from "./store/app";

// "Simulate bad restore" is for development: web mode and debug builds of the app.
const SHOW_SIMULATE = __WEB_MODE__ || import.meta.env.DEV;
const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

function NavItem({ view, icon, label }: { view: View; icon: ReactNode; label: string }) {
  const current = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const active = current === view;
  return (
    <button
      onClick={() => setView(view)}
      aria-current={active ? "page" : undefined}
      title={label}
      className={`flex w-full items-center gap-3 rounded-md px-3 py-1.5 text-sm font-medium transition-colors [&_svg]:h-[18px] [&_svg]:w-[18px] ${active ? "bg-elev text-fg" : "text-muted hover:bg-line/[0.07] hover:text-fg"}`}
    >
      <span className={active ? "text-accent" : ""}>{icon}</span>
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
}

function Sidebar() {
  const timeline = useApp((s) => s.timeline);
  const filter = useApp((s) => s.clientFilter);
  const setFilter = useApp((s) => s.setClientFilter);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const [closed, setClosed] = useState<ClosedRow[]>([]);
  useEffect(() => void backend.recentlyClosed().then(setClosed), [timeline.length]);
  const toast = useApp((s) => s.toast);
  const reopen = async (c: ClosedRow) => {
    try {
      await backend.reopenClosed(c.clientId, c.url);
      setClosed((list) => list.filter((x) => x !== c));
    } catch (e) {
      toast({ text: `Couldn't reopen it: ${String(e)}`, tone: "error" });
    }
  };
  // One row per source: each browser install, each editor window (project), and this computer.
  const clients = [...new Map(timeline.map((e) => [e.clientId, e])).values()].filter((e) => e.clientId !== "simulated-client");
  const KIND_ICON = { browser: <Globe />, editor: <Code2 />, apps: <Monitor /> };
  const dark = (document.documentElement.dataset.theme ?? "dark") === "dark";
  return (
    <aside className="relative z-10 flex w-[64px] shrink-0 flex-col p-2 pt-4 lg:w-[228px] lg:p-3 lg:pt-4" aria-label="Sidebar">
      <div className="mb-4 flex items-center gap-2.5 px-1.5 pt-1">
        <Mark size={30} />
        <span className="wide hidden text-[15px] font-bold lg:inline">TabKeeper</span>
      </div>
      <nav className="space-y-0.5" aria-label="Views">
        <NavItem view="timeline" icon={<Clock />} label="Timeline" />
        <NavItem view="compare" icon={<GitCompare />} label="Compare" />
        <NavItem view="settings" icon={<SettingsIcon />} label="Settings" />
      </nav>
      {clients.length > 1 && (
        <div className="mt-6 hidden lg:block">
          <div className="px-3 pb-1.5 text-xs font-semibold text-fg">Sources</div>
          {[[null, "Everything", null] as const, ...clients.map((e) => [e.clientId, sourceLabel(e), KIND_ICON[kindOf(e)]] as const)].map(([c, label, icon]) => (
            <button
              key={c ?? "all"}
              onClick={() => setFilter(c)}
              aria-pressed={filter === c}
              title={label}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-1 text-sm [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0 ${filter === c ? "bg-line/[0.07] font-medium text-fg" : "text-muted hover:text-fg"}`}
            >
              {icon && <span className="text-faint" aria-hidden>{icon}</span>}
              <span className="min-w-0 flex-1 truncate text-left">{label}</span>
              <span className="nums text-xs text-faint">{c ? timeline.filter((e) => e.clientId === c).length : timeline.length}</span>
            </button>
          ))}
        </div>
      )}
      {closed.length > 0 && (
        <div className="mt-6 hidden min-h-0 flex-1 overflow-hidden lg:block">
          <div className="px-3 pb-1.5 text-xs font-semibold text-fg">
            Recently closed
          </div>
          <ul className="space-y-0.5">
            {closed.slice(0, 6).map((c) => (
              <li key={c.url + c.closedAt}>
                <button
                  className="flex w-full items-center gap-2 rounded-md px-3 py-1 text-left text-xs text-muted hover:bg-line/[0.07] hover:text-fg"
                  onClick={() => void reopen(c)}
                  aria-label={`Reopen ${c.title || domainOf(c.url)}`}
                  title={`Reopen ${c.url}`}
                >
                  <Favicon faviconId={null} url={c.url} size={14} />
                  <span className="min-w-0 flex-1 truncate">{c.title || domainOf(c.url)}</span>
                  <span className="nums shrink-0 text-faint">{timeAgo(c.closedAt).replace(" ago", "")}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-auto pt-3">
        <button
          className="flex w-full items-center gap-3 rounded-md px-3 py-1.5 text-sm text-muted hover:bg-line/[0.07] hover:text-fg [&_svg]:h-[18px] [&_svg]:w-[18px]"
          onClick={() => setTheme(dark ? "light" : "dark")}
          aria-label={`Switch to ${dark ? "light" : "dark"} theme`}
          title={theme === "system" ? "Following the system theme" : undefined}
        >
          {dark ? <Sun /> : <Moon />}
          <span className="hidden lg:inline">{dark ? "Light" : "Dark"} theme</span>
        </button>
      </div>
    </aside>
  );
}

function Header() {
  const status = useApp((s) => s.status);
  const setPaused = useApp((s) => s.setPaused);
  const setPalette = useApp((s) => s.setPalette);
  return (
    <header className="flex items-center gap-2 px-6 pt-3">
      <LivePulse />
      <span className="flex-1" />
      {SHOW_SIMULATE && (
        <button className="btn btn-ghost text-xs text-muted" aria-label="Simulate bad restore" onClick={() => void backend.simulateBadRestore()} title="Development only: fakes a Chrome restart that lost 4 of 7 tabs. Nothing opens in a real browser.">
          <FlaskConical className="h-4 w-4" aria-hidden /> <span className="hidden xl:inline">Simulate bad restore</span>
        </button>
      )}
      <button className="btn justify-between text-muted md:min-w-[220px]" onClick={() => setPalette(true)} aria-label="Search history and commands">
        <span className="flex items-center gap-2"><Search className="h-4 w-4" aria-hidden /> <span className="hidden md:inline">Search your history…</span></span>
        <span className="kbd">{isMac ? "⌘" : "Ctrl"} K</span>
      </button>
      <button className={`btn ${status?.paused ? "border-suspect/40 text-suspect" : ""}`} onClick={() => void setPaused(!status?.paused)} aria-pressed={status?.paused ?? false}>
        {status?.paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
        <span className="hidden md:inline">{status?.paused ? "Resume" : "Pause"}</span>
      </button>
    </header>
  );
}

export function App() {
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const init = useApp((s) => s.init);

  useEffect(() => {
    void init();
    return watchSystemTheme(() => useApp.getState().theme);
  }, [init]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
      const st = useApp.getState();
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        st.setPalette(!st.paletteOpen);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        st.setView("settings");
      } else if (!typing && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight") && st.view !== "settings" && !st.paletteOpen && !st.recoveryOpen) {
        // Arrows step the timeline from anywhere outside a text field.
        if (document.activeElement?.getAttribute("role") === "slider") return;
        e.preventDefault();
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        if (e.shiftKey) st.stepDay(dir);
        else st.step(dir);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-elev focus:px-3 focus:py-2">Skip to content</a>
      <Sidebar />
      <main id="main" className="relative z-10 flex min-w-0 flex-1 flex-col">
        <Header />
        <RecoveryBanner />
        <div className="min-h-0 flex-1">{!ready ? null : view === "timeline" ? <TimelineView /> : view === "compare" ? <CompareView /> : <SettingsView />}</div>
        {view !== "settings" && (
          <Scrubber />
        )}
      </main>
      <RecoverySheet />
      <TabPicker />
      <CommandPalette />
      <Onboarding />
      <Toasts />
    </div>
  );
}
