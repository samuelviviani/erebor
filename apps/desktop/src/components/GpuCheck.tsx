import { CircleAlert, CircleCheck, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../lib/api";
import { translateError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { JobProgress } from "./shared";
import { Button } from "./ui";

/** Below this share of the usual hashrate the card is flagged. */
const LOW = 0.85;
/** Hashrate settles after a few minutes: no verdict before. */
const WARM_SECS = 180;
/** The efficiency search is offered after an hour of mining. */
const OFFER_SECS = 3600;
const OFFER_KEY = "erebor.tuneOffered";

/**
 * Is the graphics card earning what that model usually does on this coin? Measured vs
 * the GPU table, all cards together: a low share is the first sign of a stuck clock,
 * a hot card or another app on the GPU.
 */
export function GpuHealth() {
  const t = useT();
  const { status, setPage } = useAppPick("status", "setPage");
  if (
    !status ||
    status.state !== "running" ||
    status.coin.device !== "gpu" ||
    status.sessionSecs < WARM_SECS ||
    // The efficiency search lowers power on purpose.
    (status.job?.kind === "tune" && !status.job.done)
  )
    return null;
  const rows = status.gpus.filter((g) => g.hashrate != null && g.expected);
  if (!rows.length) return null;
  const share =
    rows.reduce((a, g) => a + g.hashrate!, 0) / rows.reduce((a, g) => a + g.expected!, 0);
  const p = Math.round(share * 100);
  const names = status.hardware.gpus.map((g) => g.name);
  const gpu = names.length === 1 ? names[0] : t("gpuCheck.cards", { n: names.length });
  const low = share < LOW;
  const Icon = low ? CircleAlert : CircleCheck;
  return (
    <p role="status" className="flex items-start gap-2 text-sm leading-relaxed text-muted">
      <Icon
        className={low ? "mt-0.5 size-4 shrink-0 text-warn" : "mt-0.5 size-4 shrink-0 text-accent"}
        aria-hidden
      />
      <span>
        {t(low ? "gpuCheck.low" : "gpuCheck.ok", { gpu, p, c: status.coin.name })}{" "}
        {low && (
          <button
            type="button"
            onClick={() => setPage("computer")}
            className="text-accent hover:underline"
          >
            {t("gpuCheck.open")}
          </button>
        )}
      </span>
    </p>
  );
}

/**
 * After an hour of GPU mining with a known electricity price and no power limit yet:
 * offer the efficiency search once (it lives on the Computer page otherwise).
 */
export function TuneOffer() {
  const t = useT();
  const { status, config, toast } = useAppPick("status", "config", "toast");
  const [gone, setGone] = useState(() => localStorage.getItem(OFFER_KEY) === "1");
  const job = status?.job;
  if (job?.kind === "tune" && !job.done) return <JobProgress />;
  if (
    gone ||
    !status ||
    !config ||
    status.state !== "running" ||
    status.coin.device !== "gpu" ||
    status.sessionSecs < OFFER_SECS ||
    status.energyPrice == null ||
    status.powerW == null ||
    config.performance.gpuPowerLimitW != null ||
    (!!job && !job.done)
  )
    return null;
  const hide = () => {
    localStorage.setItem(OFFER_KEY, "1");
    setGone(true);
  };
  const run = async () => {
    try {
      await api.tunePower();
      localStorage.setItem(OFFER_KEY, "1");
    } catch (e) {
      toast("error", translateError(config.language, errorText(e)));
    }
  };
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface-2/40 p-4">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t("gpuCheck.tune.title")}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">{t("gpuCheck.tune.body")}</p>
        <Button size="sm" className="mt-3" onClick={run}>
          {t("tune.run")}
        </Button>
      </div>
      <button
        type="button"
        onClick={hide}
        aria-label={t("gpuCheck.tune.hide")}
        className="rounded-full p-1 text-faint hover:bg-surface-2 hover:text-fg"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
