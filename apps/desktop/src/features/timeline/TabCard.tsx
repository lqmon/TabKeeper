// A tab as a line in its folder: favicon or glyph, title, site, tab group and state (icon + text,
// never color alone). It has no outline of its own; an outline marks an empty slot, a tab that is
// missing. Context menu, and drag-out of the URL where the platform allows it.
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Ban, Check, Copy, ExternalLink, File, FileText, Moon, Pin, StickyNote, TriangleAlert, Unlink } from "lucide-react";
import type { ReactNode } from "react";
import { backend, FLAG_BROKEN, FLAG_DISCARDED, type TabRow } from "../../backend";
import { Favicon } from "../../components/Favicon";
import { asMarkdown, domainOf } from "../../lib/format";
import { GROUP_COLORS } from "../../lib/glyph";
import { fileParts, isFileLike } from "../../lib/source";
import { useApp } from "../../store/app";

export type CardVariant = "solid" | "ghost" | "restored";

function Chip({ tone, icon, children }: { tone: "missing" | "suspect" | "muted" | "accent" | "restored"; icon: ReactNode; children: ReactNode }) {
  const cls = { missing: "text-missing", suspect: "text-suspect", muted: "text-muted", accent: "text-accent", restored: "text-restored" }[tone];
  return (
    <span className={`chip ${cls}`}>
      {icon}
      {children}
    </span>
  );
}

export function TabCard({ tab, variant = "solid", missing = false, onReopen }: { tab: TabRow; variant?: CardVariant; missing?: boolean; onReopen?: () => void }) {
  const toast = useApp((s) => s.toast);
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
        <a
          // Only web addresses go in href; anything else (imported data could hold javascript:)
          // is never a live link. The CSP would block it anyway (SECURITY.md, L1).
          href={/^https?:\/\//i.test(tab.url) ? tab.url : undefined}
          tabIndex={0}
          onClick={(e) => e.preventDefault()}
          onDoubleClick={() => void open()}
          draggable
          onDragStart={(ev) => {
            ev.dataTransfer.setData("text/uri-list", tab.url);
            ev.dataTransfer.setData("text/plain", tab.url);
          }}
          title={tab.title || tab.url}
          className={`group relative flex h-[54px] items-center gap-3 rounded-md border px-2.5 text-left no-underline transition-colors ${
            ghost ? "border-dashed border-missing/70" : variant === "restored" ? "border-transparent bg-restored/10" : "border-transparent hover:bg-line/[0.06]"
          }`}
          aria-label={`${tab.title || tab.url}, ${domain}${missing ? ", missing" : ""}${broken ? ", not loading" : ""}${tab.isPinnedTab ? ", pinned" : ""}`}
        >
          <span className={`shrink-0 ${ghost ? "opacity-60 grayscale" : ""}`}>
            {file ? (
              <span aria-hidden className="grid h-5 w-5 place-items-center text-muted">
                <File className="h-[18px] w-[18px]" />
              </span>
            ) : (
              <Favicon faviconId={tab.faviconId} url={tab.url} size={20} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-sm font-medium leading-snug ${ghost ? "text-muted" : "text-fg"}`}>{tab.title || file?.name || tab.url}</span>
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="narrow min-w-0 truncate text-xs text-faint">{domain}</span>
              {groupColor && tab.groupTitle && !file && (
                <span className="chip shrink-0 text-muted">
                  <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: groupColor }} />
                  {tab.groupTitle}
                </span>
              )}
              <span className="flex-1" />
              {missing && <Chip tone="missing" icon={<Unlink className="h-3 w-3" aria-hidden />}>missing</Chip>}
              {variant === "restored" && <Chip tone="restored" icon={<Check className="h-3 w-3" aria-hidden />}>back</Chip>}
              {broken && <Chip tone="suspect" icon={<TriangleAlert className="h-3 w-3" aria-hidden />}>broken</Chip>}
              {discarded && !broken && !missing && <Chip tone="muted" icon={<Moon className="h-3 w-3" aria-hidden />}>asleep</Chip>}
              {tab.isPinnedTab && <Chip tone="accent" icon={<Pin className="h-3 w-3" aria-hidden />}>pinned</Chip>}
            </span>
          </span>
        </a>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="sheet z-50 min-w-[210px] rounded-lg p-1 text-sm">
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
      className="flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 text-fg outline-none data-[highlighted]:bg-accent/15 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-muted"
    >
      {icon}
      {children}
    </ContextMenu.Item>
  );
}
