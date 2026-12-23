import type { Status } from "../lib/api";
import { hashrate } from "../lib/format";
import { translateError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";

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
export function useMinerPhase(): { state: Phase; text: string; busy: boolean } {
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
