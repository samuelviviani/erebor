import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import type { AppConfig } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { restarts, useApp } from "../lib/store";
import { ConfirmDialog } from "./ui";

interface Value {
  c: AppConfig;
  /** Applied at once; what restarts a running miner is asked first. */
  save: (next: AppConfig) => Promise<void>;
  /** Changes when a question is turned down: fields mounted again show the saved value. */
  round: number;
  /** A question is open: closing now would throw the edit away. */
  asking: () => boolean;
}
const Context = createContext<Value | null>(null);

/** The settings of the window it is in: the open computer's, or the app's own. */
export function useLiveConfig() {
  const v = useContext(Context);
  if (!v) throw new Error("useLiveConfig outside LiveConfig");
  return v;
}

/**
 * Settings applied as they are changed. `own`: this computer's, whichever is picked; else
 * the picked one's, mounted once per computer (`key`) so an edit never lands on the next.
 */
export function LiveConfig({ own = false, children }: { own?: boolean; children: ReactNode }) {
  const t = useT();
  const config = useApp((s) => (own && s.target != null && s.ownConfig) || s.config)!;
  const target = useRef(useApp.getState().target);
  // Shown while it is being saved: a second edit builds on it, not on the old settings.
  const [pending, setPending] = useState<AppConfig | null>(null);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const [ask, setAsk] = useState<AppConfig | null>(null);
  const asked = useRef(false);
  const [round, setRound] = useState(0);
  const c = pending ?? config;

  const apply = (next: AppConfig) => {
    setPending(next);
    // One at a time, in the order they were made.
    const done = line.current.then(async () => {
      try {
        const s = useApp.getState();
        if (!own && s.target !== target.current) throw "not_saved_switched";
        await (own ? s.saveOwnConfig(next) : s.saveConfig(next));
      } catch (e) {
        toastError(e);
        setRound((r) => r + 1);
      } finally {
        setPending((p) => (p === next ? null : p));
      }
    });
    line.current = done;
    return done;
  };
  const save = async (next: AppConfig) => {
    const { status: s, target: shown, fleet } = useApp.getState();
    // `status` is the picked computer's: this one's own is in the list.
    const active =
      own && shown != null
        ? fleet?.devices.find((d) => d.id === "local")?.mining === "mining"
        : s?.state === "running" || s?.state === "paused";
    if (!active || !restarts(c, next)) return apply(next);
    asked.current = true;
    setAsk(next);
  };
  const answer = (yes: boolean) => {
    if (yes && ask) void apply(ask);
    else setRound((r) => r + 1);
    asked.current = false;
    setAsk(null);
  };
  return (
    <Context.Provider value={{ c, save, round, asking: () => asked.current }}>
      {children}
      <ConfirmDialog
        open={ask != null}
        title={t("confirm.restart.title")}
        text={t("confirm.mode.body")}
        confirmLabel={t("confirm.mode.ok")}
        cancelLabel={t("confirm.cancel")}
        onConfirm={() => answer(true)}
        onCancel={() => answer(false)}
      />
    </Context.Provider>
  );
}
