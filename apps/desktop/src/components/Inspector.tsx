import { ChevronRight, HeartHandshake, SlidersHorizontal, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import type { Day } from "../pages/Home";
import { api, dayValue, fleet, type AppConfig, type Preset } from "../lib/api";
import { chips, hashrate, about } from "../lib/format";
import { useMoney } from "../lib/currency";
import { toastError, useLocale, useT } from "../lib/i18n";
import { shareOf, useApp, useAppPick } from "../lib/store";
import { CoinAdvice } from "./Advice";
import { useCoinChange, useCoinOptions } from "./CoinChange";
import { CoinIcon } from "./CoinIcon";
import { KIND_ICON, tempTone, useIssue, watts } from "./fleet";
import { feeLeft, useMinerPhase } from "./MinerStatus";
import { firstStart, Stop, usePrepare, type Tour } from "./FirstStart";
import { HibernateButton, HibernateCountdown, WakeButton } from "./Hibernate";
import { LiveConfig } from "./LiveConfig";
import { LevelPicker, PauseFor, RunButton, ShareSlider } from "./MiningControls";
import { Outside } from "./Outside";
import { RuleTiles } from "./RuleTiles";
import { AntivirusCard, JobProgress } from "./shared";
import { Spark, useSeries } from "./Spark";
import { ConfirmDialog, cx, Select } from "./ui";

/**
 * The picked computer: start or stop it, its live figures, and what is chosen day
 * by day (which coin, how hard, the rules that make it wait). Opening it shows everything about it.
 */
export function Inspector({ day }: { day: Day }) {
  const t = useT();
  const { row } = day;
  const setPage = useApp((s) => s.setPage);
  const target = useApp((s) => s.target);
  // Its own data is still loading right after it is picked: the last computer's isn't shown.
  const ready = useApp((s) => !!s.status && !!s.config);
  const down = row.id !== "local" && row.conn !== "online";
  const mine = !down && row.id === (target ?? "local");
  const Icon = KIND_ICON[row.kind];
  const who = (
    <>
      <Icon className="size-6 shrink-0 text-accent" strokeWidth={1.7} aria-hidden />
      <span className="min-w-0 flex-1">
        <h2 className="truncate font-display text-2xl leading-tight" title={row.name}>
          {row.name}
        </h2>
        <span className="mt-0.5 block truncate text-muted" title={row.hardware}>
          {chips(row.hardware).join(" · ")}
          {row.simulated && ` · ${t("fleet.simulated")}`}
        </span>
      </span>
    </>
  );
  return (
    <>
      <header key={`name-${row.id}`} className="page-in">
        {down ? (
          <div className="flex items-center gap-3">{who}</div>
        ) : (
          <button
            type="button"
            aria-label={t("day.open", { d: row.name })}
            onClick={() => setPage("overview")}
            className="press group/open -mx-3 -my-2 flex w-[calc(100%+24px)] items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-fill"
          >
            {who}
            <ChevronRight
              className="size-5 shrink-0 text-muted transition-[color,translate] group-hover/open:translate-x-0.5 group-hover/open:text-fg"
              aria-hidden
            />
          </button>
        )}
      </header>
      {down ? <Unreachable day={day} /> : mine && ready && <Controls key={row.id} day={day} />}
    </>
  );
}

/** It doesn't answer: why, try again, or take it off the list. */
function Unreachable({ day: { row } }: { day: Day }) {
  const t = useT();
  const issue = useIssue()(row);
  const { refreshFleet, toast } = useAppPick("refreshFleet", "toast");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await fleet.refresh();
      await refreshFleet();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const asleep = row.error === "hibernated";
  const wakes = !!row.actions.wake?.supported && row.conn !== "unauthorized";
  return (
    <div className="space-y-3.5">
      <p className={cx("leading-relaxed", asleep ? "text-muted" : "text-danger")} role="status">
        {asleep ? t("err.hibernated") : (issue?.text ?? t(`fleet.conn.${row.conn}`))}
      </p>
      {!(asleep && wakes) && (
        <p className="leading-relaxed text-muted">
          {t(
            row.conn === "unauthorized"
              ? "fleet.unauthorized.help"
              : asleep
                ? "hibernate.byHand"
                : "day.checkIt",
          )}
        </p>
      )}
      {wakes && <WakeButton row={row} />}
      <button
        type="button"
        onClick={retry}
        disabled={busy}
        className="press h-12 w-full rounded-[14px] bg-fill font-semibold transition-colors hover:bg-surface-3 disabled:opacity-50"
      >
        {t("computer.retry")}
      </button>
      {row.actions.remove.supported && (
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="press h-11 w-full rounded-[14px] text-muted transition-colors hover:bg-fill hover:text-danger"
        >
          {t("fleet.remove")}
        </button>
      )}
      <ConfirmDialog
        open={confirm}
        danger
        title={t("fleet.remove.title", { name: row.name })}
        text={t("fleet.remove.agent")}
        confirmLabel={t("fleet.remove")}
        cancelLabel={t("cancel")}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setConfirm(false);
          try {
            await fleet.remove(row.id);
            useApp.setState({ deviceId: null });
            await refreshFleet();
            toast("info", t("fleet.removed"));
          } catch (e) {
            toastError(e);
          }
        }}
      />
    </div>
  );
}

const field = "h-11! rounded-xl! border-0 bg-fill! px-3 text-base font-semibold shadow-none";

function Controls({ day }: { day: Day }) {
  const t = useT();
  const { row } = day;
  const { config, status, saveConfig, refreshStatus, refreshFleet } = useAppPick(
    "config",
    "status",
    "saveConfig",
    "refreshStatus",
    "refreshFleet",
  );
  const c = config!;
  const s = status!;
  const phase = useMinerPhase();
  const sensors = useApp((st) => st.sensors === row.id);
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const active = s.state === "running" || s.state === "paused" || !!s.held;
  const mining = s.state === "running";
  // This computer, just set up: its miners arrive, and the first Start explains the panel.
  const [first, setFirst] = useState(() => row.id === "local" && firstStart.pending());
  const fresh = first && !c.demoMode && !active;
  const prep = usePrepare(fresh);
  const step = useApp((st) => st.tourStep);
  const setStep = (tourStep: number | null) => useApp.setState({ tourStep });
  useEffect(() => {
    // Started from anywhere: nothing left to explain.
    if (first && mining && !c.demoMode) {
      firstStart.done();
      setFirst(false);
      useApp.setState({ tourStep: null });
    }
  }, [first, mining, c.demoMode]);
  const options = useCoinOptions();
  const best = options.find((o) => o.coin.id === s.coin.id);
  const loses = best != null && (dayValue(best) ?? 0) < 0;
  const save = (next: AppConfig) => saveConfig(next).catch(toastError);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toastError(e);
    } finally {
      await Promise.all([refreshStatus(), refreshFleet()]);
      setBusy(false);
    }
  };
  const tour: Tour = {
    at: fresh && prep.ready ? step : null,
    go: setStep,
    start: () => {
      setStep(null);
      void run(api.startMining);
    },
  };
  const fee = feeLeft(s);
  const clock = (secs: number) =>
    new Date(Date.now() + secs * 1000).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
  // Only what the row on the left doesn't say: a step in progress, a break, what blocks it.
  const said = !prep.ready
    ? null
    : phase.busy || s.state === "error" || (!active && s.startBlocker)
      ? phase.text
      : s.held
        ? t(`home.sub.held.${s.held}`)
        : s.resumeInSecs != null
          ? t("dash.resumeIn", { m: Math.max(1, Math.ceil(s.resumeInSecs / 60)) })
          : s.rulesOffSecs != null
            ? t("day.now.until", { t: clock(s.rulesOffSecs) })
            : null;
  const [speed, unit] = hashrate(mining ? (s.stats?.hashrate10s ?? row.hashrate) : null).split(" ");
  const speeds = useSeries()((x) => x.hash);

  return (
    <div className="page-in flex flex-col gap-6">
      <div>
        <div className="flex gap-2">
          <RunButton
            active={active}
            busy={busy || prep.installing || (active && phase.busy)}
            disabled={busy || !prep.ready || (!active && !!s.startBlocker) || tour.at != null}
            label={
              prep.installing
                ? t("first.installing", { n: Math.floor(prep.share * 100) })
                : t(active ? "day.stop" : s.resumeInSecs != null ? "day.resume" : "day.start")
            }
            onClick={() =>
              fresh ? setStep(0) : void run(active ? api.stopMining : api.startMining)
            }
          />
          {mining && <PauseFor disabled={busy} onPick={(m) => run(() => api.stopFor(m))} />}
          {/* Only when a rule makes it wait (older agents can't: `undefined`). */}
          {s.held && s.rulesOffSecs !== undefined && (
            <PauseFor now disabled={busy} onPick={(m) => run(() => api.mineNow(m))} />
          )}
          {!fresh && !c.demoMode && (
            <HibernateButton
              name={row.name}
              disabled={busy || s.hibernateInSecs != null}
              run={run}
            />
          )}
        </div>
        {s.hibernateInSecs != null && (
          <HibernateCountdown
            secs={s.hibernateInSecs}
            onCancel={() => void run(api.cancelHibernate)}
          />
        )}
        {said && (
          <p
            role="status"
            className={cx(
              "mt-2.5 flex gap-2 text-sm leading-relaxed",
              s.state === "error" || (!active && s.startBlocker) ? "text-danger" : "text-muted",
            )}
          >
            {!active && s.resumeInSecs != null && (
              <Timer className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            {said}
          </p>
        )}
        {fee && (
          <p role="status" className="mt-2.5 flex gap-2 text-sm leading-relaxed text-muted">
            <HeartHandshake className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <span className="num font-medium text-fg">{t("devfee.session", { t: fee })}</span>{" "}
              {t("devfee.session.hint", { p: s.devfee.percent })}
            </span>
          </p>
        )}
      </div>

      {/* The live figures, over the hashrate of the last minutes; a click unfolds the charts under its line. */}
      <button
        type="button"
        onClick={() => useApp.setState({ sensors: sensors ? null : row.id })}
        aria-label={t("hw.sensors")}
        aria-expanded={sensors}
        className="press -mx-3 -my-2 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-fill"
      >
        <span className="grid grid-cols-3 gap-2">
          <Readout
            value={
              unit ? Number(speed).toLocaleString(locale, { maximumSignificantDigits: 3 }) : "—"
            }
            sub={unit ?? t("fleet.hashrate")}
          />
          <Readout
            value={row.tempC != null ? `${Math.round(row.tempC)}°` : "—"}
            tone={tempTone(row)}
            sub={row.maxTempC != null ? `max ${Math.round(row.maxTempC)}°` : t("fleet.col.temp")}
          />
          <Readout
            value={mining && row.powerW != null ? watts(row.powerW) : "—"}
            sub={t("day.draw")}
          />
        </span>
        {(mining || speeds.some((v) => v != null)) && (
          <span className="mt-3 block">
            <Spark values={speeds} label={t("day.speedLive")} />
            <span aria-hidden className="mt-1.5 block text-xs text-faint">
              {t("day.speedLive")}
            </span>
          </span>
        )}
      </button>

      <div className="flex flex-col gap-[18px] border-t border-line pt-5">
        <Stop tour={tour} step={0} title={t("first.coin")} text={t("first.coin.body")}>
          <CoinField />
        </Stop>
        <Stop tour={tour} step={1} title={t("first.power")} text={t("first.power.body")}>
          <PowerField active={active} save={save} c={c} gpu={s.coin.device === "gpu"} />
        </Stop>
        <Stop
          tour={tour}
          step={2}
          title={t("first.rules")}
          text={
            <>
              <p>{t("first.rules.body")}</p>
              {loses && <p className="text-warn">{t("first.rules.loss")}</p>}
            </>
          }
        >
          <LiveConfig>
            <RuleTiles />
          </LiveConfig>
        </Stop>
      </div>

      {/* Only when there is something to say. */}
      <div className="space-y-4 empty:hidden">
        {prep.card || <AntivirusCard />}
        <Outside />
        <CoinAdvice card={false} warnOnly />
        {s.job?.kind === "tune" && !s.job.done && <JobProgress />}
      </div>
    </div>
  );
}

function Readout({ value, sub, tone }: { value: string; sub: string; tone?: string }) {
  return (
    <span className="min-w-0">
      <span className={cx("num block text-xl font-semibold whitespace-nowrap", tone)}>{value}</span>
      <span className="block truncate text-sm text-muted">{sub}</span>
    </span>
  );
}

function Label({
  children,
  aside,
  id,
}: {
  children: string;
  aside?: React.ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-2 flex items-center justify-between text-sm text-muted">
      <span id={id}>{children}</span>
      {aside}
    </div>
  );
}

/** Automatic, or one coin always: what each leaves a day is beside it. */
function CoinField() {
  const t = useT();
  const { signed } = useMoney();
  const { config, status } = useAppPick("config", "status");
  const options = useCoinOptions();
  const { ask, dialog } = useCoinChange();
  const cur = config!.energy.currency ?? "EUR";
  const now = status!.coin;
  const list = options
    .filter((o) => !o.blocker || o.coin.id === config!.coin)
    .sort((a, b) => (dayValue(b) ?? -1e9) - (dayValue(a) ?? -1e9));
  const line = (id: string, text: string, value?: number | null) => (
    <span className="flex items-center gap-2.5">
      <CoinIcon id={id} size={24} />
      {text}
      {value != null && (
        <span className="num font-normal text-muted">{about(signed(value, cur))}</span>
      )}
    </span>
  );
  return (
    <div>
      <Label>{t("day.coin")}</Label>
      <Select
        label={t("day.coin")}
        className={field}
        value={config!.coin}
        onChange={(id) =>
          ask(id, options.find((o) => o.coin.id === id)?.coin.name ?? t("coin.auto"))
        }
        items={[
          { value: "AUTO", label: line(now.id, t("day.auto", { c: now.name })) },
          ...(list.some((o) => o.coin.id === config!.coin) || config!.coin === "AUTO"
            ? []
            : [{ value: config!.coin, label: line(now.id, now.name) }]),
          ...list.map((o) => ({
            value: o.coin.id,
            label: line(o.coin.id, o.coin.name, dayValue(o)),
          })),
        ]}
      />
      {dialog}
    </div>
  );
}

/** How hard it works. A running miner restarts to change it, so that is asked first. */
function PowerField({
  c,
  gpu,
  active,
  save,
}: {
  c: AppConfig;
  gpu: boolean;
  active: boolean;
  save: (c: AppConfig) => Promise<unknown>;
}) {
  const t = useT();
  const p = c.performance;
  const preset = gpu ? (p.gpuPreset ?? "performance") : p.preset;
  const custom = (gpu ? p.customGpuPercent : p.customThreadsPercent) ?? 100;
  const share = shareOf(preset, custom);
  const [drag, setDrag] = useState(share);
  useEffect(() => setDrag(share), [share]);
  const [ask, setAsk] = useState<{ mode: string; next: Preset; percent: number } | null>(null);
  const apply = (next: Preset, percent: number) =>
    save({
      ...c,
      performance: gpu
        ? { ...p, gpuPreset: next, customGpuPercent: percent }
        : { ...p, preset: next, customThreadsPercent: percent },
    });
  const pick = (next: Preset, percent = custom) => {
    // The same share launches the miner the same way: nothing restarts, nothing to ask.
    if (!active || shareOf(next, percent) === share) return void apply(next, percent);
    setAsk({
      mode: next === "custom" ? `${percent}%` : t(`day.mode.${next}`),
      next,
      percent,
    });
  };
  const open = preset === "custom";
  return (
    <div>
      <Label
        id="power"
        aside={
          <button
            type="button"
            aria-expanded={open}
            aria-label={t("day.mode.adjust", { p: share })}
            onClick={() => pick(open ? "performance" : "custom", open ? custom : share)}
            className={cx(
              "num -my-1 -mr-2 flex items-center gap-1.5 rounded-full px-2 py-1 transition-colors hover:bg-fill hover:text-fg",
              open && "text-fg",
            )}
          >
            {gpu && p.gpuPowerLimitW != null
              ? t("day.upTo", { w: watts(p.gpuPowerLimitW) })
              : `${drag}% ${gpu ? "GPU" : "CPU"}`}
            <SlidersHorizontal className="size-3.5" aria-hidden />
          </button>
        }
      >
        {t("day.mode")}
      </Label>
      <LevelPicker
        value={preset}
        labelledBy="power"
        describe={(l) => t(`home.mode.${gpu ? "gpu." : ""}${l}.desc`)}
        onPick={(l) => pick(l)}
      />
      {open && (
        <ShareSlider
          value={drag}
          label={t("hw.mode.custom.share", { u: gpu ? "GPU" : "CPU" })}
          onChange={setDrag}
          onCommit={() => drag !== share && pick("custom", drag)}
        />
      )}
      <ConfirmDialog
        open={ask != null}
        title={t("confirm.mode.title", { m: ask?.mode ?? "" })}
        text={t("confirm.mode.body")}
        confirmLabel={t("confirm.mode.ok")}
        cancelLabel={t("confirm.cancel")}
        onConfirm={() => {
          if (ask) void apply(ask.next, ask.percent);
          setAsk(null);
        }}
        onCancel={() => {
          setAsk(null);
          setDrag(share);
        }}
      />
    </div>
  );
}
