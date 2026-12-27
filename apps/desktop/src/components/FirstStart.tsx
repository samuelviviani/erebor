import { useEffect, useRef, useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { api, type HardwareInfo } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useAppPick } from "../lib/store";
import { Popover, PopoverAnchor, PopoverContent } from "./shadcn/popover";
import { AntivirusCard, JobProgress, MinerSetup } from "./shared";
import { Button, cx, PANEL } from "./ui";

/*
 * After the setup, on Home: the miners install themselves, and the first Start explains the
 * panel's own controls in place, then mines.
 */

const KEY = "erebor.firstStart";
/** Set when the setup ends, gone once this computer has mined. */
export const firstStart = {
  pending() {
    try {
      return localStorage.getItem(KEY) != null;
    } catch {
      return false;
    }
  },
  begin() {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // No storage: Home works as always, only without the tour.
    }
  },
  done() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing was kept either.
    }
  },
};

/**
 * Installs the pinned miners without asking, one after the other: XMRig for the processor,
 * the graphics card's when it can be used. `card` is what needs the person: Windows
 * Defender's consent, a failed download.
 */
export function usePrepare(on: boolean): {
  ready: boolean;
  installing: boolean;
  share: number;
  card: ReactNode;
} {
  const t = useT();
  const { config, info, status, refreshStatus } = useAppPick(
    "config",
    "info",
    "status",
    "refreshStatus",
  );
  const c = config!;
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [skipDefender, setSkipDefender] = useState(false);
  const tried = useRef<Set<string>>(new Set());
  const [attempt, setAttempt] = useState(0); // "Retry" after a failed install
  const retry = () => {
    tried.current.clear();
    setAttempt((n) => n + 1);
  };
  const job = status?.job;
  const installing = job?.kind === "install" && !job.done;
  const paid = !!c.wallet || Object.keys(c.coinWallets ?? {}).length > 0;
  const wanted = on && paid;
  // Windows: installing before the Defender choice would get the miner quarantined.
  const waitDefender =
    !!info?.platform.startsWith("windows") && !c.defenderAllowed && !skipDefender;
  // Monero is mined with the processor only; every other destination can use the GPU.
  const wantsGpu =
    !!hw?.gpus.some((g) => /nvidia|geforce|amd|radeon/i.test(`${g.vendor ?? ""} ${g.name}`)) &&
    !!info?.srbminerPinnedAvailable &&
    (!!c.wallet || Object.keys(c.coinWallets ?? {}).some((id) => id !== "XMR"));

  useEffect(() => {
    if (wanted && !hw)
      api
        .detectHardware()
        .then(setHw)
        .catch(() => {});
  }, [wanted, hw]);
  useEffect(() => {
    if (!wanted || !hw || installing || waitDefender) return;
    const kind =
      !c.miner.path && info?.xmrigPinnedAvailable
        ? "xmrig"
        : wantsGpu && !c.srbminer.path
          ? "srbminer"
          : wantsGpu && !c.lolminer.path && info?.lolminerPinnedAvailable
            ? "lolminer"
            : null;
    if (!kind || tried.current.has(kind)) return;
    tried.current.add(kind);
    api.installMiner(kind).then(refreshStatus).catch(toastError);
  }, [
    wanted,
    hw,
    installing,
    waitDefender,
    wantsGpu,
    c.miner.path,
    c.srbminer.path,
    c.lolminer.path,
    attempt,
  ]);

  // GPU miners are a bonus: a failed download does not block mining.
  const gpuDone = (k: "srbminer" | "lolminer") => !!c[k].path || tried.current.has(k);
  const ready =
    !wanted ||
    (!!hw &&
      !!c.miner.path &&
      !installing &&
      (!wantsGpu || (gpuDone("srbminer") && gpuDone("lolminer"))));
  const paths = [c.miner, ...(wantsGpu ? [c.srbminer, c.lolminer] : [])];
  const share =
    (paths.filter((m) => m.path).length + (installing ? job.progress : 0)) / paths.length;
  const failed =
    !installing && !c.miner.path && !!job?.error && job.error !== "blocked_by_antivirus";
  // No build of ours for this system: only a miner that is already here will do.
  const ownMiner = !c.miner.path && !!info && !info.xmrigPinnedAvailable;
  return {
    ready,
    installing: wanted && installing,
    share,
    card: wanted && !ready && (
      <>
        <AntivirusCard before onSkip={() => setSkipDefender(true)} onRetry={retry} />
        {failed && (
          <>
            <JobProgress />
            <Button variant="ghost" onClick={retry}>
              {t("computer.retry")}
            </Button>
          </>
        )}
        {ownMiner && <MinerSetup kind="xmrig" />}
      </>
    ),
  };
}

export interface Tour {
  /** The step shown; `null` when there is no tour. */
  at: number | null;
  go: (to: number | null) => void;
  /** Ends it and mines. */
  start: () => void;
}
const STEPS = 3;

/** A part of the panel the tour stops at: lit while the others fade, explained beside. */
export function Stop({
  tour,
  step,
  title,
  children,
  text,
}: {
  tour: Tour;
  step: number;
  title: string;
  text: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const here = tour.at === step;
  const last = step === STEPS - 1;
  useEffect(() => {
    if (here) ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [here]);
  return (
    <Popover open={here}>
      <PopoverAnchor asChild>
        <div
          ref={ref}
          className={cx(
            "transition-opacity duration-300",
            tour.at != null && !here && "opacity-30",
          )}
        >
          {children}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="left"
        sideOffset={14}
        collisionPadding={16}
        aria-label={title}
        // The control beside it can be tried meanwhile; Escape leaves without mining.
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={() => tour.go(null)}
        className={cx(PANEL, "w-[320px] overflow-visible! p-5!")}
      >
        <p className="text-[17px] font-bold tracking-tight">{title}</p>
        <div className="mt-1.5 space-y-2 text-[15px] leading-relaxed text-muted">{text}</div>
        <div className="mt-5 flex items-center gap-2">
          <span className="num flex-1 text-sm text-muted">
            {t("first.step", { n: step + 1, of: STEPS })}
          </span>
          {!last && (
            <button
              type="button"
              onClick={tour.start}
              className="press h-10 rounded-xl px-3 text-sm font-semibold text-muted hover:bg-fill hover:text-fg"
            >
              {t("first.skip")}
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={() => (last ? tour.start() : tour.go(step + 1))}
            className="press h-10 rounded-xl bg-accent-solid px-4 text-sm font-semibold text-accent-fg"
          >
            {t(last ? "first.start" : "onb.next")}
          </button>
        </div>
        <PopoverPrimitive.Arrow width={18} height={9} className="fill-[var(--surface-3)]" />
      </PopoverContent>
    </Popover>
  );
}
