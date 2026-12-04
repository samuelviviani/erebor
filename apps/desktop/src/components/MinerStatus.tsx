import { Power } from "lucide-react";
import { useState } from "react";
import { api, errorText, type Status } from "../lib/api";
import { hashrate } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { CoinIcon } from "./CoinIcon";
import { cx, Tip } from "./ui";

type Phase = "running" | "paused" | "error" | "stopped";

/** "12:34" left in the dev fee session, while the miner works for the project. */
export function feeLeft(s: Status | null | undefined): string | null {
  if (s?.state !== "running" || s.devfee.active !== "project") return null;
  const r = Math.max(0, Math.ceil(s.devfee.remainingSecs ?? 0));
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
}

/**
 * What the miner is doing right now, in a few words, including the moments in between
 * (coin change, start-up, connecting) so the state never looks blank.
 */
function useMinerPhase(): { state: Phase; text: string; busy: boolean } {
  const t = useT();
  const { status, coinBusy, config, restartUntil } = useAppPick(
    "status",
    "coinBusy",
    "config",
    "restartUntil",
  );
  const state = status?.state ?? "stopped";
  const s = status?.stats;
  const h = s?.hashrate10s ?? s?.hashrate60s ?? null;
  if (coinBusy) return { state, busy: true, text: t("phase.switching", { c: coinBusy }) };
  if (status?.restartInSecs != null)
    return { state, busy: true, text: t("dash.restartIn", { s: status.restartInSecs }) };
  if (state === "running" && Date.now() < restartUntil && (!s?.connected || h == null))
    return { state, busy: true, text: t("phase.restarting") };
  if (state === "running") {
    if (!s) return { state, busy: true, text: t("phase.starting") };
    if (!s.connected) return { state, busy: true, text: t("phase.connecting") };
    if (h == null) return { state, busy: true, text: t("phase.warmup") };
    const fee = feeLeft(status);
    if (fee)
      return { state, busy: false, text: `${hashrate(h)} · ${t("devfee.short", { t: fee })}` };
    return { state, busy: false, text: hashrate(h) };
  }
  if (state === "paused") return { state, busy: false, text: t("state.paused") };
  if (state === "error") return { state, busy: false, text: status?.error ?? t("state.error") };
  if (status?.held) return { state: "paused", busy: false, text: t(`held.${status.held}`) };
  if (status?.startBlocker)
    return {
      state,
      busy: false,
      text: translateError(config?.language ?? "en", status.startBlocker),
    };
  return { state, busy: false, text: t("phase.ready") };
}

/**
 * The power key's face: a round button with a power glyph. Idle: a still ring that turns green
 * on hover. Mining: a slow arc turns around it (motion-safe); hovering turns it red. Needs a
 * `group` parent (the button). `sm` is the same key in the status bar.
 */
export function PowerKnob({
  running,
  paused,
  busy,
  size = "lg",
}: {
  running: boolean;
  paused: boolean;
  busy: boolean;
  size?: "lg" | "sm";
}) {
  const lg = size === "lg";
  return (
    <span
      className={cx(
        "relative flex shrink-0 items-center justify-center rounded-full",
        lg ? "size-[84px]" : "size-9",
      )}
    >
      {running && (
        <>
          <svg
            aria-hidden
            viewBox="0 0 100 100"
            className="absolute inset-0 size-full text-go transition-colors duration-300 group-hover:text-stop motion-safe:animate-[spin_2.4s_linear_infinite]"
          >
            <circle
              cx="50"
              cy="50"
              r="47"
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.22}
              strokeWidth={lg ? 4.5 : 7}
            />
            <circle
              cx="50"
              cy="50"
              r="47"
              fill="none"
              stroke="currentColor"
              strokeWidth={lg ? 4.5 : 7}
              strokeLinecap="round"
              strokeDasharray="74 222"
              className="motion-reduce:[stroke-dasharray:none]"
            />
          </svg>
        </>
      )}
      <span
        aria-hidden
        className={cx(
          "absolute inset-0 rounded-full transition-colors duration-300",
          running
            ? "hidden"
            : busy
              ? "bg-fg opacity-30 motion-safe:animate-pulse"
              : paused
                ? "bg-warn/70"
                : "bg-line-strong group-hover:bg-go group-disabled:bg-line",
        )}
      />
      <span
        className={cx(
          "absolute flex items-center justify-center rounded-full bg-surface transition-colors duration-200",
          // Inside the arc while mining, so it is seen whole.
          lg ? (running ? "inset-[5px]" : "inset-[3px]") : running ? "inset-[3px]" : "inset-[2px]",
          running
            ? "text-go group-hover:text-stop"
            : paused
              ? "text-warn"
              : "text-muted group-hover:text-go group-disabled:text-faint",
        )}
      >
        <Power className={lg ? "size-8" : "size-4"} strokeWidth={2.25} />
      </span>
    </span>
  );
}

/**
 * Always-visible miner status (top of every page and of Settings): state, coin, what it
 * is doing right now (restarting, connecting…) and a start/stop button.
 */
/** `control`: show the small power key; off on Home, where the big one already is. */
export function StatusBar({ control = true }: { control?: boolean }) {
  const t = useT();
  const { status, config, toast, refreshStatus } = useAppPick(
    "status",
    "config",
    "toast",
    "refreshStatus",
  );
  const phase = useMinerPhase();
  const [busy, setBusy] = useState(false);
  const state = status?.state ?? "stopped";
  // Waiting (PC in use, not paying now) is on: the key looks paused and its action is stop.
  const held = !!status?.held;
  const active = state === "running" || state === "paused" || held;
  const toggle = async () => {
    setBusy(true);
    try {
      await (active ? api.stopMining() : api.startMining());
    } catch (e) {
      toast("error", translateError(config?.language ?? "en", errorText(e)));
    } finally {
      await refreshStatus();
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-14 min-w-0 items-center gap-3 text-sm">
      <div
        role="status"
        aria-live="polite"
        aria-label={t("status.label")}
        className="flex min-w-0 flex-1 items-center gap-2.5"
      >
        <span className="sr-only">{t(`state.${phase.state}`)}</span>
        {status && <CoinIcon id={status.coin.id} size={20} />}
        <span className="min-w-0 flex-1 truncate">
          {status && <span className="font-semibold">{status.coin.name}</span>}
          <span
            className={cx(
              "num ml-2",
              phase.busy ? "text-accent" : phase.state === "error" ? "text-danger" : "text-muted",
            )}
          >
            {phase.text}
          </span>
        </span>
      </div>
      {status && control && (
        <Tip content={active ? t("dash.stop.long") : t("dash.start.long")}>
          <button
            type="button"
            onClick={toggle}
            disabled={busy || (!active && !!status.startBlocker)}
            aria-label={active ? t("dash.stop.long") : t("dash.start.long")}

            className="group press shrink-0 rounded-full disabled:opacity-50"
          >
            <PowerKnob
              running={state === "running"}
              paused={state === "paused" || held}
              busy={busy || phase.busy}
              size="sm"
            />
          </button>
        </Tip>
      )}
    </div>
  );
}
