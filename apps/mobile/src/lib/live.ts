// Data a screen keeps fresh while it is on screen: polled only while focused and the app
// is open (the list itself is refreshed by the root layout), never in the background.
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { fleet, pc, type AppConfig, type Status } from "./api";
import { useCommand, type CommandOpts } from "./command";
import { useApp } from "./store";

export function usePoll<T>(load: () => Promise<T>, ms: number, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loader = useRef(load);
  loader.current = load;
  const reload = useCallback(async () => {
    try {
      setData(await loader.current());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      reload();
      if (!ms) return;
      const timer = setInterval(reload, ms);
      return () => clearInterval(timer);
    }, [reload, ms, key]),
  );
  return { data, error, reload, setData };
}

/** A computer's engine status, every 3 s (the desktop polls every 2 s). */
export const useStatus = (id: string, on = true) => usePoll<Status | null>(() => (on ? pc.status(id) : Promise.resolve(null)), on ? 3000 : 0, `${id}:${on}`);

/**
 * A computer's configuration and a way to change it: read the latest, apply the change,
 * send it whole (the computer validates it), show what it saved.
 */
export function useConfig(id: string, on = true) {
  const run = useCommand();
  const cfg = usePoll<AppConfig | null>(() => (on ? fleet.config(id) : Promise.resolve(null)), 0, `${id}:${on}`);
  const save = async (change: (c: AppConfig) => AppConfig, ask?: Omit<CommandOpts, "run">) => {
    // Shown at once (a switch doesn't spring back while the computer answers); put back
    // as the computer has it if it was cancelled or refused.
    if (cfg.data) cfg.setData(change(cfg.data));
    const done = await run({
      ...ask,
      run: async () => {
        const fresh = await fleet.config(id);
        await fleet.setConfig(id, change(fresh));
        cfg.setData(await fleet.config(id));
      },
    });
    if (!done) await cfg.reload();
    return done;
  };
  return { cfg: cfg.data, error: cfg.error, reload: cfg.reload, save };
}

/** The device a pushed screen is about (`/home/[id]/…`) and its live row. */
export function useDevice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const d = useApp((s) => s.list?.devices.find((x) => x.id === id));
  return { id, d };
}
