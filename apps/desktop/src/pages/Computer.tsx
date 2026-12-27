import { useEffect, useState, type CSSProperties } from "react";
import { useLiveConfig } from "../components/LiveConfig";
import { TempDial } from "../components/ComputerFigures";
import { useShown } from "../components/Layout";
import { Group, Item, NumberField, Sub } from "../components/rows";
import { JobProgress } from "../components/shared";
import { Button, Switch as Sw } from "../components/ui";
import { api, type HardwareInfo } from "../lib/api";
import { toastError, useT } from "../lib/i18n";
import { useApp, useAppPick } from "../lib/store";

/**
 * The machine: its temperature and safety limits, the graphics card. Its live charts are
 * under its line on Home (`components/Sensors.tsx`); miners, pool, benchmark and log are in Advanced.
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
