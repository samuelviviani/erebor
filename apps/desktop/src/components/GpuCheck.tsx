import type { AppConfig, Status } from "../lib/api";
import type { useT } from "../lib/i18n";
import type { Note } from "./Alerts";

/** Below this share of the usual hashrate the card is flagged. */
const LOW = 0.85;
/** Hashrate settles after a few minutes: no verdict before. */
const WARM_SECS = 180;
/** The efficiency search is offered after an hour of mining. */
const OFFER_SECS = 3600;

/**
 * What there is to say about a computer's graphics cards while they mine, good or bad:
 * whether they earn what that model usually does on this coin (all cards together: a low
 * share is the first sign of a stuck clock, a hot card or another app on the GPU), and, after
 * an hour with a known electricity price and no power limit yet, that the efficiency search
 * may save some. Dismissed, a good one stays away; a low share is said again another day.
 */
export function gpuNotes(
  t: ReturnType<typeof useT>,
  device: string,
  source: string,
  s: Status,
  c: AppConfig | null,
  now: number,
): Note[] {
  // The efficiency search lowers power on purpose.
  const tuning = s.job?.kind === "tune" && !s.job.done;
  if (s.state !== "running" || s.coin.device !== "gpu" || tuning) return [];
  const started = Math.round(now - s.sessionSecs);
  const note = (id: string, after: number, n: Pick<Note, "level" | "code" | "text" | "action">) => {
    const key = `${device}:${id}`;
    return { key, id: key, ts: started + after, source, device, ...n };
  };
  const out: Note[] = [];
  const rows = s.gpus.filter((g) => g.hashrate != null && g.expected);
  if (s.sessionSecs >= WARM_SECS && rows.length) {
    const sum = (f: (g: (typeof rows)[number]) => number) => rows.reduce((a, g) => a + f(g), 0);
    const share = sum((g) => g.hashrate!) / sum((g) => g.expected!);
    const low = share < LOW;
    const names = s.hardware.gpus.map((g) => g.name);
    const gpu = names.length === 1 ? names[0] : t("gpuCheck.cards", { n: names.length });
    const day = Math.floor(started / 86_400);
    out.push(
      note(low ? `gpu-low:${s.coin.id}:${day}` : `gpu-ok:${s.coin.id}`, WARM_SECS, {
        level: low ? "warning" : "good",
        code: "gpu_share",
        text: t(low ? "gpuCheck.low" : "gpuCheck.ok", {
          gpu,
          p: Math.round(share * 100),
          c: s.coin.name,
        }),
        action: low ? "charts" : undefined,
      }),
    );
  }
  if (
    s.sessionSecs >= OFFER_SECS &&
    s.energyPrice != null &&
    s.powerW != null &&
    c?.performance.gpuPowerLimitW === null &&
    (!s.job || s.job.done)
  )
    out.push(
      note("tune", OFFER_SECS, {
        level: "good",
        code: "tune_offer",
        text: t("gpuCheck.tune"),
        action: "tune",
      }),
    );
  return out;
}
