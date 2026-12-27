// Cmd/Ctrl+K: search every tab across history (FTS5 on the backend, debounced), jump to a
// snapshot, or run an action. Results show when the page was last open and the matched words.
import { Command } from "cmdk";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Clock, Download, GitCompare, Moon, PanelTop, Pause, Pin, Play, RotateCcw, Search, Settings, Sun, Unlink } from "lucide-react";
import { Children, type ReactNode, useEffect, useState } from "react";
import { backend, type SearchHit } from "../../backend";
import { Favicon } from "../../components/Favicon";
import { domainOf, fmtFull, timeAgo } from "../../lib/format";
import { useMotionSafe } from "../../lib/motion";
import { useIslandFit } from "../island/fit";
import { useApp } from "../../store/app";

/** Wraps matched ranges in <mark>. Ranges are UTF-16 indices (the backend converts them). */
export function Highlight({ text, ranges }: { text: string; ranges: [number, number][] }) {
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    if (s < at || e > text.length) continue;
    out.push(text.slice(at, s));
    out.push(
      <mark key={s} className="rounded-[3px] bg-accent/25 px-[1px] text-fg">
        {text.slice(s, e)}
      </mark>,
    );
    at = e;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

/** Pages are already matched by the backend. A command shows when each typed word starts one of its words. */
const matches = (value: string, search: string) =>
  value.startsWith("hit-") || search.toLowerCase().trim().split(/\s+/).every((w) => ` ${value.toLowerCase()}`.includes(` ${w}`)) ? 1 : 0;

function Item({ onSelect, icon, children, hint, value, disabled }: { onSelect(): void; icon: ReactNode; children: ReactNode; hint?: ReactNode; value: string; disabled?: boolean }) {
  return (
    <Command.Item
      value={`${value} ${Children.toArray(children).join("")}`}
      disabled={disabled}
      onSelect={onSelect}
      className="flex cursor-default items-center gap-3 rounded-md px-3 py-2.5 text-sm text-fg data-[disabled=true]:text-faint data-[selected=true]:bg-accent/15 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0 [&_svg]:text-muted"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-xs text-faint">{hint}</span>}
    </Command.Item>
  );
}

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const setOpen = useApp((s) => s.setPalette);
  const timeline = useApp((s) => s.timeline);
  const status = useApp((s) => s.status);
  const selectedId = useApp((s) => s.selectedId);
  const theme = useApp((s) => s.theme);
  const settings = useApp((s) => s.settings);
  const fit = useIslandFit();
  const { reduce } = useMotionSafe();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  useEffect(() => {
    if (!q.trim()) {
      setHits([]);
      return;
    }
    setSearching(true);
    let live = true;
    // 120 ms debounce: fast typists do not fire a query per keystroke.
    const t = setTimeout(async () => {
      const r = await backend.search(q, 100);
      if (!live) return;
      setHits(r);
      setSearching(false);
      void useApp.getState().loadFavicons(r.map((h) => h.faviconId));
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };
  const st = useApp.getState();
  const jump = (id: number) => run(() => {
    st.setView("timeline");
    void st.select(id);
  });
  const newest = timeline[timeline.length - 1];
  const lastPreClose = [...timeline].reverse().find((e) => e.isPreClose);
  const pinned = timeline.filter((e) => e.isPinned).slice(-5).reverse();

  return (
    <AnimatePresence>
      {open && (
        <Command.Dialog
          open={open}
          onOpenChange={setOpen}
          label="Command palette"
          filter={matches}
          overlayClassName="fixed inset-0 z-40 bg-well/70"
          contentClassName="fixed left-1/2 top-[14vh] z-50 w-[min(640px,92vw)] -translate-x-1/2"
        >
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 520, damping: 36 }}
            className="sheet overflow-hidden rounded-xl"
          >
            <div className="flex items-center gap-3 border-b border-line/[0.08] px-4">
              <Search className="h-4 w-4 text-faint" aria-hidden />
              <Command.Input
                value={q}
                onValueChange={setQ}
                placeholder="Search every tab and file you've had open, or type a command…"
                className="h-14 flex-1 bg-transparent text-[15px] text-fg placeholder:text-faint focus:outline-none"
              />
              <span className="kbd">esc</span>
            </div>
            <Command.List className="max-h-[56vh] overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted">
                {searching ? "Searching…" : q.trim() ? "Nothing in your history matches that." : "Nothing here."}
              </Command.Empty>
              <Command.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-faint">
                <Item value="snapshot now" icon={<Camera />} onSelect={() => run(st.snapshotNow)}>Snapshot now</Item>
                <Item value={status?.paused ? "resume tracking" : "pause tracking"} icon={status?.paused ? <Play /> : <Pause />} onSelect={() => run(() => void st.setPaused(!status?.paused))}>
                  {status?.paused ? "Resume tracking" : "Pause tracking"}
                </Item>
                {selectedId !== null && newest && newest.id !== selectedId && (
                  <Item value="compare with now" icon={<GitCompare />} onSelect={() => run(() => st.openCompare(selectedId, newest.id))}>Compare selected snapshot with now</Item>
                )}
                {selectedId !== null && (
                  <Item value="pin snapshot" icon={<Pin />} onSelect={() => run(() => void st.togglePin(selectedId))}>Pin or unpin selected snapshot</Item>
                )}
                {st.recovery && st.recovery.recovery.status === "open" && (
                  <Item value="review missing tabs recovery" icon={<Unlink />} onSelect={() => run(() => useApp.setState({ recoveryOpen: true }))}>Review missing tabs</Item>
                )}
                <Item value="restore snapshot" icon={<RotateCcw />} onSelect={() => run(() => document.querySelector<HTMLButtonElement>("[data-restore]")?.click())}>Restore selected snapshot…</Item>
                <Item value="export history backup json" icon={<Download />} onSelect={() => run(() => void backend.exportHistory().then((n) => n !== null && st.toast({ text: `Exported ${n} snapshots.` })))}>Export history…</Item>
                <Item value="open settings preferences" icon={<Settings />} onSelect={() => run(() => st.setView("settings"))} hint={<span className="kbd">⌘ ,</span>}>Open settings</Item>
                {settings && (
                  <Item value="island show hide top of screen notch" disabled={fit === "wayland"} hint={fit === "wayland" ? "Not available on this computer" : undefined} icon={<PanelTop />} onSelect={() => run(() => void st.saveSettings({ ...settings, island: !settings.island }))}>
                    {settings.island && fit !== "wayland" ? "Hide the island" : "Show the island"}
                  </Item>
                )}
                <Item value="toggle theme dark light" icon={theme === "light" ? <Moon /> : <Sun />} onSelect={() => run(() => st.setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light"))}>
                  Switch to {document.documentElement.dataset.theme === "light" ? "dark" : "light"} theme
                </Item>
              </Command.Group>
              <Command.Group heading="Jump to" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-faint">
                {newest && <Item value="newest now latest" icon={<Clock />} onSelect={() => jump(newest.id)} hint={timeAgo(newest.createdAt)}>Now</Item>}
                {lastPreClose && (
                  <Item value="before last restart pre-close" icon={<Unlink />} onSelect={() => jump(lastPreClose.id)} hint={timeAgo(lastPreClose.createdAt)}>Just before the last browser restart</Item>
                )}
                {pinned.map((p) => (
                  <Item key={p.id} value={`pinned ${p.note ?? ""} ${p.id}`} icon={<Pin />} onSelect={() => jump(p.id)} hint={timeAgo(p.createdAt)}>
                    {p.note ?? `Pinned, ${fmtFull(p.createdAt)}`}
                  </Item>
                ))}
              </Command.Group>
              {q.trim() && hits.length > 0 && (
                <Command.Group heading={`${hits.length}${hits.length === 100 ? "+" : ""} pages`} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-faint">
                  {hits.map((h) => (
                    <Command.Item
                      key={h.tabId}
                      value={`hit-${h.tabId}`}
                      onSelect={() => jump(h.snapshotId)}
                      className="flex cursor-default items-center gap-3 rounded-md px-3 py-2 data-[selected=true]:bg-accent/15"
                    >
                      <Favicon faviconId={h.faviconId} url={h.url} size={18} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm text-fg">
                          <Highlight text={h.title || domainOf(h.url)} ranges={h.title ? h.titleMatches : []} />
                        </div>
                        <div className="narrow truncate text-xs text-faint">
                          <Highlight text={h.url} ranges={h.urlMatches} />
                        </div>
                      </div>
                      <div className="nums shrink-0 text-right text-xs text-faint" title={fmtFull(h.createdAt)}>
                        {timeAgo(h.createdAt)}
                        {h.seenIn > 1 && <div className="text-[11px]">in {h.seenIn} snapshots</div>}
                      </div>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
            </Command.List>
            <div className="flex items-center gap-3 border-t border-line/[0.08] px-4 py-2 text-[11px] text-faint">
              <span><span className="kbd">↑</span> <span className="kbd">↓</span> move</span>
              <span><span className="kbd">↵</span> open</span>
              <span className="flex-1" />
              <span>Search runs on this computer only</span>
            </div>
          </motion.div>
        </Command.Dialog>
      )}
    </AnimatePresence>
  );
}
