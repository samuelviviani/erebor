import { useEffect, useState, type ReactNode } from "react";
import { api, type HardwareInfo } from "../lib/api";
import { bytes, hashrate } from "../lib/format";
import { useT } from "../lib/i18n";
import { type Sample, useApp, useAppPick } from "../lib/store";
import { Meter, useSeries } from "./Spark";

const CALM = "text-muted";

/** Colour for a temperature against the user's safety limit; grey below it. */
function tempTone(t: number | null | undefined, max: number) {
  if (t == null) return CALM;
  if (t >= max) return "text-stop";
  if (t >= max - 10) return "text-hold";
  return CALM;
}

const fix = (v: number | null | undefined, unit: string) =>
  v != null ? `${v.toFixed(0)} ${unit}` : "—";

/**
 * The chips the shown computer mines with, with live charts of the last 5 minutes: load,
 * temperature (amber near the limit, red past it), draw and speed. The others are a small line under them.
 */
export function Sensors() {
  const t = useT();
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  useEffect(() => {
    api
      .detectHardware()
      .then(setHw)
      .catch(() => {});
  }, []);
  const { status, config } = useAppPick("status", "config");
  const live = status?.hardware;
  const maxT = config?.safety.maxTempC ?? 85;
  // What it mines with, or will at the next start.
  const onCpu = status?.coin.device === "cpu";
  const cpuMining = status?.state === "running" && status.coin.device === "cpu";
  const h = status?.stats?.hashrate10s ?? status?.stats?.hashrate60s ?? null;
  const series = useSeries();
  // The graphics built into the processor, beside a real card: it doesn't mine.
  const cards = status?.gpus ?? [];
  const miners = cards.filter((g) => g.expected != null);
  const idle = (i: number) =>
    miners.length > 0 && cards[i]?.expected == null && cards[i]?.hashrate == null;
  const cpuTempTone = tempTone(live?.cpuTempC, maxT);

  return (
    <section aria-label={t("hw.sensors")} className="divide-y divide-line">
      {onCpu ? (
        <Chip
          name={hw?.cpuBrand || t("hw.cpu")}
          detail={
            hw && live
              ? `${hw.physicalCores ?? "—"}C/${hw.logicalThreads}T · RAM ${bytes(live.memUsedBytes).replace(/ GB$/, "")}/${bytes(live.memTotalBytes)}`
              : undefined
          }
        >
          <Meter
            label={t("gpu.load")}
            value={live ? `${live.cpuUsage.toFixed(0)} %` : "—"}
            values={series((s) => s.cpu)}
            max={100}
            tone={CALM}
          />
          <Meter
            label={t("gpu.temp")}
            value={live && live.cpuTempC == null ? t("na") : fix(live?.cpuTempC, "°C")}
            sub={live && live.cpuTempC == null ? t("na.temp") : undefined}
            values={series((s) => s.cpuTemp)}
            max={Math.max(maxT, 100)}
            tone={cpuTempTone}
            valueTone={cpuTempTone === CALM ? undefined : cpuTempTone}
          />
          <Meter
            label={t("gpu.power")}
            value={fix(live?.powerW, "W")}
            values={series((s) => s.cpuPower)}
            tone={CALM}
          />
          <Meter
            label={t("gpu.hashrate")}
            value={cpuMining && h ? hashrate(h) : "—"}
            values={series((s) => (cpuMining ? s.hash : null))}
            tone={CALM}
          />
        </Chip>
      ) : (
        <>
          {live?.gpus.map(
            (_, i) =>
              !idle(i) && (
                <GpuChip key={i} i={i} alone={miners.length === 1} maxT={maxT} series={series} />
              ),
          )}
          {hw && !live?.gpus.length && (
            <p className="py-3 text-xs leading-relaxed text-faint">
              {hw.gpus.length > 0 ? (
                <>
                  <span className="text-sm text-fg">{hw.gpus.map((g) => g.name).join(", ")}</span> ·{" "}
                  {t("gpu.noLive")}
                </>
              ) : (
                t("hw.gpus.none")
              )}
            </p>
          )}
        </>
      )}
      {live && (
        <ul className="space-y-1.5 py-3 empty:hidden">
          {live.gpus.map(
            (g, i) =>
              (onCpu || idle(i)) && (
                <Quiet
                  key={i}
                  name={g.name}
                  load={g.utilPercent}
                  temp={g.tempC}
                  power={g.powerW}
                  maxT={maxT}
                />
              ),
          )}
          {!onCpu && (
            <Quiet
              name={hw?.cpuBrand || t("hw.cpu")}
              load={live.cpuUsage}
              temp={live.cpuTempC}
              power={live.powerW}
              maxT={maxT}
            />
          )}
        </ul>
      )}
    </section>
  );
}

/** A chip that isn't the one mining: its readings on one small line, no charts. */
function Quiet({
  name,
  load,
  temp,
  power,
  maxT,
}: {
  name: string;
  load: number | null | undefined;
  temp: number | null | undefined;
  power: number | null | undefined;
  maxT: number;
}) {
  const t = useT();
  // What it can't read is left out.
  const figures = [
    [t("gpu.load"), load, "%", ""],
    [t("gpu.temp"), temp, "°C", tempTone(temp, maxT)],
    [t("gpu.power"), power, "W", ""],
  ] as const;
  return (
    <li className="flex items-baseline justify-between gap-4 text-xs text-muted">
      <span className="truncate">{name}</span>
      <span className="num flex shrink-0 gap-4">
        {figures.map(
          ([label, v, unit, tone]) =>
            v != null && (
              <span key={label} title={label} className={tone}>
                <span className="sr-only">{label} </span>
                {fix(v, unit)}
              </span>
            ),
        )}
      </span>
    </li>
  );
}

/** One chip: its name and specs on a line, then its charts side by side. */
function Chip({ name, detail, children }: { name: string; detail?: string; children: ReactNode }) {
  return (
    <div className="py-4">
      <p className="mb-3 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-faint">
          <span className="truncate">{name}</span>
        </span>
        {detail && <span className="num truncate text-xs text-faint">{detail}</span>}
      </p>
      <div className="grid grid-cols-4 gap-x-5">{children}</div>
    </div>
  );
}

/** One card: its readings, speed, and how it compares with the same model elsewhere. */
function GpuChip({
  i,
  alone,
  maxT,
  series,
}: {
  i: number;
  /** The only card that mines: engines up to 1.0.2 say its speed just as the total. */
  alone: boolean;
  maxT: number;
  series: <T>(f: (s: Sample) => T | null) => (T | null)[];
}) {
  const t = useT();
  const g = useApp((s) => s.status?.hardware.gpus[i]);
  const row = useApp((s) => s.status?.gpus[i]);
  if (!g) return null;
  const total = useApp((s) =>
    alone && s.status?.state === "running" ? (s.status.stats?.hashrate10s ?? null) : null,
  );
  const h = row?.hashrate ?? total;
  const share = h != null && row?.expected ? h / row.expected : null;
  const low = share != null && share < 0.8;
  const vram =
    g.memUsedMb != null && g.memTotalMb
      ? `${(g.memUsedMb / 1024).toFixed(1)} / ${(g.memTotalMb / 1024).toFixed(0)} GB`
      : null;
  const tone = tempTone(g.tempC, maxT);
  return (
    <Chip
      name={g.name}
      detail={[
        g.vendor,
        g.fanPercent != null && `${t("gpu.fan")} ${g.fanPercent.toFixed(0)}%`,
        vram,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <Meter
        label={t("gpu.load")}
        value={fix(g.utilPercent, "%")}
        values={series((s) => s.gpus[i]?.util ?? null)}
        max={100}
        tone={CALM}
      />
      <Meter
        label={t("gpu.temp")}
        value={fix(g.tempC, "°C")}
        values={series((s) => s.gpus[i]?.temp ?? null)}
        max={Math.max(maxT, 100)}
        tone={tone}
        valueTone={tone === CALM ? undefined : tone}
      />
      <Meter
        label={t("gpu.power")}
        value={fix(g.powerW, "W")}
        values={series((s) => s.gpus[i]?.power ?? null)}
        tone={CALM}
      />
      <Meter
        label={t("gpu.hashrate")}
        value={h != null ? hashrate(h) : "—"}
        sub={
          low
            ? t("gpu.belowExpected", { p: Math.round(share! * 100) })
            : h != null && g.powerW
              ? t("gpu.efficiency", { v: hashrate(h / g.powerW) })
              : undefined
        }
        values={series((s) => s.gpus[i]?.hash ?? (alone ? s.hash : null))}
        tone={low ? "text-hold" : CALM}
        valueTone={low ? "text-hold" : undefined}
      />
    </Chip>
  );
}
