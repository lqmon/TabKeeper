// App state. One store: the timeline, the selected snapshot, favicons, the open sheets, toasts.
// Backend calls live here so components stay declarative.
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { backend } from "../backend";
import type { FaviconData, RecoveryView, ServerEvent, Settings, SnapshotWithTabs, Status, TimelineEntry } from "../backend";
import { dominantColor } from "../lib/glyph";
import { applyTheme, loadTheme, type ThemeChoice } from "../lib/theme";
import { DAY_MS, stepIndex } from "./nav";

export type View = "timeline" | "compare" | "settings";

export interface Toast {
  id: number;
  text: string;
  tone?: "ok" | "warn" | "error";
  /** If set, the toast shows Undo; the pending action runs when the toast expires. */
  undo?: () => void;
  /** A button on the toast, e.g. "Choose tabs…". Clicking it runs `run` and dismisses the toast. */
  action?: { label: string; run: () => void };
}

interface State {
  ready: boolean;
  status: Status | null;
  settings: Settings | null;
  timeline: TimelineEntry[];
  /** Restrict the scrubber to one browser install; null = all. */
  clientFilter: string | null;
  selectedId: number | null;
  snapshot: SnapshotWithTabs | null;
  snapshotLoading: boolean;
  favicons: Record<number, FaviconData>;
  view: View;
  compare: { oldId: number; newId: number } | null;
  recovery: RecoveryView | null;
  recoveryOpen: boolean;
  /** The snapshot whose tabs the "open old tabs" picker shows, after a browser is launched. */
  tabPicker: { snapshotId: number; appName: string } | null;
  paletteOpen: boolean;
  onboardingOpen: boolean;
  /** When the last snapshot event arrived; the live pulse animates on change. */
  pulseAt: number;
  extensionLinked: boolean;
  toasts: Toast[];
  theme: ThemeChoice;

  init(): Promise<void>;
  refresh(): Promise<void>;
  visible(): TimelineEntry[];
  select(id: number | null): Promise<void>;
  step(delta: number): void;
  stepDay(dir: 1 | -1): void;
  setView(v: View): void;
  setClientFilter(c: string | null): void;
  openCompare(oldId: number, newId: number): void;
  loadFavicons(ids: (number | null)[]): Promise<void>;
  togglePin(id: number): Promise<void>;
  setNote(id: number, note: string | null): Promise<void>;
  deleteSnapshot(id: number): void;
  openRecovery(id: number): Promise<void>;
  setRecovery(v: RecoveryView | null): void;
  closeRecovery(): void;
  setTabPicker(p: { snapshotId: number; appName: string } | null): void;
  setPalette(open: boolean): void;
  setOnboarding(open: boolean): void;
  setPaused(p: boolean): Promise<void>;
  snapshotNow(): void;
  setTheme(t: ThemeChoice): void;
  toast(t: Omit<Toast, "id">, ms?: number): void;
  dismissToast(id: number): void;
  saveSettings(s: Settings): Promise<void>;
  handleEvent(e: ServerEvent): Promise<void>;
}

let toastId = 1;
/** Deleted in the UI, still in the database until Undo expires; a refresh must not bring them back. */
const deleting = new Set<number>();
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

/** The timeline entries for the current source filter, stable between renders while unchanged. */
export function useVisible(): TimelineEntry[] {
  return useApp(useShallow((s) => s.visible()));
}

export const useApp = create<State>((set, get) => ({
  ready: false,
  status: null,
  settings: null,
  timeline: [],
  clientFilter: null,
  selectedId: null,
  snapshot: null,
  snapshotLoading: false,
  favicons: {},
  view: "timeline",
  compare: null,
  recovery: null,
  recoveryOpen: false,
  tabPicker: null,
  paletteOpen: false,
  onboardingOpen: false,
  pulseAt: 0,
  extensionLinked: false,
  toasts: [],
  theme: loadTheme(),

  async init() {
    applyTheme(get().theme);
    await get().refresh();
    const { status, timeline } = get();
    set({ ready: true, onboardingOpen: (status?.clients.length ?? 0) === 0 });
    if (timeline.length) await get().select(timeline[timeline.length - 1]!.id);
    const open = await backend.listRecoveries();
    if (open[0]) await get().openRecovery(open[0].id);
    await backend.onServerEvent((e) => void get().handleEvent(e));
    await backend.onOpenPalette(() => set({ paletteOpen: true }));
    await backend.onOpenTarget((t) => {
      if (t.type === "search") return set({ paletteOpen: true });
      if (t.type === "recovery") return void get().openRecovery(t.id);
      set({ view: "timeline", clientFilter: null, recoveryOpen: false });
      void get().select(t.id);
    });
  },

  async refresh() {
    const [status, timeline, settings] = await Promise.all([backend.getStatus(), backend.timeline(), backend.getSettings()]);
    set({ status, timeline: timeline.filter((e) => !deleting.has(e.id)), settings });
  },

  visible() {
    const { timeline, clientFilter } = get();
    return clientFilter ? timeline.filter((t) => t.clientId === clientFilter) : timeline;
  },

  async select(id) {
    if (id === null) return set({ selectedId: null, snapshot: null });
    set({ selectedId: id, snapshotLoading: true });
    const snap = await backend.getSnapshot(id);
    // A newer selection may have happened while this one loaded.
    if (get().selectedId !== id) return;
    set({ snapshot: snap, snapshotLoading: false });
    if (snap) void get().loadFavicons(snap.tabs.map((t) => t.faviconId));
  },

  step(delta) {
    const list = get().visible();
    const i = stepIndex(list, get().selectedId, delta);
    if (i !== null) void get().select(list[i]!.id);
  },

  stepDay(dir) {
    const list = get().visible();
    const cur = list.find((e) => e.id === get().selectedId);
    if (!cur) return;
    const target = cur.createdAt + dir * DAY_MS;
    const next = dir > 0 ? list.find((e) => e.createdAt >= target) ?? list[list.length - 1] : [...list].reverse().find((e) => e.createdAt <= target) ?? list[0];
    if (next) void get().select(next.id);
  },

  setView(view) {
    set({ view });
  },

  setClientFilter(clientFilter) {
    set({ clientFilter });
    const list = get().visible();
    if (list.length && !list.some((e) => e.id === get().selectedId)) void get().select(list[list.length - 1]!.id);
  },

  openCompare(oldId, newId) {
    set({ compare: { oldId, newId }, view: "compare" });
  },

  async loadFavicons(ids) {
    const have = get().favicons;
    const need = [...new Set(ids.filter((i): i is number => i !== null && !(i in have)))];
    if (!need.length) return;
    const got = await backend.getFavicons(need);
    const next = { ...get().favicons };
    for (const f of got) next[f.id] = f;
    set({ favicons: next });
    // Measure each icon's dominant color once and store it (drives the bars in folder tabs).
    for (const f of got.filter((f) => !f.dominantColor)) {
      const img = new Image();
      img.onload = () => {
        const c = dominantColor(img);
        if (!c) return;
        void backend.setFaviconColor(f.id, c);
        set({ favicons: { ...get().favicons, [f.id]: { ...f, dominantColor: c } } });
      };
      img.src = f.dataUrl;
    }
  },

  async togglePin(id) {
    const entry = get().timeline.find((e) => e.id === id);
    if (!entry) return;
    const pinned = !entry.isPinned;
    // Optimistic: flip now, roll back if the backend refuses.
    const patch = (p: boolean) =>
      set({
        timeline: get().timeline.map((e) => (e.id === id ? { ...e, isPinned: p } : e)),
        snapshot: get().snapshot?.snapshot.id === id ? { ...get().snapshot!, snapshot: { ...get().snapshot!.snapshot, isPinned: p } } : get().snapshot,
      });
    patch(pinned);
    try {
      await backend.setSnapshotPinned(id, pinned);
      get().toast({ text: pinned ? "Pinned. This snapshot will never be pruned." : "Unpinned." }, 2500);
    } catch {
      patch(!pinned);
      get().toast({ text: "Could not change the pin.", tone: "error" });
    }
  },

  async setNote(id, note) {
    const prev = get().timeline.find((e) => e.id === id)?.note ?? null;
    const patch = (n: string | null) =>
      set({
        timeline: get().timeline.map((e) => (e.id === id ? { ...e, note: n } : e)),
        snapshot: get().snapshot?.snapshot.id === id ? { ...get().snapshot!, snapshot: { ...get().snapshot!.snapshot, note: n } } : get().snapshot,
      });
    patch(note?.trim() || null);
    try {
      await backend.setSnapshotNote(id, note);
    } catch {
      patch(prev);
      get().toast({ text: "Could not save the note.", tone: "error" });
    }
  },

  deleteSnapshot(id) {
    // Hide now, delete for real when the toast expires unless Undo is pressed.
    const before = get().timeline;
    const idx = before.findIndex((e) => e.id === id);
    if (idx < 0) return;
    deleting.add(id);
    const remaining = before.filter((e) => e.id !== id);
    set({ timeline: remaining });
    const neighbor = remaining[Math.min(idx, remaining.length - 1)];
    if (get().selectedId === id) void get().select(neighbor?.id ?? null);
    const timer = setTimeout(() => {
      void backend
        .deleteSnapshot(id)
        .catch(() => get().toast({ text: "Could not delete the snapshot.", tone: "error" }))
        .finally(() => {
          deleting.delete(id);
          void get().refresh();
        });
    }, 5000);
    get().toast(
      {
        text: "This snapshot will be deleted in 5 seconds.",
        undo: () => {
          clearTimeout(timer);
          deleting.delete(id);
          void get().refresh();
          void get().select(id);
        },
      },
      5000,
    );
  },

  async openRecovery(id) {
    const v = await backend.getRecovery(id);
    set({ recovery: v, recoveryOpen: Boolean(v) });
  },
  setRecovery(v) {
    set({ recovery: v });
  },
  closeRecovery() {
    set({ recoveryOpen: false });
    void get().refresh();
  },

  setPalette(open) {
    set({ paletteOpen: open });
  },
  setOnboarding(open) {
    set({ onboardingOpen: open });
  },

  async setPaused(p) {
    const patch = (paused: boolean) => set({ status: get().status ? { ...get().status!, paused } : null });
    patch(p);
    try {
      await backend.setPaused(p);
    } catch {
      patch(!p);
      get().toast({ text: p ? "Could not pause. Tracking is still on." : "Could not resume. Tracking is still paused.", tone: "error" });
      return;
    }
    get().toast({ text: p ? "Tracking paused in the app and every paired browser." : "Tracking resumed." }, 2500);
  },

  snapshotNow() {
    // The app cannot read tabs itself; it asks each connected extension over its live channel.
    void backend.snapshotNow().then((n) =>
      get().toast(
        n > 0
          ? { text: `Asked ${n === 1 ? "your browser" : `${n} browsers`} for a snapshot.` }
          : { text: "No browser is connected right now. Its next heartbeat will save one.", tone: "warn" },
        3000,
      ),
    );
  },

  setTheme(t) {
    applyTheme(t);
    set({ theme: t });
  },

  setTabPicker(tabPicker) {
    set({ tabPicker });
  },

  toast(t, ms = 4000) {
    const id = toastId++;
    set({ toasts: [...get().toasts, { ...t, id }] });
    toastTimers.set(id, setTimeout(() => get().dismissToast(id), ms));
  },
  dismissToast(id) {
    clearTimeout(toastTimers.get(id));
    toastTimers.delete(id);
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },

  async saveSettings(s) {
    const saved = await backend.updateSettings(s);
    set({ settings: saved });
  },

  async handleEvent(e) {
    switch (e.type) {
      case "snapshotStored": {
        set({ pulseAt: Date.now() });
        const wasLatest = get().selectedId === get().timeline[get().timeline.length - 1]?.id;
        await get().refresh();
        // Follow the newest snapshot if the user was looking at the newest one.
        const last = get().timeline[get().timeline.length - 1];
        if (wasLatest && last) await get().select(last.id);
        // Keep the recovery comparison live (reopened tabs drop out) without reopening a closed sheet.
        const rec = get().recovery;
        if (rec) set({ recovery: await backend.getRecovery(rec.recovery.id) });
        break;
      }
      case "recoveryAvailable":
        await get().refresh();
        await get().openRecovery(e.recoveryId);
        break;
      case "paired":
        await get().refresh();
        break;
      case "pausedChanged":
      case "settingsChanged":
        await get().refresh();
        break;
      case "extensionLink":
        set({ extensionLinked: e.connected });
        break;
      case "restoreFinished":
        break;
    }
  },
}));
