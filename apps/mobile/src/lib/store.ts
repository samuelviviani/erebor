// App state: the device list (polled while the app is open), the alert feed and the
// preferences. Credentials never live here: the Rust controller keeps its key in the app's
// private storage, preferences go to SecureStore (no extra storage dependency).
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { fleet, setDemo, type FleetEvent, type FleetList } from "./api";
import { resetDemo } from "./demo";

export type Mode = "demo" | "real" | null;

export interface Prefs {
  lang: "system" | "it" | "en";
  theme: "dark" | "light" | "system";
  /** Face ID / fingerprint before start, stop and power changes (real devices only). */
  biometric: boolean;
  /** Expo push token handed to the paired computers; empty: no push. */
  pushToken: string;
}

interface State {
  ready: boolean;
  mode: Mode;
  prefs: Prefs;
  list: FleetList | null;
  error: string | null;
  events: FleetEvent[];
  /** Newest alert id the user has seen (badge on the Alerts tab). */
  seenEvent: number;
  load(): Promise<void>;
  setMode(mode: Mode): Promise<void>;
  setPrefs(p: Partial<Prefs>): void;
  refresh(): Promise<void>;
  markSeen(): void;
}

const KEY = "erebor.prefs";
const DEFAULTS: Prefs = { lang: "system", theme: "dark", biometric: true, pushToken: "" };

async function read(): Promise<{ mode?: Mode; prefs?: Partial<Prefs>; seenEvent?: number }> {
  try {
    return JSON.parse((await SecureStore.getItemAsync(KEY)) ?? "{}");
  } catch {
    return {}; // web preview, or nothing saved yet
  }
}

function save(s: Pick<State, "mode" | "prefs" | "seenEvent">) {
  SecureStore.setItemAsync(KEY, JSON.stringify({ mode: s.mode, prefs: s.prefs, seenEvent: s.seenEvent })).catch(() => {});
}

export const useApp = create<State>((set, get) => ({
  ready: false,
  mode: null,
  prefs: DEFAULTS,
  list: null,
  error: null,
  events: [],
  seenEvent: 0,

  async load() {
    const saved = await read();
    const mode = saved.mode ?? null;
    setDemo(mode === "demo");
    set({ ready: true, mode, prefs: { ...DEFAULTS, ...saved.prefs }, seenEvent: saved.seenEvent ?? 0 });
  },

  async setMode(mode) {
    setDemo(mode === "demo");
    if (mode === "demo") resetDemo();
    set({ mode, list: null, events: [], error: null, seenEvent: 0 });
    save(get());
    if (mode) await get().refresh();
  },

  setPrefs(p) {
    set({ prefs: { ...get().prefs, ...p } });
    save(get());
  },

  async refresh() {
    if (!get().mode) return;
    try {
      const last = get().events[0]?.id ?? 0;
      const [list, fresh] = await Promise.all([fleet.list(), fleet.events(last)]);
      // Two refreshes can overlap (pull + timer): keep only events newer than what we hold.
      const top = get().events[0]?.id ?? 0;
      set({ list, error: null, events: [...fresh.filter((e) => e.id > top), ...get().events].slice(0, 200) });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  markSeen() {
    const id = get().events[0]?.id ?? 0;
    if (id !== get().seenEvent) {
      set({ seenEvent: id });
      save(get());
    }
  },
}));
