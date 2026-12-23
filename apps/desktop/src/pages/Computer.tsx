import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useLiveConfig } from "../components/LiveConfig";
import { TempDial } from "../components/ComputerFigures";
import { useShown } from "../components/Layout";
import { Group, Item, NumberField, Sub } from "../components/rows";
import { JobProgress } from "../components/shared";
import { Meter, useSeries } from "../components/Spark";
import { Button, Switch as Sw } from "../components/ui";
import { api, type HardwareInfo } from "../lib/api";
import { bytes, hashrate } from "../lib/format";
import { toastError, useT } from "../lib/i18n";
import { type Sample, useApp, useAppPick } from "../lib/store";

/**
 * The machine: its temperature and safety limits, the graphics card, live charts of every chip.
 * Miners, pool, benchmark and log are in Advanced.
 */
export default function Computer() {
  const t = useT();
  const { c, save } = useLiveConfig();
  const temp = useShown()?.tempC ?? null;
  const saved = c.safety.maxTempC;
  const [max, setMax] = useState(saved);
  useEffect(() => setMax(saved), [saved]);
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  useEffect(() => {
    api
      .detectHardware()
      .then(setHw)
      .catch(() => {});
  }, []);
  const commit = () => max !== saved && void save({ ...c, safety: { ...c.safety, maxTempC: max } });
  const liveGpus = useApp((s) => s.status?.hardware.gpus.length ?? 0);
  const hasGpu = liveGpus > 0 || !!hw?.gpus.length;

  return (
    <div className="space-y-7">
      <Group title={t("section.computer")} help="temp">
        <div className="flex items-center gap-6 py-4">
          <TempDial temp={temp} max={max} className="w-32 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="flex justify-between gap-3 text-[15px]">
              {t("hw.maxTemp")} <span className="num font-semibold">{max}°</span>
            </p>
            <input
              type="range"
              min={60}
              max={95}
              value={max}
              aria-label={t("hw.maxTemp")}
              onChange={(e) => setMax(Number(e.target.value))}
              onPointerUp={commit}
              onKeyUp={commit}
              onBlur={commit}
              className="range mt-3"
              style={{ "--v": (max - 60) / 35 } as CSSProperties}
            />
          </div>
        </div>
        <Item label={t("hw.stopOnOverheat")}>
          <Sw
            aria-label={t("hw.stopOnOverheat")}
            checked={c.safety.stopOnOverheat}
            onCheckedChange={(stopOnOverheat) =>
              save({ ...c, safety: { ...c.safety, stopOnOverheat } })
            }
          />
        </Item>
        <Item label={t("settings.autoRestart")} hint={t("settings.autoRestart.desc")}>
          <Sw
            aria-label={t("settings.autoRestart")}
            checked={c.safety.autoRestart}
            onCheckedChange={(autoRestart) => save({ ...c, safety: { ...c.safety, autoRestart } })}
          />
        </Item>
        {hasGpu && (
          <>
            <Item label={t("settings.powerLimit")} hint={t("settings.powerLimit.hint")}>
              <NumberField
                label={t("settings.powerLimit")}
                suffix="W"
                placeholder="—"
                value={c.performance.gpuPowerLimitW}
                onCommit={(v) =>
                  save({
                    ...c,
                    performance: {
                      ...c.performance,
                      gpuPowerLimitW: v == null ? null : Math.round(v),
                    },
                  })
                }
              />
            </Item>
            <TuneRow />
          </>
        )}
      </Group>

      <Sensors hw={hw} />
    </div>
  );
}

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
 * Every chip with its live charts of the last 5 minutes, open on the page: load,
 * temperature (amber near the limit, red past it), draw and speed.
 */
function Sensors({ hw }: { hw: HardwareInfo | null }) {
  const t = useT();
  const { status, config } = useAppPick("status", "config");
  const live = status?.hardware;
  const maxT = config?.safety.maxTempC ?? 85;
  const cpuMining = status?.state === "running" && status.coin.device === "cpu";
  const h = status?.stats?.hashrate10s ?? status?.stats?.hashrate60s ?? null;
  const series = useSeries();
  const cpuTempTone = tempTone(live?.cpuTempC, maxT);

  return (
    <section aria-label={t("hw.sensors")} className="space-y-4">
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

      {live?.gpus.map((_, i) => (
        <GpuChip key={i} i={i} maxT={maxT} series={series} />
      ))}
      {!live?.gpus.length && hw && hw.gpus.length > 0 && (
        <p className="px-1 text-xs leading-relaxed text-faint">
          <span className="text-sm text-fg">{hw.gpus.map((g) => g.name).join(", ")}</span> ·{" "}
          {t("gpu.noLive")}
        </p>
      )}
      {hw && !hw.gpus.length && !live?.gpus.length && (
        <p className="px-1 text-xs text-faint">{t("hw.gpus.none")}</p>
      )}
    </section>
  );
}

/** One chip: its name and specs on a line, then its charts side by side. */
function Chip({ name, detail, children }: { name: string; detail?: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-soft">
      <p className="mb-4 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-faint">
          <span className="truncate">{name}</span>
        </span>
        {detail && <span className="num truncate text-xs text-faint">{detail}</span>}
      </p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5">{children}</div>
    </div>
  );
}

/** One card: its readings, speed, and how it compares with the same model elsewhere. */
function GpuChip({
  i,
  maxT,
  series,
}: {
  i: number;
  maxT: number;
  series: <T>(f: (s: Sample) => T | null) => (T | null)[];
}) {
  const t = useT();
  const g = useApp((s) => s.status?.hardware.gpus[i]);
  const row = useApp((s) => s.status?.gpus[i]);
  if (!g) return null;
  const h = row?.hashrate ?? null;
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
        values={series((s) => s.gpus[i]?.hash ?? null)}
        tone={low ? "text-hold" : CALM}
        valueTone={low ? "text-hold" : undefined}
      />
    </Chip>
  );
}

/** Efficiency search: tries lower power limits on the running miner and keeps the best. */
function TuneRow() {
  const t = useT();
  const { status } = useAppPick("status");
  const job = status?.job;
  const gpuMining = status?.state === "running" && status.coin.device === "gpu";
  const start = async () => {
    try {
      await api.tunePower();
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <>
      <Item label={t("tune.title")} hint={gpuMining ? t("tune.hint") : t("tune.needsGpu")}>
        <Button size="sm" onClick={start} disabled={!gpuMining || (!!job && !job.done)}>
          {t("tune.run")}
        </Button>
      </Item>
      {job?.kind === "tune" && (
        <Sub>
          <JobProgress />
        </Sub>
      )}
    </>
  );
}
