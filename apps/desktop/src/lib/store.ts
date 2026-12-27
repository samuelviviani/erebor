import { CURRENCIES, type Currency } from "./currency-list";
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

/** The open computer: its board, then what each tile opens (`computer`: temperature, limits). */
export const COMPUTER_PAGES = [
  "overview",
  "payouts",
  "energy",
  "schedule",
  "computer",
  "computerSettings",
  "advanced",
] as const;
export type ComputerPage = (typeof COMPUTER_PAGES)[number];
export const isComputerPage = (p: Page): p is ComputerPage =>
  (COMPUTER_PAGES as readonly Page[]).includes(p);
export type Place = "dashboard" | "stats";

/** Two places, and what opens over them: the app's settings, a computer. */
export type Page =
  | Place
  // The app
  | "settings"
  | ComputerPage;

/** Whether a computer mines or only manages the others (mirror of `AppConfig::mines_here`). */
export function minesHere(c: AppConfig | null | undefined) {
  if (!c) return true;
  return c.mineHere ?? !(c.defaultView === "devices" && !c.onboardingCompleted);
}

/** Whether this computer (the one running the app) mines, whichever computer is shown. */
export function useOwnMines() {
  return useApp((s) => minesHere(s.target == null ? s.config : s.ownConfig));
}

/** This app only manages other computers and has none yet: Home says how to add the first. */
export function useNoComputers() {
  const ownMines = useOwnMines();
  return useApp((s) => !ownMines && !!s.fleet && s.fleet.devices.every((d) => d.id === "local"));
}

/**
 * Whether this computer is at work (mining, measuring), whichever computer is shown; also
 * true until known. The window shares its graphics card with the miner: an endless
 * animation repaints at every frame and can halve the speed, so then they rest
 * (`data-working` in index.css).
 */
export function ownWorks({ target, status, fleet }: Pick<AppStore, "target" | "status" | "fleet">) {
  // No row of its own in the list: it only manages the others.
  if (target != null)
    return !fleet || fleet.devices.find((d) => d.id === "local")?.mining === "mining";
  if (!status) return true;
  const { state, job } = status;
  return state === "running" || (!!job && !job.done && job.kind !== "install");
}

/** The pages show another computer (picked on Home). */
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
/** Whether going from one config to the other restarts a running miner (the engine's rule). */
export const restarts = (a: AppConfig, b: AppConfig) =>
  (["wallet", "coin", "pool", "demoMode"] as const).some(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  ) || launch(a.performance) !== launch(b.performance);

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
  /** The stop of the first Start's tour that is open (`FirstStart.tsx`). */
  tourStep: number | null;
  coinBusy: string | null;
  setCoinBusy: (id: string | null) => void;
  /** Until when a saved change is restarting the miner (ms epoch), for the status bar. */
  restartUntil: number;
  setPage: (p: Page) => void;
  /** The place last shown: what an open computer lies over, and where closing it goes. */
  place: Place;
  /** Computer the pages show: null = this one, else a device id. Remembered per viewer. */
  target: string | null;
  /** Show another computer's pages (or this one's with null); throws an error code. */
  selectDevice: (id: string | null) => Promise<void>;
  /** This computer's config and info while another one is shown. */
  ownConfig: AppConfig | null;
  ownInfo: AppInfo | null;
  /** Save this computer's config (language, theme) whichever computer is shown. */
  saveOwnConfig: (next: AppConfig) => Promise<void>;
  /** A device picked on Home that can't be opened (offline): its row, not `target`. */
  deviceId: string | null;
  openDevice: (id: string) => void;
  /** Each computer as its own engine last told it, whichever is shown: for its notes. */
  engines: Record<string, { status: Status; config: AppConfig | null }>;
  /** The computer whose live charts are unfolded under its line on Home. */
  sensors: string | null;
  /** Device-management mode: the user asked to set this computer up for mining. */
  setupLocal: boolean;
  setSetupLocal: (on: boolean) => void;
  /** The currency amounts are shown in; null: the one this computer counts in. */
  currency: Currency | null;
  setCurrency: (c: Currency) => void;
  /** One bitcoin in each currency, from the last market data read (`noteMarket`). */
  rates: Record<string, number> | null;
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

const CURRENCY_KEY = "erebor.currency";
export function readCurrency(): Currency | null {
  try {
    const c = localStorage.getItem(CURRENCY_KEY);
    return c && CURRENCIES.includes(c) ? c : null;
  } catch {
    return null;
  }
}
/** Bitcoin's price in every currency is every exchange rate too. */
export function noteMarket(s: Status) {
  const b = s.market?.btc;
  if (!b || !(b.eur > 0 && b.usd > 0)) return;
  // A computer with an older Erebor knows two currencies: it doesn't take the others away.
  const rates = { ...b.rates, EUR: b.eur, USD: b.usd };
  if (Object.keys(rates).length >= Object.keys(useApp.getState().rates ?? {}).length)
    useApp.setState({ rates });
}

const TARGET_KEY = "erebor.target";
function readTarget() {
  try {
    return localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
}
/** The shown computer's own theme, kept while the UI uses this one's. */
let remoteUi: Pick<AppConfig, "theme"> | null = null;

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

/** Another computer's config, shown in this computer's theme. */
function view(c: AppConfig): AppConfig {
  const { target, ownConfig: o } = useApp.getState();
  if (target == null || !o) return c;
  remoteUi = { theme: c.theme };
  return { ...c, theme: o.theme };
}

export const useApp = create<AppStore>((set, get) => ({
  page: "dashboard",
  place: "dashboard",
  info: null,
  config: null,
  status: null,
  loadError: null,
  history: [],
  tourStep: null,
  coinBusy: null,
  setCoinBusy: (coinBusy) => set({ coinBusy }),
  restartUntil: 0,
  setPage: (page) =>
    set({ page, ...(page === "dashboard" || page === "stats" ? { place: page } : {}) }),
  deviceId: null,
  target: null,
  ownConfig: null,
  ownInfo: null,
  selectDevice: async (id) => {
    const s = get();
    if (s.target === id) return set({ deviceId: null });
    // Leaving this computer: keep its config for theme and version.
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
      deviceId: null,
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
      const was = get().ownConfig?.demoMode;
      const o = await own.updateConfig(next);
      if (was !== o.demoMode) {
        // Demo mode has its own device list: the picked computer isn't in it.
        await get().selectDevice(null);
        return await get().refreshFleet();
      }
      const c = get().config;
      set({ ownConfig: o, config: c && { ...c, theme: o.theme } });
    } catch (e) {
      throw errorText(e);
    }
  },
  currency: readCurrency(),
  rates: null,
  setCurrency: (currency) => {
    set({ currency });
    try {
      localStorage.setItem(CURRENCY_KEY, currency);
    } catch {
      /* per-viewer convenience only */
    }
  },
  setupLocal: false,
  setSetupLocal: (setupLocal) => set({ setupLocal }),
  // Home, with that computer picked. One that can't be reached is only picked there (the
  // panel says why): the other pages keep the last one that answered.
  engines: {},
  sensors: null,
  openDevice: (deviceId) => {
    const s = get();
    const d = s.fleet?.devices.find((x) => x.id === deviceId);
    const local = deviceId === "local";
    const usable = local
      ? minesHere(s.target == null ? s.config : s.ownConfig)
      : d?.conn === "online";
    if (!d || !usable) return set({ deviceId, page: "dashboard", place: "dashboard" });
    set({ page: "dashboard", place: "dashboard", deviceId: null });
    const id = local ? null : deviceId;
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
      set({ info, config, loadError: null });
      await get().loadHistory();
      await Promise.all([get().refreshFleet(), get().refreshStatus()]);
      // Back on the computer last shown, if it is still there and answering.
      const saved = readTarget();
      if (saved && get().fleet?.devices.some((d) => d.id === saved && d.conn === "online")) {
        await get()
          .selectDevice(saved)
          .catch(() => {});
      }
      // This computer only manages the others: show the first one that answers instead.
      const first = get().fleet?.devices.find((d) => d.id !== "local" && d.conn === "online");
      if (get().target == null && !minesHere(config) && first) {
        await get()
          .selectDevice(first.id)
          .catch(() => {});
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
      set({
        status,
        history: [...get().history, toSample(status)].slice(-HISTORY),
        engines: { ...get().engines, [target ?? "local"]: { status, config: get().config } },
      });
      noteMarket(status);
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
      const relaunch = !!prev && restarts(prev, next);
      // A new power limit on this computer: the permission first, so the restart applies it.
      // Refused: saved anyway, Home says it isn't applied and offers it again.
      const limit = next.performance?.gpuPowerLimitW;
      if (get().target == null && limit != null && limit !== prev?.performance.gpuPowerLimitW)
        await own.ensureGpuPower().catch(() => {});
      if (active && prev?.demoMode === next.demoMode && relaunch)
        set({ restartUntil: Date.now() + 30_000 });
      // Another computer keeps its own theme.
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
      set({ page: "dashboard", place: "dashboard" });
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
  const theme = useApp((s) => s.config?.theme ?? "dark");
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
