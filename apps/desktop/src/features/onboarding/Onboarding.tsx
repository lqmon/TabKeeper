// First run, three short steps: install the extension, pair it (live detection the moment the
// extension pairs), optionally exclude sites. Can be reopened from Settings to pair another browser.
import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, LoaderCircle, Puzzle, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import type { Status } from "../../backend/types";
import { AppIcon } from "../../components/Art";
import { useMotionSafe } from "../../lib/motion";
import { useApp } from "../../store/app";

const STEPS = ["Install", "Pair", "Privacy"] as const;

const lastPairedAt = (status: Status | null) => Math.max(0, ...(status?.clients.map((c) => c.pairedAt) ?? []));

const SUGGESTED = [
  ["Banking", "re:^https://[^/]*(bank|banking)[^/]*/"],
  ["Email", "mail.google.com"],
  ["Health", "*.health.*"],
  ["Password managers", "re:^https://[^/]*(1password|bitwarden|lastpass)\\."],
] as const;

function Steps({ at }: { at: number }) {
  return (
    <ol className="flex items-center gap-2 text-xs" aria-label="Setup progress">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === at ? "step" : undefined}>
          <span className={`grid h-6 w-6 place-items-center rounded-full border text-[11px] font-semibold ${i < at ? "border-restored/50 bg-restored/15 text-restored" : i === at ? "border-accent bg-accent/15 text-accent" : "border-line/15 text-faint"}`}>
            {i < at ? <Check className="h-3.5 w-3.5" aria-label="done" /> : i + 1}
          </span>
          <span className={i === at ? "text-fg" : "text-faint"}>{s}</span>
          {i < STEPS.length - 1 && <span className="h-px w-6 bg-line/15" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export function Onboarding() {
  const open = useApp((s) => s.onboardingOpen);
  const setOpen = useApp((s) => s.setOnboarding);
  const status = useApp((s) => s.status);
  const settings = useApp((s) => s.settings);
  const { reduce } = useMotionSafe();
  const [step, setStep] = useState(0);
  const [browser, setBrowser] = useState<"chromium" | "firefox" | "editor">("chromium");
  const [code, setCode] = useState(status?.pairing.code ?? "");
  const [connected, setConnected] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const pairedAtOpen = useRef(0);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setConnected(false);
    pairedAtOpen.current = lastPairedAt(useApp.getState().status);
    setCode(useApp.getState().status?.pairing.code ?? "");
  }, [open]);

  // Live detection: something paired since opening, a new client or a known one again (via the `paired` server event refreshing status).
  const pairedAt = lastPairedAt(status);
  useEffect(() => {
    if (open && step === 1 && pairedAt > pairedAtOpen.current) setConnected(true);
  }, [pairedAt, open, step]);
  useEffect(() => {
    if (!open || step !== 1 || connected) return;
    const t = setInterval(() => void useApp.getState().refresh(), 1500);
    return () => clearInterval(t);
  }, [open, step, connected]);

  const finish = async () => {
    if (settings && chosen.size) {
      await useApp.getState().saveSettings({ ...settings, excludedPatterns: [...new Set([...settings.excludedPatterns, ...chosen])] });
    }
    setOpen(false);
  };
  const slide = reduce ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } } : { initial: { opacity: 0, x: 24 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -24 } };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-well/85" />
        <Dialog.Content className="sheet fixed left-1/2 top-1/2 z-50 w-[min(620px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl outline-none">
          <div className="flex items-center gap-4 border-b border-line/[0.08] px-7 py-5">
            <AppIcon size={40} />
            <div className="min-w-0 flex-1">
              <Dialog.Title className="wide text-xl font-bold">Set up TabKeeper</Dialog.Title>
              <Dialog.Description className="text-xs text-muted">About a minute. Everything stays on this computer.</Dialog.Description>
            </div>
            <Steps at={step} />
          </div>
          <div className="relative min-h-[330px] px-7 py-6">
            <AnimatePresence mode="wait">
              {step === 0 && (
                <motion.div key="install" {...slide} transition={{ duration: reduce ? 0.12 : 0.22 }}>
                  <h3 className="flex items-center gap-2 text-base font-semibold"><Puzzle className="h-5 w-5 text-accent" aria-hidden /> Connect a browser or editor</h3>
                  <p className="mt-1 text-sm text-muted">A small extension shares its open tabs with this app, over 127.0.0.1 only. Documents and running apps need no extension.</p>
                  <div role="tablist" aria-label="Browser" className="mt-4 inline-flex rounded-md border border-line/25 p-0.5 text-sm">
                    {([["chromium", "Chrome, Edge, Brave, Arc, Opera"], ["firefox", "Firefox"], ["editor", "VS Code, Cursor, Windsurf"]] as const).map(([k, t]) => (
                      <button key={k} role="tab" aria-selected={browser === k} onClick={() => setBrowser(k)} className={`rounded px-3 py-1.5 font-medium ${browser === k ? "bg-accent-strong text-accent-fg" : "text-muted"}`}>{t}</button>
                    ))}
                  </div>
                  <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-fg marker:text-faint">
                    {browser === "chromium" ? (
                      <>
                        <li>Open <code className="rounded bg-line/10 px-1 font-mono text-xs">chrome://extensions</code> (<code className="rounded bg-line/10 px-1 font-mono text-xs">edge://extensions</code> in Edge).</li>
                        <li>Turn on <strong>Developer mode</strong> (top right).</li>
                        <li>Click <strong>Load unpacked</strong> and choose <code className="rounded bg-line/10 px-1 font-mono text-xs">extension/.output/chrome-mv3</code>.</li>
                      </>
                    ) : browser === "editor" ? (
                      <>
                        <li>Run <code className="rounded bg-line/10 px-1 font-mono text-xs">pnpm package:editor</code>, or use the <code className="rounded bg-line/10 px-1 font-mono text-xs">.vsix</code> from the release.</li>
                        <li>In the editor: Extensions view, <strong>…</strong> menu, <strong>Install from VSIX…</strong>, and choose <code className="rounded bg-line/10 px-1 font-mono text-xs">tabkeeper-vscode.vsix</code>.</li>
                        <li>Run <strong>TabKeeper: Pair with the TabKeeper app</strong> from the command palette and enter the code on the next step.</li>
                      </>
                    ) : (
                      <>
                        <li>Open <code className="rounded bg-line/10 px-1 font-mono text-xs">about:debugging#/runtime/this-firefox</code>.</li>
                        <li>Click <strong>Load Temporary Add-on</strong> and choose <code className="rounded bg-line/10 px-1 font-mono text-xs">extension/.output/firefox-mv3/manifest.json</code>.</li>
                        <li>If the popup asks, click <strong>Allow access to 127.0.0.1</strong>.</li>
                      </>
                    )}
                  </ol>
                  {browser !== "editor" && /Mac|Win/.test(navigator.platform) && (
                    <p className="mt-4 rounded-md bg-line/[0.06] p-3 text-[13px] leading-relaxed text-muted">
                      {/Mac/.test(navigator.platform) ? "On a Mac, Safari, Chrome, Edge, Brave, Arc and Vivaldi" : "On Windows, Chrome, Edge, Brave, Vivaldi, Opera and Firefox"} can also be read
                      without the extension: close this and turn them on in Settings › Browsers without the extension.
                    </p>
                  )}
                </motion.div>
              )}
              {step === 1 && (
                <motion.div key="pair" {...slide} transition={{ duration: reduce ? 0.12 : 0.22 }} className="text-center">
                  <h3 className="text-base font-semibold">Enter this code in the extension</h3>
                  <p className="mt-1 text-sm text-muted">{browser === "editor" ? "In the command palette, run “TabKeeper: Pair with the TabKeeper app”." : "Click the TabKeeper icon in your browser's toolbar."}</p>
                  <div className="mt-6 flex justify-center gap-2" aria-label={`Pairing code ${code.split("").join(" ")}`}>
                    {code.split("").map((ch, i) => (
                      <motion.span
                        key={`${code}-${i}`}
                        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: reduce ? 0 : i * 0.05, type: "spring", stiffness: 500, damping: 30 }}
                        className="grid h-14 w-11 place-items-center rounded-md border border-line/25 bg-elev font-mono text-2xl font-semibold text-fg"
                        aria-hidden
                      >
                        {ch}
                      </motion.span>
                    ))}
                  </div>
                  <div className="mt-3 flex justify-center gap-2 text-xs">
                    <button className="btn btn-ghost" onClick={() => void navigator.clipboard?.writeText(code)}><Copy className="h-3.5 w-3.5" aria-hidden /> Copy</button>
                    <button className="btn btn-ghost" onClick={async () => setCode((await backend.rotatePairingCode()).code)}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> New code</button>
                  </div>
                  <div className="mt-6 flex justify-center" aria-live="polite">
                    <AnimatePresence mode="wait">
                      {connected ? (
                        <motion.div key="ok" initial={{ scale: reduce ? 1 : 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex items-center gap-2 rounded-full border border-restored/40 bg-restored/10 px-4 py-2 text-sm font-medium text-restored">
                          <Check className="h-4 w-4" aria-hidden /> Extension connected
                        </motion.div>
                      ) : (
                        <motion.div key="wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-sm text-muted">
                          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Waiting for the extension…
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                  {__WEB_MODE__ && !connected && (
                    <button className="mt-3 text-xs text-faint underline" onClick={() => void import("../../backend/mock").then((m) => m.mockCompletePairing())}>
                      Simulate pairing (web harness)
                    </button>
                  )}
                </motion.div>
              )}
              {step === 2 && (
                <motion.div key="privacy" {...slide} transition={{ duration: reduce ? 0.12 : 0.22 }}>
                  <h3 className="flex items-center gap-2 text-base font-semibold"><ShieldCheck className="h-5 w-5 text-accent" aria-hidden /> Sites to never record <span className="text-xs font-normal text-faint">(optional)</span></h3>
                  <p className="mt-1 text-sm text-muted">Matching tabs are dropped before anything is saved. You can edit the list later in Settings.</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {SUGGESTED.map(([label, pattern]) => {
                      const on = chosen.has(pattern);
                      return (
                        <button
                          key={pattern}
                          aria-pressed={on}
                          onClick={() => setChosen((c) => { const n = new Set(c); if (on) n.delete(pattern); else n.add(pattern); return n; })}
                          className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? "border-accent bg-accent/15 text-fg" : "border-line/30 text-muted hover:text-fg"}`}
                        >
                          {on && <Check className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-4 text-xs leading-relaxed text-faint">Browsing history is sensitive. It is stored only on this computer, readable only by your user account, and TabKeeper makes no network requests.</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className="flex items-center gap-2 border-t border-line/[0.08] px-7 py-4">
            {step > 0 && <button className="btn btn-ghost" onClick={() => setStep(step - 1)}>Back</button>}
            <span className="flex-1" />
            {step === 0 && <button className="btn btn-primary" onClick={() => setStep(1)}>I've installed it</button>}
            {step === 1 && (
              <button className={`btn ${connected ? "btn-primary" : ""}`} onClick={() => setStep(2)}>
                {connected ? "Continue" : "Skip for now"}
              </button>
            )}
            {step === 2 && <button className="btn btn-primary" onClick={() => void finish()}>Finish</button>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
