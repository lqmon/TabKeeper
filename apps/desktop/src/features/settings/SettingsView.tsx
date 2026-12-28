// Settings as one ruled column: section names on the left, controls with their explanation on the right. Changes save as you make
// them; the retention panel previews exactly what pruning would delete before you commit to it.
import * as Dialog from "@radix-ui/react-dialog";
import { AppWindow, Bell, Database, Download, Eye, HardDrive, Keyboard, MonitorSmartphone, Palette, Power, Shield, Timer, Trash2, Upload } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { backend, type DocumentsAccess, type NativeReport, type PruneReport, type Settings, type TimelineEntry } from "../../backend";
import { bytes, fmtDay, plural, timeAgo } from "../../lib/format";
import type { ThemeChoice } from "../../lib/theme";
import { installOf, kindOf, sourceLabel } from "../../lib/source";
import { useApp } from "../../store/app";
import { islandHint, useIslandFit } from "../island/fit";
import { browserName } from "../recovery/message";
import { Toggle } from "../timeline/TimelineView";

function Panel({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-8 gap-y-4 border-t border-line/15 py-6 first:border-t-0 lg:grid-cols-[190px_minmax(0,1fr)]" aria-labelledby={`p-${title}`}>
      <h2 id={`p-${title}`} className="flex items-start gap-2.5 text-[15px] font-semibold leading-tight [&_svg]:h-[18px] [&_svg]:w-[18px] [&_svg]:shrink-0 [&_svg]:text-muted">
        {icon}
        {title}
      </h2>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

function Row({ label, hint, children, htmlFor, disabled }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <label htmlFor={htmlFor} className="min-w-0 text-sm">
        <span className={disabled ? "text-faint" : "text-fg"}>{label}</span>
        {hint && <span className="mt-0.5 block max-w-[62ch] text-[13px] leading-relaxed text-muted">{hint}</span>}
      </label>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

/** Greyed out, with the reason, on a computer where the island can't work. */
export function IslandRow({ on, onChange }: { on: boolean; onChange(v: boolean): void }) {
  const fit = useIslandFit();
  const off = fit === "wayland";
  return (
    <Row label="Show the island" hint={islandHint(fit)} disabled={off}>
      <Toggle checked={on && !off} disabled={off} onChange={onChange} label="Show the island" />
    </Row>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line/25 p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`rounded px-3 py-1 text-sm font-medium transition-colors ${value === v ? "bg-accent-strong text-accent-fg" : "text-muted hover:text-fg"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function SettingsView() {
  const saved = useApp((s) => s.settings);
  const status = useApp((s) => s.status);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const save = useApp((s) => s.saveSettings);
  const [draft, setDraft] = useState<Settings | null>(saved);
  const [patterns, setPatterns] = useState((saved?.excludedPatterns ?? []).join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PruneReport | null>(null);

  // Settings also change elsewhere (Pause in the header, tray or extension; setup). Follow them, or the
  // next change made here would save the old values back. Reloads with the same values keep edits in progress.
  const savedKey = saved && JSON.stringify([{ ...saved, retentionBySource: null }, Object.entries(saved.retentionBySource).sort()]);
  const [seenKey, setSeenKey] = useState(savedKey);
  if (saved && savedKey !== seenKey) {
    setSeenKey(savedKey);
    setDraft(saved);
    setPatterns(saved.excludedPatterns.join("\n"));
  }

  // Live "what would be deleted" for the retention values being edited.
  useEffect(() => {
    if (!draft) return;
    const t = setTimeout(() => void backend.prunePreview(draft.retentionDays, draft.maxSnapshots, draft.retentionBySource).then(setPreview), 150);
    return () => clearTimeout(t);
  }, [draft?.retentionDays, draft?.maxSnapshots, draft?.retentionBySource, draft]);

  if (!draft) return null;
  const commit = async (next: Settings) => {
    setDraft(next);
    try {
      await save(next);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => void commit({ ...draft, [k]: v });

  return (
    <div className="h-full overflow-y-auto px-6 pb-10 pt-5">
      <h1 className="wide text-[26px] font-bold leading-tight">Settings</h1>
      <p className="mb-4 mt-1 text-sm text-muted">Changes save immediately.</p>
      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-missing/30 bg-missing/10 px-4 py-2 text-sm text-missing">
          {error}
        </p>
      )}
      <div className="max-w-[900px] rounded-folder bg-elev px-7">
        <Panel icon={<Eye />} title="Tracking">
          <Row label="Pause tracking" hint="Stops recording in every paired browser. The tray and the extension popups follow this switch.">
            <Toggle checked={draft.paused} onChange={(v) => set("paused", v)} label="Pause tracking" />
          </Row>
          <Row label="Heartbeat" hint="How often a browser sends a snapshot when nothing changed. Tab changes are always saved within about 2 seconds.">
            <select
              aria-label="Heartbeat interval"
              value={draft.heartbeatSeconds}
              onChange={(e) => set("heartbeatSeconds", Number(e.target.value))}
              className="field"
            >
              {[30, 60, 120, 300, 900].map((s) => (
                <option key={s} value={s}>{s < 60 ? `${s} seconds` : plural(s / 60, "minute")}</option>
              ))}
            </select>
          </Row>
          <Row label="Include browser pages" hint="Settings, extensions and other chrome:// or about: pages. New-tab pages are never recorded.">
            <Toggle checked={draft.includeInternalPages} onChange={(v) => set("includeInternalPages", v)} label="Include browser pages" />
          </Row>
          <Row label="Include private windows" hint={<>Also needs “Allow in private/incognito” for the extension in the browser. Both must be on.</>}>
            <Toggle checked={draft.includePrivateWindows} onChange={(v) => set("includePrivateWindows", v)} label="Include private windows" />
          </Row>
          <Row label="Record running apps" hint="Saves which apps were open with each snapshot, so you can launch them again later. Launching one starts only the app; its documents come back through “Record documents” below.">
            <Toggle checked={draft.trackApps} onChange={(v) => set("trackApps", v)} label="Record running apps" />
          </Row>
          <Row
            label="Record documents open in other apps"
            hint="Files open in apps like Preview, Pages or Word, kept as “This computer” so the ones missing after a restart reopen in the same app. Programs and scripts are never reopened. Needs “Record running apps”."
          >
            <Toggle checked={draft.trackDocuments} onChange={(v) => set("trackDocuments", v)} label="Record documents open in other apps" />
          </Row>
          {draft.trackDocuments && draft.trackApps && <DocumentsAccessRow />}
        </Panel>

        <Panel icon={<Shield />} title="Privacy">
          <Row
            label="Strip query strings"
            hint="Removes everything after “?” and “#” before saving. More private (no search terms or tokens on disk), but some pages won't reopen correctly without their parameters."
          >
            <Toggle checked={draft.stripQueryStrings} onChange={(v) => set("stripQueryStrings", v)} label="Strip query strings" />
          </Row>
          <div>
            <label htmlFor="excluded" className="text-sm text-fg">Never record these sites</label>
            <p className="mb-2 mt-0.5 text-xs leading-relaxed text-muted">
              One per line: <code className="font-mono">bank.com</code> (and subdomains), <code className="font-mono">*.health.*</code>, <code className="font-mono">mail.example.com/u/*</code>, or <code className="font-mono">re:token=</code>. Good candidates: your bank, email and health sites. Applies to new snapshots; history already saved stays.
            </p>
            <textarea
              id="excluded"
              value={patterns}
              onChange={(e) => setPatterns(e.target.value)}
              onBlur={() => void commit({ ...draft, excludedPatterns: patterns.split("\n").map((p) => p.trim()).filter(Boolean) })}
              rows={4}
              spellCheck={false}
              placeholder={"mybank.com\nmail.example.com"}
              className="w-full rounded-md border border-line/25 bg-transparent px-3 py-2 font-mono text-xs text-fg placeholder:text-faint focus:border-accent/50 focus:outline-none"
            />
          </div>
          <div className="rounded-md bg-line/[0.06] p-3 text-[13px] leading-relaxed text-muted">
            Browsing history is sensitive. TabKeeper keeps it only on this computer, readable only by your user account, and never sends it anywhere. It lives in
            <code className="mt-1 block break-all font-mono text-fg">{status?.dataDir}</code>
          </div>
        </Panel>

        <Panel icon={<Timer />} title="History">
          <Row label="Keep snapshots for" hint="For every source without its own setting below." htmlFor="ret">
            <div className="flex items-center gap-2">
              <input id="ret" type="range" min={1} max={365} value={draft.retentionDays} onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })} onPointerUp={() => void commit(draft)} onKeyUp={() => void commit(draft)} className="w-36 accent-[rgb(var(--accent-strong))]" />
              <span className="nums w-16 text-right text-sm">{plural(draft.retentionDays, "day")}</span>
            </div>
          </Row>
          <SourceRetention
            value={draft.retentionBySource}
            fallback={draft.retentionDays}
            onChange={(v) => void commit({ ...draft, retentionBySource: v })}
          />
          <Row label="At most" htmlFor="max">
            <div className="flex items-center gap-2">
              <input id="max" type="number" min={10} max={1000000} step={100} value={draft.maxSnapshots} onChange={(e) => setDraft({ ...draft, maxSnapshots: Math.max(10, Number(e.target.value) || 10) })} onBlur={() => void commit(draft)} className="field nums w-24 text-right" />
              <span className="text-sm text-muted">snapshots</span>
            </div>
          </Row>
          <div className="rounded-md bg-line/[0.06] p-3 text-sm" aria-live="polite">
            {preview ? (
              preview.snapshots === 0 ? (
                <span className="text-muted">Nothing would be deleted. All {plural(preview.totalSnapshots, "snapshot")} are kept.</span>
              ) : (
                <>
                  <span className="font-medium text-fg">
                    This would delete {plural(preview.snapshots, "snapshot")} ({plural(preview.tabs, "tab")}) of {preview.totalSnapshots}.
                  </span>
                  {preview.oldestKept && <span className="block text-muted">History would start on {fmtDay(preview.oldestKept)}.</span>}
                </>
              )
            ) : (
              <span className="text-faint">Calculating…</span>
            )}
            <span className="mt-1 block text-xs text-faint">Pinned snapshots, the newest snapshot of each source and the last one before each restart are always kept. Pruning runs at launch and once a day.</span>
          </div>
          <Row label="Database size" hint="Includes the write-ahead log.">
            <span className="nums inline-flex items-center gap-1.5 text-sm text-muted"><Database className="h-3.5 w-3.5" aria-hidden />{bytes(status?.dbSizeBytes ?? 0)}</span>
          </Row>
        </Panel>

        <Panel icon={<Bell />} title="Notifications">
          <Row label="Notify me when tabs go missing" hint="After a browser restart that loses or breaks tabs. Nothing is ever reopened without your click.">
            <Toggle checked={draft.notifications} onChange={(v) => set("notifications", v)} label="Notify me when tabs go missing" />
          </Row>
        </Panel>

        <Panel icon={<MonitorSmartphone />} title="Browsers and editors">
          {(status?.clients ?? []).length === 0 && <p className="text-sm text-muted">Nothing is paired yet.</p>}
          {status?.clients.map((c) => (
            <Row
              key={c.id}
              label={`${c.kind === "editor" ? (c.name?.split(" · ")[0] ?? "Editor") : browserName(c.browser)}, extension ${c.extensionVersion}`}
              hint={c.lastSeenAt ? `Last heard from ${timeAgo(c.lastSeenAt)}` : "Not heard from yet"}
            >
              <span className="font-mono text-[11px] text-faint">{c.id.slice(0, 14)}</span>
            </Row>
          ))}
          <button className="btn" onClick={() => useApp.getState().setOnboarding(true)}>Pair a browser or editor…</button>
        </Panel>

        <NativeBrowsersPanel value={draft.nativeBrowsers} onChange={(v) => void commit({ ...draft, nativeBrowsers: v })} />

        <Panel icon={<Palette />} title="Appearance">
          <Row label="Theme" hint="System follows your OS setting.">
            <Segmented<ThemeChoice> label="Theme" value={theme} onChange={setTheme} options={[["system", "System"], ["dark", "Dark"], ["light", "Light"]]} />
          </Row>
          <IslandRow on={draft.island} onChange={(v) => set("island", v)} />
        </Panel>

        <Panel icon={<Power />} title="System">
          <Row label="Open at login" hint="Starts TabKeeper in the tray when you log in, so no browser restart goes unnoticed.">
            <Toggle checked={draft.launchAtLogin} onChange={(v) => set("launchAtLogin", v)} label="Open at login" />
          </Row>
          <p className="text-xs text-faint">Closing the window keeps TabKeeper running in the tray. Quit it from the tray menu.</p>
        </Panel>

        <Panel icon={<Keyboard />} title="Shortcuts">
          <ShortcutRow label="Open search from anywhere" value={draft.shortcutPalette} onSave={(v) => void commit({ ...draft, shortcutPalette: v })} />
          <ShortcutRow label="Snapshot now from anywhere" value={draft.shortcutSnapshot} onSave={(v) => void commit({ ...draft, shortcutSnapshot: v })} />
          <p className="text-xs text-faint">
            Written like <code className="font-mono">CmdOrCtrl+Alt+K</code>; leave empty to turn off. System-wide shortcuts don't work under Wayland on Linux.
          </p>
          {[
            ["Search and commands (in the app)", "⌘/Ctrl K"],
            ["Step through snapshots", "← →"],
            ["Jump a day", "⇧ ← / ⇧ →"],
            ["First / newest snapshot", "Home / End"],
            ["Settings", "⌘/Ctrl ,"],
          ].map(([a, k]) => (
            <Row key={a} label={a!}>
              <span className="kbd">{k}</span>
            </Row>
          ))}
        </Panel>

        <DataPanel />
      </div>
    </div>
  );
}

const RETENTION_CHOICES = [1, 3, 7, 14, 30, 90, 180, 365];

/** Retention key for a timeline source: editor windows share their install's setting. */
function retentionKey(e: TimelineEntry): string {
  return kindOf(e) === "editor" ? installOf(e.clientId) : e.clientId;
}

/** Per-source "remember for". Sources come from the history, so only ones seen so far are listed. */
function SourceRetention({ value, fallback, onChange }: { value: Record<string, number>; fallback: number; onChange(v: Record<string, number>): void }) {
  const timeline = useApp((s) => s.timeline);
  const sources = new Map<string, string>();
  for (const e of timeline) {
    if (e.clientId === "simulated-client") continue;
    const key = retentionKey(e);
    const label = kindOf(e) === "editor" ? `${sourceLabel(e).split(" · ")[0]} (all windows)` : sourceLabel(e);
    if (!sources.has(key)) sources.set(key, label);
  }
  if (sources.size === 0) return null;
  return (
    <div>
      <div className="text-sm text-fg">Remember per source</div>
      <p className="mb-2 mt-0.5 text-xs leading-relaxed text-muted">How long each browser, editor or this computer's documents are kept. Shorter for documents, longer for research tabs.</p>
      <div className="space-y-1.5">
        {[...sources].map(([key, label]) => (
          <div key={key} className="flex items-center justify-between gap-4 text-sm">
            <span className="min-w-0 truncate text-muted" title={label}>{label}</span>
            <select
              aria-label={`Remember ${label} for`}
              value={value[key] ?? ""}
              onChange={(e) => {
                const next = { ...value };
                if (e.target.value === "") delete next[key];
                else next[key] = Number(e.target.value);
                onChange(next);
              }}
              className="field"
            >
              <option value="">Default ({plural(fallback, "day")})</option>
              {RETENTION_CHOICES.map((d) => (
                <option key={d} value={d}>{plural(d, "day")}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

/** macOS needs the Accessibility permission to see which document each window shows. */
function DocumentsAccessRow() {
  const [access, setAccess] = useState<DocumentsAccess | null>(null);
  useEffect(() => {
    void backend.documentsAccess().then(setAccess);
    // The permission is granted in System Settings; check again when the user comes back.
    const onFocus = () => void backend.documentsAccess().then(setAccess);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  if (!access || access === "granted") return null;
  if (access === "recentFiles") {
    return (
      <p className="rounded-md bg-line/[0.06] p-3 text-[13px] leading-relaxed text-muted">
        TabKeeper matches each window's title to the files in Windows' Recent items, so it sees a document when its name is in the title and it was opened recently. Files opened by a
        program without a name in the title, or kept out of Recent items (Settings › Personalization › Start), aren't seen.
      </p>
    );
  }
  if (access === "limited") {
    return <p className="rounded-md bg-line/[0.06] p-3 text-[13px] leading-relaxed text-muted">On this system TabKeeper only sees files that were passed to an app when it started (for example by double-clicking them). Files opened later from inside the app aren't seen.</p>;
  }
  return (
    <div className="rounded-md border border-suspect/50 p-3 text-[13px] leading-relaxed text-muted">
      <span className="block text-sm text-fg">Allow TabKeeper to see open documents</span>
      macOS asks for the Accessibility permission. TabKeeper uses it only to read which file each window shows; it never clicks, types or reads window contents.
      <div className="mt-2">
        <button className="btn" onClick={() => void backend.requestDocumentsAccess().then(setAccess)}>Open the permission prompt</button>
      </div>
    </div>
  );
}

const NATIVE_TEXT: Record<NativeReport["browsers"][number]["state"], string> = {
  off: "Off",
  waiting: "Checking…",
  notRunning: "Not running",
  ok: "Reading",
  extension: "Using the extension instead",
  denied: "Not allowed yet",
  failed: "Didn't answer",
};

/** Windows wording where it differs: there the browser's session files are read. */
const NATIVE_TEXT_FILES: Partial<typeof NATIVE_TEXT> = {
  waiting: "Waiting for it to save its tabs",
  failed: "Couldn't read its tabs",
};

/** Browsers read without the extension: over Apple Events on macOS, from session files on Windows. */
function NativeBrowsersPanel({ value, onChange }: { value: string[]; onChange(v: string[]): void }) {
  const [report, setReport] = useState<NativeReport | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => void backend.nativeBrowsers().then((r) => alive && setReport(r));
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [value]);
  if (!report?.supported) return null;
  const denied = report.browsers.some((b) => b.state === "denied");
  const files = report.method === "sessionFiles";
  const text = (s: NativeReport["browsers"][number]["state"]) => (files && NATIVE_TEXT_FILES[s]) || NATIVE_TEXT[s];
  return (
    <Panel icon={<AppWindow />} title="Browsers without the extension">
      {files ? (
        <p className="text-xs leading-relaxed text-muted">
          TabKeeper can read the tabs of these browsers from the files they keep to restore your session, so you don't need to install the extension. Nothing is sent to the browser.
          TabKeeper only reads window and tab addresses and titles. A browser saves this file every few seconds, so the newest tab can take a moment to show up, and Chrome-based browsers
          sometimes save a tab before its title. Missing tabs reopen in the same browser, though not in their original windows.
        </p>
      ) : (
        <p className="text-xs leading-relaxed text-muted">
          TabKeeper can read the tabs of these browsers directly, so you don't need to install the extension. macOS asks once per browser (“TabKeeper wants to control Safari”).
          TabKeeper only reads window and tab addresses and titles. Missing tabs reopen in the same browser, though not in their original windows. Firefox can't be read this way.
        </p>
      )}
      {report.browsers.map((b) => (
        <Row
          key={b.id}
          label={b.name}
          hint={
            b.enabled ? (
              <span className={b.state === "denied" || b.state === "failed" ? "text-suspect" : undefined}>
                {text(b.state)}
                {b.state === "ok" && b.tabs !== null ? ` ${b.tabs} ${b.tabs === 1 ? "tab" : "tabs"}` : ""}
              </span>
            ) : undefined
          }
        >
          <Toggle
            checked={value.includes(b.id)}
            onChange={(on) => onChange(on ? [...value, b.id] : value.filter((x) => x !== b.id))}
            label={`Read ${b.name} without the extension`}
          />
        </Row>
      ))}
      {denied && (
        <p className="rounded-md border border-suspect/50 p-3 text-[13px] leading-relaxed text-muted">
          To allow it later: System Settings › Privacy &amp; Security › Automation › TabKeeper, then turn on the browser.
        </p>
      )}
      <p className="text-xs text-faint">If a browser also has the extension, the extension is used and this is skipped. Tabs are read every 15 seconds while the browser is open.</p>
    </Panel>
  );
}

function ShortcutRow({ label, value, onSave }: { label: string; value: string; onSave(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const id = `sc-${label}`;
  return (
    <Row label={label} htmlFor={id}>
      <input
        id={id}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onSave(v.trim())}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        spellCheck={false}
        placeholder="off"
        className="field w-52"
      />
    </Row>
  );
}

function DataPanel() {
  const toast = useApp((s) => s.toast);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const exportIt = async () => {
    try {
      const n = await backend.exportHistory();
      if (n !== null) toast({ text: `Exported ${plural(n, "snapshot")}. The file holds your browsing history; keep it somewhere private.` }, 5000);
    } catch (e) {
      toast({ text: `Export failed: ${String(e)}`, tone: "error" });
    }
  };
  const importIt = async () => {
    try {
      const r = await backend.importHistory();
      if (!r) return;
      toast({ text: `Imported ${plural(r.snapshotsAdded, "snapshot")}${r.snapshotsSkipped ? `, ${r.snapshotsSkipped} already here` : ""}${r.tabsExcluded ? `, ${plural(r.tabsExcluded, "excluded tab")} left out` : ""}.` }, 5000);
      if (r.snapshotsAdded && r.snapshotsExpiring) {
        toast({ text: `${plural(r.snapshotsExpiring, "snapshot")} will be deleted at the next cleanup, because of your History limits. To keep them, raise “Keep snapshots for” or “At most” now.`, tone: "warn" }, 20_000);
      }
      await useApp.getState().refresh();
    } catch (e) {
      toast({ text: `Import failed: ${String(e)}`, tone: "error" });
    }
  };
  const deleteAll = async () => {
    await backend.deleteAllData("delete");
    setConfirmOpen(false);
    setTyped("");
    useApp.setState({ snapshot: null, selectedId: null, recovery: null });
    await useApp.getState().refresh();
    useApp.getState().setOnboarding(true);
    toast({ text: "All TabKeeper data was deleted. Pair your browsers again to start over." }, 5000);
  };
  return (
    <Panel icon={<HardDrive />} title="Your data">
      <Row label="Export history" hint="Every snapshot, tab and app as one JSON file. Settings are not included.">
        <button className="btn" onClick={() => void exportIt()}><Download className="h-4 w-4" aria-hidden /> Export…</button>
      </Row>
      <Row label="Import history" hint="Adds snapshots from an export. Ones already here are skipped; your excluded sites and “Strip query strings” are applied, and so are your History limits at the next cleanup.">
        <button className="btn" onClick={() => void importIt()}><Upload className="h-4 w-4" aria-hidden /> Import…</button>
      </Row>
      <Row label="Delete all data" hint="Removes the database, its journal files and the favicon cache, forgets paired browsers and resets settings. This cannot be undone.">
        <button className="btn border-missing/60 text-missing hover:bg-missing/10" onClick={() => setConfirmOpen(true)}><Trash2 className="h-4 w-4" aria-hidden /> Delete all…</button>
      </Row>
      <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-well/85" />
          <Dialog.Content className="sheet fixed left-1/2 top-1/2 z-50 w-[min(440px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-xl p-6">
            <Dialog.Title className="text-lg font-semibold text-missing">Delete all TabKeeper data?</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm text-muted">
              Every snapshot, tab, favicon and recorded app is removed from this computer, paired browsers must pair again, and settings go back to their defaults. Export first if you might want it back.
            </Dialog.Description>
            <label className="mt-4 block text-sm">
              Type <strong className="font-mono">delete</strong> to confirm
              <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 w-full rounded-md border border-line/25 bg-elev px-3 py-2 font-mono text-sm" />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <Dialog.Close className="btn">Cancel</Dialog.Close>
              <button className="btn border-transparent bg-missing text-bg hover:bg-missing hover:brightness-110 disabled:opacity-40" disabled={typed.trim().toLowerCase() !== "delete"} onClick={() => void deleteAll()}>
                <Trash2 className="h-4 w-4" aria-hidden /> Delete everything
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Panel>
  );
}
