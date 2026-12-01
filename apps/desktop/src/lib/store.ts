import { useEffect, useState } from "react";
import { create } from "zustand";
import { api, errorText, fleet, own, setTarget, type AppConfig, type AppInfo, type FleetEvent, type FleetList, type Status } from "./api";

export type Page =
  | "dashboard"
  | "stats"
  | "coins"
  | "energy"
  | "computer"
  | "settings"
  | "computerSettings"
  | "devices"
  | "device"
  | "notifications";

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
/** 2 s polling → 5 minutes of history. */
export const HISTORY = 150;

/**
 * Each computer's readings, kept while another one is shown: back on it, its charts go
 * on from where they were (what is older than the charts' span is dropped), with a break
 * for the time it wasn't read.
 */
const kept = new Map<string, Sample[]>();
function resume(list: Sample[] | undefined): Sample[] {
  const now = Date.now();
  const recent = (list ?? []).filter((x) => x.ts >= now - HISTORY * 2000);
  const last = recent[recent.length - 1];
  if (!last || now - last.ts < 5000) return recent;
  return [...recent, { ts: now, gap: true, cpu: 0, cpuTemp: null, cpuPower: null, power: null, hash: null, gpus: [] }];
}

export interface Toast {
  id: number;
  level: "info" | "warning" | "error";
  text: string;
  /** Same message repeated: shown once with "×count". */
  count: number;
}

interface AppStore {
  page: Page;
  info: AppInfo | null;
  config: AppConfig | null;
  status: Status | null;
  loadError: string | null;
  toasts: Toast[];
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
  init: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  /** Persist a modified config; returns the saved config or throws an error string. */
  saveConfig: (next: AppConfig) => Promise<AppConfig>;
  exitDemo: () => Promise<void>;
  setConfig: (c: AppConfig) => void;
  toast: (level: Toast["level"], text: string) => void;
  dismissToast: (id: number) => void;
  /** Pause auto-dismiss while the pointer is on the notifications. */
  holdToasts: (hold: boolean) => void;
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

function readSeen() {
  try {
    return Number(localStorage.getItem("erebor.notificationsSeen")) || 0;
  } catch {
    return 0;
  }
}

let toastSeq = 0;
const TOAST_MS = { info: 3500, warning: 6000, error: 8000 } as const;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
function scheduleToast(id: number, ms: number) {
  clearTimeout(toastTimers.get(id));
  toastTimers.set(id, setTimeout(() => useApp.getState().dismissToast(id), ms));
}

/** Another computer's config, shown in this computer's language and theme. */
function view(c: AppConfig): AppConfig {
  const { target, ownConfig: o } = useApp.getState();
  if (target == null || !o) return c;
  remoteUi = { language: c.language, theme: c.theme };
  return { ...c, language: o.language, theme: o.theme };
}

export const useApp = create<AppStore>((set, get) => ({
  page: "dashboard",
  info: null,
  config: null,
  status: null,
  loadError: null,
  toasts: [],
  history: [],
  coinBusy: null,
  setCoinBusy: (coinBusy) => set({ coinBusy }),
  restartUntil: 0,
  guide: false,
  setGuide: (guide) => set({ guide }),
  setPage: (page, anchor) => set({ page, anchor: anchor ?? null }),
  anchor: null,
  deviceId: null,
  target: null,
  ownConfig: null,
  ownInfo: null,
  selectDevice: async (id) => {
    const s = get();
    if (s.target === id) return;
    // Leaving this computer: keep its config for language, theme and version.
    if (s.target == null) set({ ownConfig: s.config, ownInfo: s.info });
    setTarget(id);
    kept.set(s.target ?? "local", s.history);
    set({ target: id, status: null, history: resume(kept.get(id ?? "local")), coinBusy: null, restartUntil: 0, page: "dashboard" });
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
  openDevice: (deviceId) => set({ deviceId, page: "device" }),
  fleet: null,
  events: [],
  seenTs: readSeen(),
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
      set({ info, config, loadError: null, ...(config.defaultView === "devices" && get().page === "dashboard" ? { page: "devices" as Page } : {}) });
      await Promise.all([get().refreshFleet(), get().refreshStatus()]);
      // Back on the computer last shown, if it is still there and answering.
      const saved = readTarget();
      if (saved && get().fleet?.devices.some((d) => d.id === saved && d.conn === "online" && d.kind !== "asic")) {
        await get().selectDevice(saved).catch(() => {});
      }
      // This computer only manages the others: show the first one that answers instead.
      const first = get().fleet?.devices.find((d) => d.id !== "local" && d.conn === "online" && d.kind !== "asic");
      if (get().target == null && !minesHere(config) && first) {
        await get().selectDevice(first.id).catch(() => {});
      }
      // More than one computer: open on the overview of all of them.
      if (get().page === "dashboard" && (get().fleet?.devices.length ?? 0) > 1) {
        set({ page: "devices" });
      }
    } catch (e) {
      set({ loadError: errorText(e) });
    }
  },
  refreshStatus: async () => {
    try {
      const prev = get().status;
      const target = get().target;
      const status = await api.getStatus();
      // A reply for the computer shown before a switch.
      if (get().target !== target) return;
      const h = status.hardware;
      const sample: Sample = {
        ts: Date.now(),
        cpu: h.cpuUsage,
        cpuTemp: h.cpuTempC,
        cpuPower: h.powerW,
        power: status.powerW ?? h.powerW,
        hash: status.state === "running" ? (status.stats?.hashrate10s ?? null) : null,
        gpus: h.gpus.map((g, i) => ({ util: g.utilPercent, temp: g.tempC, power: g.powerW, hash: status.gpus[i]?.hashrate ?? null })),
      };
      set({ status, history: [...get().history, sample].slice(-HISTORY) });
      // Jobs (install, benchmark) change protected config fields in the backend.
      if (status.job?.done && prev?.job && !prev.job.done) set({ config: view(await api.getConfig()) });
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
      if (active && prev?.demoMode === next.demoMode && !(["wallet", "coin", "pool", "performance"] as const).every(same)) set({ restartUntil: Date.now() + 30_000 });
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
      await get().saveConfig({ ...c, demoMode: false, onboardingCompleted: !!c.wallet && !!c.miner.path });
      set({ page: "dashboard" });
    } catch (e) {
      get().toast("error", String(e));
    }
  },
  setConfig: (config) => set({ config: view(config) }),
  toast: (level, text) => {
    const list = get().toasts;
    const same = list.find((t) => t.level === level && t.text === text);
    const next = same ? { ...same, count: same.count + 1 } : { id: ++toastSeq, level, text, count: 1 };
    set({ toasts: [...list.filter((t) => t !== same), next].slice(-5) });
    scheduleToast(next.id, TOAST_MS[level]);
  },
  dismissToast: (id) => {
    clearTimeout(toastTimers.get(id));
    toastTimers.delete(id);
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
  holdToasts: (hold) => {
    for (const t of get().toasts) {
      if (hold) clearTimeout(toastTimers.get(t.id));
      else scheduleToast(t.id, 2500);
    }
  },
}));

/** The theme actually shown: "system" follows the operating system, live. */
export function useResolvedTheme(): "dark" | "light" {
  const theme = useApp((s) => s.config?.theme ?? "light");
  const [query] = useState(() => (typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null));
  const [light, setLight] = useState(!!query?.matches);
  useEffect(() => {
    if (!query) return;
    const on = () => setLight(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, [query]);
  return theme === "system" ? (light ? "light" : "dark") : theme;
}
