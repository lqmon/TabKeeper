// Settings as grouped panels with the explanation next to each control. Changes save as you make
// them; the retention panel previews exactly what pruning would delete before you commit to it.
import { Bell, Database, Eye, Keyboard, MonitorSmartphone, Palette, Shield, Timer } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { backend, type PruneReport, type Settings } from "../../backend";
import { bytes, fmtDay, plural, timeAgo } from "../../lib/format";
import type { ThemeChoice } from "../../lib/theme";
import { useApp } from "../../store/app";
import { browserName } from "../recovery/message";
import { Toggle } from "../timeline/TimelineView";

function Panel({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="glass rounded-panel p-5" aria-labelledby={`p-${title}`}>
      <h2 id={`p-${title}`} className="mb-4 flex items-center gap-2 text-sm font-semibold [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-accent">
        {icon}
        {title}
      </h2>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Row({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <label htmlFor={htmlFor} className="min-w-0 text-sm">
        <span className="text-fg">{label}</span>
        {hint && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{hint}</span>}
      </label>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-line/10 bg-line/5 p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`rounded-[10px] px-3 py-1 text-xs font-medium transition-colors ${value === v ? "bg-elev text-fg shadow-card" : "text-muted hover:text-fg"}`}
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

  useEffect(() => {
    if (saved && !draft) {
      setDraft(saved);
      setPatterns(saved.excludedPatterns.join("\n"));
    }
  }, [saved, draft]);

  // Live "what would be deleted" for the retention values being edited.
  useEffect(() => {
    if (!draft) return;
    const t = setTimeout(() => void backend.prunePreview(draft.retentionDays, draft.maxSnapshots).then(setPreview), 150);
    return () => clearTimeout(t);
  }, [draft?.retentionDays, draft?.maxSnapshots, draft]);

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
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mb-5 text-sm text-muted">Changes save immediately.</p>
      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-missing/30 bg-missing/10 px-4 py-2 text-sm text-missing">
          {error}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel icon={<Eye />} title="Tracking">
          <Row label="Pause tracking" hint="Stops recording in every paired browser. The tray and the extension popups follow this switch.">
            <Toggle checked={draft.paused} onChange={(v) => set("paused", v)} label="Pause tracking" />
          </Row>
          <Row label="Heartbeat" hint="How often a browser sends a snapshot when nothing changed. Tab changes are always saved within about 2 seconds.">
            <select
              aria-label="Heartbeat interval"
              value={draft.heartbeatSeconds}
              onChange={(e) => set("heartbeatSeconds", Number(e.target.value))}
              className="rounded-lg border border-line/10 bg-elev px-2 py-1 text-sm"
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
              className="w-full rounded-xl border border-line/10 bg-elev/70 px-3 py-2 font-mono text-xs text-fg placeholder:text-faint focus:border-accent/50 focus:outline-none"
            />
          </div>
          <div className="rounded-xl bg-line/[0.04] p-3 text-xs leading-relaxed text-muted">
            Browsing history is sensitive. TabKeeper keeps it only on this computer, readable only by your user account, and never sends it anywhere. It lives in
            <code className="mt-1 block break-all font-mono text-fg">{status?.dataDir}</code>
          </div>
        </Panel>

        <Panel icon={<Timer />} title="History">
          <Row label="Keep snapshots for" htmlFor="ret">
            <div className="flex items-center gap-2">
              <input id="ret" type="range" min={1} max={365} value={draft.retentionDays} onChange={(e) => setDraft({ ...draft, retentionDays: Number(e.target.value) })} onPointerUp={() => void commit(draft)} onKeyUp={() => void commit(draft)} className="w-36 accent-[rgb(var(--accent-strong))]" />
              <span className="nums w-16 text-right text-sm">{plural(draft.retentionDays, "day")}</span>
            </div>
          </Row>
          <Row label="At most" htmlFor="max">
            <div className="flex items-center gap-2">
              <input id="max" type="number" min={10} max={1000000} step={100} value={draft.maxSnapshots} onChange={(e) => setDraft({ ...draft, maxSnapshots: Math.max(10, Number(e.target.value) || 10) })} onBlur={() => void commit(draft)} className="nums w-24 rounded-lg border border-line/10 bg-elev px-2 py-1 text-right text-sm" />
              <span className="text-sm text-muted">snapshots</span>
            </div>
          </Row>
          <div className="rounded-xl border border-line/10 p-3 text-sm" aria-live="polite">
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
            <span className="mt-1 block text-xs text-faint">Pinned snapshots and the last snapshot before each browser restart are always kept. Pruning runs at launch and once a day.</span>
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

        <Panel icon={<MonitorSmartphone />} title="Browsers">
          {(status?.clients ?? []).length === 0 && <p className="text-sm text-muted">No browser is paired yet.</p>}
          {status?.clients.map((c) => (
            <Row key={c.id} label={`${browserName(c.browser)} · extension ${c.extensionVersion}`} hint={c.lastSeenAt ? `Last heard from ${timeAgo(c.lastSeenAt)}` : "Not heard from yet"}>
              <span className="font-mono text-[11px] text-faint">{c.id.slice(0, 14)}</span>
            </Row>
          ))}
          <button className="btn" onClick={() => useApp.getState().setOnboarding(true)}>Pair another browser…</button>
        </Panel>

        <Panel icon={<Palette />} title="Appearance">
          <Row label="Theme" hint="System follows your OS setting.">
            <Segmented<ThemeChoice> label="Theme" value={theme} onChange={setTheme} options={[["system", "System"], ["dark", "Dark"], ["light", "Light"]]} />
          </Row>
        </Panel>

        <Panel icon={<Keyboard />} title="Shortcuts">
          {[
            ["Search and commands", "⌘/Ctrl K"],
            ["Step through snapshots", "← →  (timeline focused)"],
            ["Jump a day", "⇧ ← / ⇧ →"],
            ["First / newest snapshot", "Home / End"],
            ["Settings", "⌘/Ctrl ,"],
          ].map(([a, k]) => (
            <Row key={a} label={a!}>
              <span className="kbd">{k}</span>
            </Row>
          ))}
          <p className="text-xs text-faint">System-wide shortcuts (snapshot now, open the palette from anywhere) arrive with the tray in Phase 5.</p>
        </Panel>
      </div>
    </div>
  );
}
