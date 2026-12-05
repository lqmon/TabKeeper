// A tab as a card: favicon or glyph, title, domain in mono, flag chips (icon + text, never color
// alone), tab-group color on the left edge, a small 3D tilt on hover (off with reduced motion),
// a context menu, and drag-out of the URL where the platform allows it.
import * as ContextMenu from "@radix-ui/react-context-menu";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { Ban, Check, Copy, ExternalLink, File, FileText, Moon, Pin, StickyNote, TriangleAlert, Unlink } from "lucide-react";
import type { ReactNode } from "react";
import { backend, FLAG_BROKEN, FLAG_DISCARDED, type TabRow } from "../../backend";
import { Favicon } from "../../components/Favicon";
import { asMarkdown, domainOf } from "../../lib/format";
import { GROUP_COLORS } from "../../lib/glyph";
import { fileParts, isFileLike } from "../../lib/source";
import { useMotionSafe } from "../../lib/motion";
import { useApp } from "../../store/app";

export type CardVariant = "solid" | "ghost" | "restored";

function Chip({ tone, icon, children }: { tone: "missing" | "suspect" | "muted" | "accent" | "restored"; icon: ReactNode; children: ReactNode }) {
  const cls = {
    missing: "border-missing/40 text-missing bg-missing/10",
    suspect: "border-suspect/40 text-suspect bg-suspect/10",
    muted: "border-line/15 text-muted bg-line/5",
    accent: "border-accent/40 text-accent bg-accent/10",
    restored: "border-restored/40 text-restored bg-restored/10",
  }[tone];
  return (
    <span className={`chip ${cls}`}>
      {icon}
      {children}
    </span>
  );
}

export function TabCard({ tab, variant = "solid", missing = false, onReopen }: { tab: TabRow; variant?: CardVariant; missing?: boolean; onReopen?: () => void }) {
  const { reduce } = useMotionSafe();
  const toast = useApp((s) => s.toast);
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const rx = useSpring(useTransform(my, [0, 1], [4, -4]), { stiffness: 300, damping: 25 });
  const ry = useSpring(useTransform(mx, [0, 1], [-5, 5]), { stiffness: 300, damping: 25 });
  const broken = (tab.flags & FLAG_BROKEN) !== 0;
  const discarded = (tab.flags & FLAG_DISCARDED) !== 0;
  const groupColor = tab.groupColor ? GROUP_COLORS[tab.groupColor] ?? GROUP_COLORS.grey : null;
  // Editor files and documents: file name and folder instead of title and domain.
  const file = isFileLike(tab.url) ? fileParts(tab.url) : null;
  const domain = file ? file.folder || file.path : domainOf(tab.url);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: `${what} copied.` }, 2000);
    } catch {
      toast({ text: "Clipboard is not available here.", tone: "error" });
    }
  };
  const open = async () => {
    if (onReopen) return onReopen();
    const out = await backend.restore({ what: "tabs", snapshotId: tab.snapshotId, tabIds: [tab.id] });
    toast(out.failed.length ? { text: `Could not open: ${out.failed[0]!.error}`, tone: "error" } : { text: file ? "Opened." : "Opened in the browser." }, 2500);
  };
  const ignoreDomain = async () => {
    const s = useApp.getState().settings;
    if (!s || s.excludedPatterns.includes(domain)) return;
    await useApp.getState().saveSettings({ ...s, excludedPatterns: [...s.excludedPatterns, domain] });
    toast({ text: `${domain} will not be recorded from now on.` }, 3000);
  };

  const ghost = variant === "ghost";
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <motion.a
          // Only web addresses go in href; anything else (imported data could hold javascript:)
          // is never a live link. The CSP would block it anyway (SECURITY.md, L1).
          href={/^https?:\/\//i.test(tab.url) ? tab.url : undefined}
          tabIndex={0}
          onClick={(e) => e.preventDefault()}
          onDoubleClick={() => void open()}
          draggable
          onDragStart={(e: unknown) => {
            const ev = e as React.DragEvent;
            ev.dataTransfer.setData("text/uri-list", tab.url);
            ev.dataTransfer.setData("text/plain", tab.url);
          }}
          onPointerMove={(e) => {
            if (reduce || ghost) return;
            const r = e.currentTarget.getBoundingClientRect();
            mx.set((e.clientX - r.left) / r.width);
            my.set((e.clientY - r.top) / r.height);
          }}
          onPointerLeave={() => {
            mx.set(0.5);
            my.set(0.5);
          }}
          style={reduce || ghost ? undefined : { rotateX: rx, rotateY: ry, transformPerspective: 700 }}
          whileHover={reduce || ghost ? undefined : { y: -2 }}
          className={[
            "group relative flex h-[88px] flex-col justify-between overflow-hidden rounded-card border p-3 pl-3.5 text-left no-underline outline-none transition-colors",
            ghost
              ? "border-dashed border-missing/50 bg-missing/[0.04] shadow-[0_0_24px_-8px_rgb(var(--missing)/0.45)]"
              : variant === "restored"
                ? "border-restored/50 bg-elev/80 shadow-card"
                : "border-line/[0.07] bg-elev/70 shadow-card hover:border-line/15 hover:bg-elev hover:shadow-lift",
          ].join(" ")}
          aria-label={`${tab.title || tab.url}, ${domain}${missing ? ", missing" : ""}${broken ? ", not loading" : ""}${tab.isPinnedTab ? ", pinned" : ""}`}
        >
          {groupColor && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-full" style={{ background: groupColor }} />}
          <div className={`flex min-w-0 items-start gap-2.5 ${ghost ? "opacity-60 grayscale" : ""}`}>
            {file ? (
              <span aria-hidden className="inline-grid h-5 w-5 shrink-0 place-items-center rounded-[6px] bg-line/10 text-muted">
                <File className="h-3.5 w-3.5" />
              </span>
            ) : (
              <Favicon faviconId={tab.faviconId} url={tab.url} size={20} />
            )}
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 text-[13px] font-medium leading-snug text-fg">{tab.title || file?.name || tab.url}</div>
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`min-w-0 flex-1 truncate font-mono text-[11px] text-faint ${ghost ? "opacity-70" : ""}`}>{domain}</span>
            {missing && <Chip tone="missing" icon={<Unlink className="h-3 w-3" aria-hidden />}>missing</Chip>}
            {variant === "restored" && <Chip tone="restored" icon={<Check className="h-3 w-3" aria-hidden />}>back</Chip>}
            {broken && <Chip tone="suspect" icon={<TriangleAlert className="h-3 w-3" aria-hidden />}>broken</Chip>}
            {discarded && !broken && !missing && <Chip tone="muted" icon={<Moon className="h-3 w-3" aria-hidden />}>asleep</Chip>}
            {tab.isPinnedTab && <Chip tone="accent" icon={<Pin className="h-3 w-3" aria-hidden />}>pinned</Chip>}
          </div>
        </motion.a>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="glass z-50 min-w-[210px] rounded-xl p-1.5 text-sm">
          <MenuItem icon={<ExternalLink />} onSelect={() => void open()}>{file ? "Open again" : "Open in browser"}</MenuItem>
          {file ? (
            <MenuItem icon={<Copy />} onSelect={() => void copy(file.path, "Path")}>Copy path</MenuItem>
          ) : (
            <MenuItem icon={<Copy />} onSelect={() => void copy(tab.url, "URL")}>Copy URL</MenuItem>
          )}
          <MenuItem icon={<FileText />} onSelect={() => void copy(asMarkdown([tab]), "Markdown link")}>Copy as Markdown</MenuItem>
          <ContextMenu.Separator className="my-1 h-px bg-line/10" />
          <MenuItem icon={<Pin />} onSelect={() => void useApp.getState().togglePin(tab.snapshotId)}>Pin snapshot</MenuItem>
          <MenuItem icon={<StickyNote />} onSelect={() => document.getElementById("snapshot-note")?.focus()}>Add note to snapshot</MenuItem>
          {!file && (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-line/10" />
              <MenuItem icon={<Ban />} onSelect={() => void ignoreDomain()}>Ignore {domain}</MenuItem>
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function MenuItem({ icon, children, onSelect }: { icon: ReactNode; children: ReactNode; onSelect(): void }) {
  return (
    <ContextMenu.Item
      onSelect={onSelect}
      className="flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-fg outline-none data-[highlighted]:bg-accent/15 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-muted"
    >
      {icon}
      {children}
    </ContextMenu.Item>
  );
}
