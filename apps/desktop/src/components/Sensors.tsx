import { useEffect, useState } from "react";
import { api, type HardwareInfo } from "../lib/api";
import { hashrate } from "../lib/format";
import { useT } from "../lib/i18n";
import { type Sample, useApp, useAppPick } from "../lib/store";
import { Spark, useSeries } from "./Spark";
import { cx } from "./ui";

/** Colour for a temperature against the user's safety limit; none below it. */
function tempTone(t: number | null | undefined, max: number) {
  if (t == null || t < max - 10) return undefined;
  return t >= max ? "text-stop" : "text-hold";
}

/** A reading of a chip: its figure and its last 5 minutes. */
interface Reading {
  label: string;
  value: number | null | undefined;
  show?: (v: number) => string;
  unit?: string;
  /** What it must stay under, on the chart and beside the figure. */
  limit?: number | null;
  domain?: [number, number];
  values: (number | null)[];
  /** Colour of the figure and its line, when it says something (hot, below expected). */
  tone?: string;
}

const whole = (v: number) => v.toFixed(0);

/**
 * The chips the shown computer mines with: speed, temperature (amber near the limit, red past
 * it), draw and load, each with its last 5 minutes. What doesn't mine is a line under them.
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
  const cpuMining = status?.state === "running" && onCpu;
  const h = status?.stats?.hashrate10s ?? status?.stats?.hashrate60s ?? null;
  const series = useSeries();
  // The graphics built into the processor, beside a real card: it doesn't mine, so it isn't here.
  const cards = status?.gpus ?? [];
  const miners = cards.filter((g) => g.expected != null);
  const idle = (i: number) =>
    miners.length > 0 && cards[i]?.expected == null && cards[i]?.hashrate == null;
  const cpu = hw?.cpuBrand || t("hw.cpu");

  return (
    <section aria-label={t("hw.sensors")} className="divide-y divide-line">
      {onCpu ? (
        <Chip
          name={cpu}
          perWatt={cpuMining && h && live?.powerW ? h / live.powerW : null}
          readings={[
            {
              label: t("gpu.hashrate"),
              value: cpuMining ? h : null,
              show: hashrate,
              values: series((s) => (cpuMining ? s.hash : null)),
            },
            {
              label: t("gpu.temp"),
              value: live?.cpuTempC,
              unit: "°C",
              limit: maxT,
              values: series((s) => s.cpuTemp),
              tone: tempTone(live?.cpuTempC, maxT),
            },
            {
              label: t("gpu.power"),
              value: live?.powerW,
              unit: "W",
              values: series((s) => s.cpuPower),
            },
            {
              label: t("gpu.load"),
              value: live?.cpuUsage,
              unit: "%",
              domain: [0, 104],
              values: series((s) => s.cpu),
            },
          ]}
        />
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
          {live && <Quiet name={cpu} load={live.cpuUsage} temp={live.cpuTempC} maxT={maxT} />}
        </>
      )}
    </section>
  );
}

/** The processor while the card mines: how busy and how hot, on one line. */
function Quiet({
  name,
  load,
  temp,
  maxT,
}: {
  name: string;
  load: number;
  temp: number | null;
  maxT: number;
}) {
  const t = useT();
  return (
    <p className="num flex items-baseline gap-5 py-3 text-sm text-muted">
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span>
        {t("gpu.load")} <span className="text-fg">{whole(load)} %</span>
      </span>
      {temp != null && (
        <span>
          {t("gpu.temp")}{" "}
          <span className={tempTone(temp, maxT) ?? "text-fg"}>{whole(temp)} °C</span>
        </span>
      )}
    </p>
  );
}

/** One chip: its name, then its figures side by side, each over its own chart. */
function Chip({
  name,
  perWatt,
  fan,
  warn,
  readings,
}: {
  name: string;
  perWatt: number | null;
  fan?: number | null;
  warn?: string | false;
  readings: Reading[];
}) {
  const t = useT();
  return (
    <div className="pt-2 pb-4">
      <p className="num mb-4 flex items-baseline gap-4 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        {warn ? (
          <span className="text-hold">{warn}</span>
        ) : (
          perWatt != null && (
            <span className="text-muted">{t("gpu.efficiency", { v: hashrate(perWatt) })}</span>
          )
        )}
        {fan != null && (
          <span className="text-muted">
            {t("gpu.fan")} {whole(fan)} %
          </span>
        )}
      </p>
      <div className="grid grid-cols-4 gap-x-6">
        {readings.map((r) => (
          <div key={r.label} className="min-w-0">
            <p className="text-sm text-muted">{r.label}</p>
            <p className={cx("num mb-2 text-xl font-semibold whitespace-nowrap", r.tone)}>
              {r.value != null ? (r.show ?? whole)(r.value) : "—"}
              {r.value != null && r.unit && (
                <span className="text-sm font-medium text-muted">
                  {r.limit != null && ` / ${whole(r.limit)}`} {r.unit}
                </span>
              )}
            </p>
            <Spark
              className="h-14"
              values={r.values}
              domain={r.domain}
              limit={r.limit ?? undefined}
              tone={r.tone}
              label={r.label}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** One card: its readings, and how its speed compares with the same model elsewhere. */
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
  const total = useApp((s) =>
    alone && s.status?.state === "running" ? (s.status.stats?.hashrate10s ?? null) : null,
  );
  if (!g) return null;
  const h = row?.hashrate ?? total;
  const share = h != null && row?.expected ? h / row.expected : null;
  const low = share != null && share < 0.8;
  return (
    <Chip
      name={g.name}
      fan={g.fanPercent}
      perWatt={h != null && g.powerW ? h / g.powerW : null}
      warn={low && t("gpu.belowExpected", { p: Math.round(share * 100) })}
      readings={[
        {
          label: t("gpu.hashrate"),
          value: h,
          show: hashrate,
          values: series((s) => s.gpus[i]?.hash ?? (alone ? s.hash : null)),
          tone: low ? "text-hold" : undefined,
        },
        {
          label: t("gpu.temp"),
          value: g.tempC,
          unit: "°C",
          limit: maxT,
          values: series((s) => s.gpus[i]?.temp ?? null),
          tone: tempTone(g.tempC, maxT),
        },
        {
          label: t("gpu.power"),
          value: g.powerW,
          unit: "W",
          limit: g.powerLimitW,
          values: series((s) => s.gpus[i]?.power ?? null),
        },
        {
          label: t("gpu.load"),
          value: g.utilPercent,
          unit: "%",
          domain: [0, 104],
          values: series((s) => s.gpus[i]?.util ?? null),
        },
      ]}
    />
  );
}
