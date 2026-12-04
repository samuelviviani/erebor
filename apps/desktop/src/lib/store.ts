import { useEffect, useState } from "react";
import { toast as sonner } from "sonner";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  api,
  errorText,
  fleet,
  own,
  setTarget,
  type AppConfig,
  type AppInfo,
  type FleetEvent,
  type FleetList,
  type Preset,
  type Status,
} from "./api";
import { onShown } from "./visible";

export type Page =
  | "dashboard"
  | "stats"
  | "coins"
  | "computer"
  | "computerSettings"
  | "settings"
  | "devices"
  | "device";

/** Whether a computer mines or only manages the others (mirror of `AppConfig::mines_here`). */
export function minesHere(c: AppConfig | null | undefined) {
  if (!c) return true;
  return c.mineHere ?? !(c.defaultView === "devices" && !c.onboardingCompleted);
}

/** Whether this computer (the one running the app) mines, whichever computer is shown. */
export function useOwnMines() {
  return useApp((s) => minesHere(s.target == null ? s.config : s.ownConfig));
}

/**
 * The mining sections (Home, coins, energy, computer) make sense unless they would show
 * this computer and it only manages the others.
 */
export function useLocalMining() {
  return useApp((s) => s.target != null || minesHere(s.config));
}

/** The pages show another computer (picked in the sidebar). */
export const useRemote = () => useApp((s) => s.target != null);

/** One reading of the live sensors, for the Computer charts. */
export interface Sample {
  ts: number;
  cpu: number;
  cpuTemp: number | null;
  cpuPower: number | null;
  /** The whole machine's draw, as the Home figure shows it. */
  power: number | null;
  hash: number | null;
  gpus: { util: number | null; temp: number | null; power: number | null; hash: number | null }[];
  /** Marks the time a computer was not shown: a break in the lines, not a joined slope. */
  gap?: true;
}
/** The share of the processor or card a mode uses (engine `Performance::limits`). */
export const shareOf = (preset: Preset, custom: number) =>
  preset === "custom" ? custom : { eco: 25, balanced: 50, performance: 100 }[preset];
/** What the miner is launched with (engine `Performance::launch`): only a change here restarts it. */
const launch = (p: AppConfig["performance"]) =>
  JSON.stringify([
    shareOf(p.preset, p.customThreadsPercent),
    shareOf(p.gpuPreset, p.customGpuPercent),
    p.gpuPowerLimitW,
  ]);

/** 2 s polling → 5 minutes of history. */
export const HISTORY = 150;

/**
 * Each computer's readings as last drawn. The engine keeps its own 5 minutes
 * (`readings`), read back when a computer is shown again or the window comes back: the
 * charts have no hole. Only an engine too old to keep them falls back to these, with a
 * break for the time it was not read.
 */
const kept = new Map<string, Sample[]>();
function toSample(status: Status): Sample {
  const h = status.hardware;
  return {
    ts: Date.now(),
    cpu: h.cpuUsage,
    cpuTemp: h.cpuTempC,
    cpuPower: h.powerW,
    power: status.powerW ?? h.powerW,
    hash: status.state === "running" ? (status.stats?.hashrate10s ?? null) : null,
    gpus: h.gpus.map((g, i) => ({
      util: g.utilPercent,
      temp: g.tempC,
      power: g.powerW,
      hash: status.gpus[i]?.hashrate ?? null,
    })),
  };
}
function resume(list: Sample[] | undefined): Sample[] {
  const now = Date.now();
  const recent = (list ?? []).filter((x) => x.ts >= now - HISTORY * 2000);
  const last = recent[recent.length - 1];
  if (!last || now - last.ts < 5000) return recent;
  return [
    ...recent,
    {
      ts: now,
      gap: true,
      cpu: 0,
      cpuTemp: null,
      cpuPower: null,
      power: null,
      hash: null,
      gpus: [],
    },
  ];
}

export type ToastLevel = "info" | "warning" | "error";

interface AppStore {
  page: Page;
  info: AppInfo | null;
  config: AppConfig | null;
  status: Status | null;
  loadError: string | null;
  history: Sample[];
  /** Coin being switched to (the miner restarts), for the status line. */
  coinBusy: string | null;
  setCoinBusy: (id: string | null) => void;
  /** Until when a saved change is restarting the miner (ms epoch), for the status bar. */
  restartUntil: number;
  /** Quick guide (beginner tour) visibility. */
  guide: boolean;
  setGuide: (open: boolean) => void;
  /** Open a page; `anchor`: the id of the part to show first (it scrolls there). */
  setPage: (p: Page, anchor?: string) => void;
  /**
   * Settings edited on a settings page and not applied yet (`own`: this computer's app
   * settings, whichever computer is shown). The unsaved bar applies or resets them; while
   * they differ from what is saved, leaving the page is held and the bar nudged.
   */
  draft: { config: AppConfig; own: boolean } | null;
  nudge: number;
  edit: (config: AppConfig, own?: boolean) => void;
  applyDraft: () => Promise<void>;
  resetDraft: () => void;
  /**
   * A change that is a state of the app (language, theme, currency), applied at once
   * like before; an open draft gets it too, so applying the draft doesn't undo it.
   */
  saveNow: (change: (c: AppConfig) => AppConfig, own?: boolean) => Promise<void>;
  /** Edits outside the config held for the same bar (`useHeld`): the login item, device settings. */
  side: Record<string, { apply: () => Promise<void>; reset: () => void }>;
  setSide: (key: string, entry: { apply: () => Promise<void>; reset: () => void } | null) => void;
  /** Part of the page to scroll to once it opens (cleared by the page). */
  anchor: string | null;
  /** Computer the pages show: null = this one, else a device id. Remembered per viewer. */
  target: string | null;
  /** Show another computer's pages (or this one's with null); throws an error code. */
  selectDevice: (id: string | null) => Promise<void>;
  /** This computer's config and info while another one is shown. */
  ownConfig: AppConfig | null;
  ownInfo: AppInfo | null;
  /** Save this computer's config (language, theme) whichever computer is shown. */
  saveOwnConfig: (next: AppConfig) => Promise<void>;
  /** Device shown by the "device" page. */
  deviceId: string | null;
  openDevice: (id: string) => void;
  /** Device-management mode: the user asked to set this computer up for mining. */
  setupLocal: boolean;
  setSetupLocal: (on: boolean) => void;
  /** Every managed device, refreshed while a device page is open. */
  fleet: FleetList | null;
  refreshFleet: () => Promise<void>;
  /** Recent device events, newest first (polled by the app while devices are managed). */
  events: FleetEvent[];
  /** Notifications up to this time (unix s) have been seen; remembered per viewer. */
  seenTs: number;
  markSeen: () => void;
  /** Notifications deleted from the list: one by one (`noteId`), or all up to `before`. */
  hiddenNotes: HiddenNotes;
  hideNote: (id: string) => void;
  clearNotes: () => void;
  init: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  /** The shown computer's last 5 minutes of readings, from its engine. */
  loadHistory: () => Promise<void>;
  /** Persist a modified config; returns the saved config or throws an error string. */
  saveConfig: (next: AppConfig) => Promise<AppConfig>;
  exitDemo: () => Promise<void>;
  setConfig: (c: AppConfig) => void;
  /** A Sonner toast; the same message again updates it with "×count" instead of stacking. */
  toast: (level: ToastLevel, text: string) => void;
}

const TARGET_KEY = "erebor.target";
function readTarget() {
  try {
    return localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
}
/** The shown computer's own language and theme, kept while the UI uses this one's. */
let remoteUi: Pick<AppConfig, "language" | "theme"> | null = null;

export interface HiddenNotes {
  before: number;
  ids: string[];
}
const HIDDEN_KEY = "erebor.notificationsHidden";
function readHidden(): HiddenNotes {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "null");
    if (v && typeof v.before === "number" && Array.isArray(v.ids)) return v;
  } catch {
    /* none saved, or unreadable */
  }
  return { before: 0, ids: [] };
}
/** Deleting is per viewer, like "seen": the history itself stays with each engine. */
function saveHidden(h: HiddenNotes) {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(h));
  } catch {
    /* per-viewer convenience only */
  }
}

function readSeen() {
  try {
    return Number(localStorage.getItem("erebor.notificationsSeen")) || 0;
  } catch {
    return 0;
  }
}

const TOAST_MS = { info: 3500, warning: 6000, error: 8000 } as const;
const TOAST_SHOW = { info: sonner.success, warning: sonner.warning, error: sonner.error };
/** How many times each shown toast has repeated (its Sonner id is level + text). */
const toastCounts = new Map<string, number>();

/** Another computer's config, shown in this computer's language and theme. */
function view(c: AppConfig): AppConfig {
  const { target, ownConfig: o } = useApp.getState();
  if (target == null || !o) return c;
  remoteUi = { language: c.language, theme: c.theme };
  return { ...c, language: o.language, theme: o.theme };
}

/** The settings being edited, while they differ from what is saved. */
export function unsaved(s: Pick<AppStore, "draft" | "config" | "ownConfig" | "target">) {
  const d = s.draft;
  const base = d?.own && s.target != null ? s.ownConfig : s.config;
  return d && base && JSON.stringify(d.config) !== JSON.stringify(base) ? d : null;
}

/** Anything edited and not applied: the config draft or an edit outside it. */
export const anyUnsaved = (s: AppStore) => !!unsaved(s) || Object.keys(s.side).length > 0;

/**
 * A setting outside the config (login item, device settings) edited like the config:
 * held for the unsaved bar until Save applies it. Returns the value to show and the
 * setter. `apply` gets the edited value and the saved one (to send only what changed).
 */
export function useHeld<T>(
  key: string,
  saved: T | null,
  apply: (value: T, saved: T) => Promise<unknown>,
) {
  const [value, setValue] = useState<T | null>(null);
  const setSide = useApp((s) => s.setSide);
  useEffect(() => {
    const dirty = value != null && saved != null && JSON.stringify(value) !== JSON.stringify(saved);
    setSide(
      key,
      dirty
        ? { apply: async () => void (await apply(value, saved)), reset: () => setValue(null) }
        : null,
    );
  }, [key, value, saved, setSide]);
  useEffect(() => () => setSide(key, null), [key, setSide]);
  // Applied (the saved value caught up) or reset: show the saved one again.
  useEffect(() => {
    if (value != null && JSON.stringify(value) === JSON.stringify(saved)) setValue(null);
  }, [value, saved]);
  return [value ?? saved, setValue] as const;
}

/** Fields of `next` that differ from `saved`: an edit sends only what it changed. */
export function changed<T extends object>(next: T, saved: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify(saved[k as keyof T]),
    ),
  ) as Partial<T>;
}

/** Settings edited on this page: they are shown while being edited (see `draft`). */
export const useEdited = (own = false) =>
  useApp((s) => (s.draft?.own === own ? s.draft.config : null));

/** Unsaved settings hold navigation: the bar shakes instead (like Discord). */
function held() {
  const s = useApp.getState();
  if (!anyUnsaved(s)) return false;
  useApp.setState({ nudge: Date.now() });
  return true;
}

export const useApp = create<AppStore>((set, get) => ({
  page: "dashboard",
  info: null,
  config: null,
  status: null,
  loadError: null,
  history: [],
  coinBusy: null,
  setCoinBusy: (coinBusy) => set({ coinBusy }),
  restartUntil: 0,
  guide: false,
  setGuide: (guide) => set({ guide }),
  setPage: (page, anchor) => held() || set({ page, anchor: anchor ?? null }),
  draft: null,
  nudge: 0,
  edit: (config, own = false) => set({ draft: { config, own } }),
  applyDraft: async () => {
    const d = get().draft;
    if (d && unsaved(get()))
      await (d.own ? get().saveOwnConfig(d.config) : get().saveConfig(d.config));
    set({ draft: null });
    // One after the other: edits of the same settings (device statistics, alert limits)
    // each merge their own fields onto what the one before saved.
    for (const e of Object.values(get().side)) await e.apply();
    set({ side: {} });
  },
  resetDraft: () => {
    Object.values(get().side).forEach((e) => e.reset());
    set({ draft: null, side: {} });
  },
  side: {},
  setSide: (key, entry) =>
    set((s) => {
      const side = { ...s.side };
      if (entry) side[key] = entry;
      else delete side[key];
      return { side };
    }),
  saveNow: async (change, own = false) => {
    const s = get();
    const base = own && s.target != null ? s.ownConfig : s.config;
    if (!base) return;
    await (own ? s.saveOwnConfig(change(base)) : s.saveConfig(change(base)));
    const d = get().draft;
    if (d?.own === own) set({ draft: { own, config: change(d.config) } });
  },
  anchor: null,
  deviceId: null,
  target: null,
  ownConfig: null,
  ownInfo: null,
  selectDevice: async (id) => {
    if (held()) return;
    const s = get();
    if (s.target === id) return;
    // Leaving this computer: keep its config for language, theme and version.
    if (s.target == null) set({ ownConfig: s.config, ownInfo: s.info });
    setTarget(id);
    kept.set(s.target ?? "local", s.history);
    if (kept.size > 50) kept.delete(kept.keys().next().value!);
    set({
      target: id,
      status: null,
      history: resume(kept.get(id ?? "local")),
      coinBusy: null,
      restartUntil: 0,
      page: "dashboard",
    });
    try {
      if (id == null) localStorage.removeItem(TARGET_KEY);
      else localStorage.setItem(TARGET_KEY, id);
    } catch {
      /* per-viewer convenience only */
    }
    try {
      const [info, config] = await Promise.all([api.appInfo(), api.getConfig()]);
      if (get().target !== id) return;
      set({ info, config: view(config) });
      await get().loadHistory();
      await get().refreshStatus();
    } catch (e) {
      // Unreachable or too old: back to this computer, the caller says why.
      if (id != null && get().target === id) await get().selectDevice(null);
      throw errorText(e);
    }
  },
  saveOwnConfig: async (next) => {
    if (get().target == null) {
      await get().saveConfig(next);
      return;
    }
    try {
      const o = await own.updateConfig(next);
      const c = get().config;
      set({ ownConfig: o, config: c && { ...c, language: o.language, theme: o.theme } });
    } catch (e) {
      throw errorText(e);
    }
  },
  setupLocal: false,
  setSetupLocal: (setupLocal) => set({ setupLocal }),
  // A computer opens its own sections (Home first): its device page would only repeat
  // them. An ASIC, or a computer that can't be reached (the page says why), its page.
  openDevice: (deviceId) => {
    if (held()) return;
    const s = get();
    const d = s.fleet?.devices.find((x) => x.id === deviceId);
    const local = deviceId === "local";
    const usable = local
      ? minesHere(s.target == null ? s.config : s.ownConfig)
      : d?.kind !== "asic" && d?.conn === "online";
    if (!d || !usable) return set({ deviceId, page: "device" });
    const id = local ? null : deviceId;
    if (s.target === id) return set({ page: "dashboard" });
    s.selectDevice(id).catch((e) => s.toast("error", `${d.name}: ${String(e)}`));
  },
  fleet: null,
  events: [],
  seenTs: readSeen(),
  hiddenNotes: readHidden(),
  hideNote: (id) => {
    const h = get().hiddenNotes;
    // ponytail: last 500 ids only; "Delete all" covers anything older.
    const next = { before: h.before, ids: [...h.ids, id].slice(-500) };
    set({ hiddenNotes: next });
    saveHidden(next);
  },
  clearNotes: () => {
    const next = { before: Math.floor(Date.now() / 1000), ids: [] };
    set({ hiddenNotes: next });
    saveHidden(next);
  },
  markSeen: () => {
    const seenTs = Math.floor(Date.now() / 1000);
    set({ seenTs });
    try {
      localStorage.setItem("erebor.notificationsSeen", String(seenTs));
    } catch {
      /* per-viewer convenience only */
    }
  },
  refreshFleet: async () => {
    try {
      set({ fleet: await fleet.list() });
    } catch {
      // Device management unavailable: the pages say so; local mining is unaffected.
    }
  },
  init: async () => {
    try {
      const [info, config] = await Promise.all([api.appInfo(), api.getConfig()]);
      // Device management as the main screen: open on it.
      set({
        info,
        config,
        loadError: null,
        ...(config.defaultView === "devices" && get().page === "dashboard"
          ? { page: "devices" as Page }
          : {}),
      });
      await get().loadHistory();
      await Promise.all([get().refreshFleet(), get().refreshStatus()]);
      // Back on the computer last shown, if it is still there and answering.
      const saved = readTarget();
      if (
        saved &&
        get().fleet?.devices.some((d) => d.id === saved && d.conn === "online" && d.kind !== "asic")
      ) {
        await get()
          .selectDevice(saved)
          .catch(() => {});
      }
      // This computer only manages the others: show the first one that answers instead.
      const first = get().fleet?.devices.find(
        (d) => d.id !== "local" && d.conn === "online" && d.kind !== "asic",
      );
      if (get().target == null && !minesHere(config) && first) {
        await get()
          .selectDevice(first.id)
          .catch(() => {});
      }
      // More than one computer: open on the overview of all of them.
      if (get().page === "dashboard" && (get().fleet?.devices.length ?? 0) > 1) {
        set({ page: "devices" });
      }
    } catch (e) {
      set({ loadError: errorText(e) });
    }
  },
  loadHistory: async () => {
    const target = get().target;
    try {
      const { now, readings } = await api.readings();
      if (get().target !== target || readings.length === 0) return;
      // Its clock, lined up with this one's.
      const shift = Date.now() - now;
      set({ history: readings.map((r) => ({ ...r, ts: r.ts + shift })) });
    } catch {
      // An engine without its own history: the one drawn here, with a break.
      if (get().target === target) set({ history: resume(get().history) });
    }
  },
  refreshStatus: async () => {
    try {
      const prev = get().status;
      const target = get().target;
      const status = await api.getStatus();
      // A reply for the computer shown before a switch.
      if (get().target !== target) return;
      set({ status, history: [...get().history, toSample(status)].slice(-HISTORY) });
      // Jobs (install, benchmark) change protected config fields in the backend.
      if (status.job?.done && prev?.job && !prev.job.done)
        set({ config: view(await api.getConfig()) });
    } catch {
      // Keep the last status; the UI shows connection state from it.
    }
  },
  saveConfig: async (next) => {
    try {
      // Same rule as the engine: these changes restart a running miner.
      const prev = get().config;
      const active = get().status?.state === "running" || get().status?.state === "paused";
      const same = (k: keyof AppConfig) => JSON.stringify(prev?.[k]) === JSON.stringify(next[k]);
      const relaunch =
        !(["wallet", "coin", "pool"] as const).every(same) ||
        (!!prev && launch(prev.performance) !== launch(next.performance));
      if (active && prev?.demoMode === next.demoMode && relaunch)
        set({ restartUntil: Date.now() + 30_000 });
      // Another computer keeps its own language and theme.
      const send = get().target != null && remoteUi ? { ...next, ...remoteUi } : next;
      const saved = view(await api.updateConfig(send));
      set({ config: saved });
      // Demo mode has its own (simulated) device list.
      if (prev?.demoMode !== saved.demoMode) get().refreshFleet();
      await get().refreshStatus(); // status (e.g. start blockers) depends on config
      return saved;
    } catch (e) {
      throw errorText(e);
    }
  },
  // Back to real mode; without a real wallet + miner, redo the real onboarding.
  exitDemo: async () => {
    const c = get().config!;
    try {
      await get().saveConfig({
        ...c,
        demoMode: false,
        onboardingCompleted: !!c.wallet && !!c.miner.path,
      });
      set({ page: "dashboard" });
    } catch (e) {
      get().toast("error", String(e));
    }
  },
  setConfig: (config) => set({ config: view(config) }),
  toast: (level, text) => {
    const id = `${level}:${text}`;
    const count = (toastCounts.get(id) ?? 0) + 1;
    toastCounts.set(id, count);
    const gone = () => toastCounts.delete(id);
    TOAST_SHOW[level](count > 1 ? `${text} ×${count}` : text, {
      id,
      duration: TOAST_MS[level],
      onDismiss: gone,
      onAutoClose: gone,
    });
  },
}));

/** The theme actually shown: "system" follows the operating system, live. */
export function useResolvedTheme(): "dark" | "light" {
  const theme = useApp((s) => s.config?.theme ?? "light");
  const [query] = useState(() =>
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)")
      : null,
  );
  const [light, setLight] = useState(!!query?.matches);
  useEffect(() => {
    if (!query) return;
    const on = () => setLight(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, [query]);
  return theme === "system" ? (light ? "light" : "dark") : theme;
}

/** Some fields of the store: the component re-renders when one of them changes, not on
 *  every update (status every 2 s, fleet every 3 s…), as `useApp()` with no selector does. */
export function useAppPick<K extends keyof AppStore>(...keys: K[]): Pick<AppStore, K> {
  return useApp(
    useShallow((s) => {
      const o = {} as Pick<AppStore, K>;
      for (const k of keys) o[k] = s[k];
      return o;
    }),
  );
}

// Back on screen: the readings recorded meanwhile, from the engine.
onShown((v) => {
  if (v) void useApp.getState().loadHistory();
});
