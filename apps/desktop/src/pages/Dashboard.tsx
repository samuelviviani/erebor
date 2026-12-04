import {
  Activity,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock,
  Coffee,
  HeartHandshake,
  Hourglass,
  Layers,
  Moon,
  Thermometer,
  Timer,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePresetChange } from "../components/CoinChange";
import { CoinAdvice } from "../components/Advice";
import { GpuHealth, TuneOffer } from "../components/GpuCheck";
import { RealBalanceLink } from "../components/shared";
import { CoinPicker } from "../components/CoinPicker";
import { ModeSelector } from "../components/ModeSelector";
import { feeLeft, PowerKnob } from "../components/MinerStatus";
import { payoutMode } from "../components/PayoutChoice";
import {
  Button,
  Card,
  ConfirmDialog,
  cx,
  Explain,
  type HelpTerm,
  Notice,
  PANEL,
  Segmented,
  Ticker,
  Tip,
} from "../components/ui";
import { Popover, PopoverContent, PopoverTrigger } from "../components/shadcn/popover";
import { api, errorText, own, type SeriesPoint } from "../lib/api";
import { coinAmount, duration, hashrate, money } from "../lib/format";
import { LOCALES, toastError, translateError, useLang, useLocale, useT } from "../lib/i18n";
import { shareOf, useApp, useRemote, useAppPick } from "../lib/store";
import { useShown } from "../components/Layout";
import { TrendChart } from "../components/fleet";
import { everyVisible } from "../lib/visible";

const MONTH_DAYS = 30;
/** Breaks offered by "Stop for…", in minutes. */
/** The breaks offered, in minutes, each with an icon that reads at a glance. */
const STOP_FOR: [number, LucideIcon][] = [
  [5, Timer],
  [15, Coffee],
  [30, Hourglass],
  [60, Clock],
  [24 * 60, Moon],
];

/** "Stop for…": a break, then mining starts again by itself. Same panel as notifications. */
function StopFor({ onPick }: { onPick: (minutes: number) => void }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const back = (m: number) => {
    const d = new Date(Date.now() + m * 60_000);
    const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString()
      ? time
      : t("dash.stopFor.tomorrow", { t: time });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="group/stop inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg aria-expanded:bg-surface-2 aria-expanded:text-fg">
        <Clock className="size-3.5" aria-hidden />
        {t("dash.stopFor")}
        <ChevronDown
          className="size-3.5 transition-transform duration-300 ease-[var(--ease)] group-aria-expanded/stop:rotate-180"
          aria-hidden
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        aria-label={t("dash.stopFor")}
        className={cx(PANEL, "w-72")}
      >
        <header className="px-4 pt-3 pb-2.5">
          <h2 className="text-sm font-semibold">{t("dash.stopFor")}</h2>
          <p className="mt-0.5 text-xs text-faint">{t("dash.stopFor.sub")}</p>
        </header>
        <ul className="border-t border-line/60 p-1">
          {STOP_FOR.map(([m, Icon]) => (
            <li key={m}>
              <button
                type="button"
                onClick={() => (setOpen(false), onPick(m))}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors hover:bg-fg/[0.045] focus-visible:bg-fg/[0.045] focus-visible:outline-none"
              >
                <Icon className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="flex-1 font-medium">
                  {m < 60
                    ? t("dash.stopFor.min", { n: m })
                    : m === 60
                      ? t("dash.stopFor.hour")
                      : t("dash.stopFor.hours", { n: m / 60 })}
                </span>
                <span className="num text-xs text-faint">{back(m)}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Start/stop as a power key: a round button with a power glyph and the action beside it.
 * Idle: still, a quiet ring that turns green on hover. Mining: a slow arc turns around it
 * (motion-safe) and the line under the action shows the live speed; hovering turns it red.
 */
function PowerDial({
  state,
  busy,
  disabled,
  hashrate: h,
  secs,
  onClick,
}: {
  state: string;
  busy: boolean;
  disabled: boolean;
  hashrate: number | null;
  /** How long this run has been going. */
  secs: number;
  onClick: () => void;
}) {
  const t = useT();
  const running = state === "running";
  // On but waiting (PC in use, or not paying now): looks paused, the action is stop.
  const held = state === "held";
  const paused = state === "paused" || held;
  const action =
    running || held ? t("dash.stop.long") : paused ? t("dash.resume") : t("dash.start.long");
  const sub = running
    ? [t("dash.running"), secs > 0 && duration(secs), h && hashrate(h)].filter(Boolean).join(" · ")
    : held
      ? t("dash.waiting")
      : paused
        ? t("dash.paused")
        : t("dash.idle");
  return (
    <button
      type="button"
      aria-label={action}
      onClick={onClick}
      disabled={busy || disabled}
      className="group flex items-center gap-5 rounded-full pr-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
    >
      <PowerKnob running={running} paused={paused} busy={busy} />
      <span className="min-w-0">
        <span className="block text-lg font-semibold tracking-tight">{action}</span>
        <span className="num mt-1 block text-sm text-faint">{sub}</span>
      </span>
    </button>
  );
}

export default function Dashboard() {
  const t = useT();
  const row = useShown();
  const shownName = row?.name;
  const hostname = useApp((s) => s.info?.hostname);
  const device = shownName ?? hostname;
  const specs =
    row &&
    [row.os, row.version && `Erebor ${row.version}`, row.id !== "local" && row.address]
      .filter(Boolean)
      .join(" · ");
  const { status, config, toast, refreshStatus, saveConfig, setPage } = useAppPick(
    "status",
    "config",
    "toast",
    "refreshStatus",
    "saveConfig",
    "setPage",
  );
  const [busy, setBusy] = useState(false);
  const setPreset = usePresetChange();
  const lang = config?.language ?? "en";
  const locale = LOCALES[lang];
  const currency = config?.energy.currency ?? "EUR";
  const state = status?.state ?? "stopped";
  const held = status?.held ?? null;
  const active = state === "running" || state === "paused" || !!held;
  const coin = status?.coin;
  const p = status?.projection;
  const payout = payoutMode(config?.wallet ?? "");

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toastError(e);
    } finally {
      await refreshStatus();
      setBusy(false);
    }
  };

  // Kryptex and unMineable pay out in Bitcoin: show the balance in BTC, plainly.
  const paysBtc = !!config?.wallet && (payout === "kryptex" || payout === "bitcoin");
  const btcPrice = status?.market.btc?.[currency === "USD" ? "usd" : "eur"] ?? null;
  const preset = config?.performance.preset ?? "balanced";
  const mined = status?.mined ?? [];

  // A mode change restarts a running miner: asked first while it mines. Cancelling resets
  // the selector (a moved slider goes back).
  const [ask, setAsk] = useState<{ mode: string; apply: () => unknown } | null>(null);
  const [modeKey, setModeKey] = useState(0);
  // Asked only when the share moves: Custom picked from a preset starts at that preset's
  // share and launches the miner the same way (no restart), so it applies at once.
  const confirmed = (mode: string, changes: boolean, apply: () => unknown) =>
    active && changes ? setAsk({ mode, apply }) : apply();
  const cpuShare = shareOf(preset, config?.performance.customThreadsPercent ?? 50);
  const custom = (v: number) => `${t("hw.mode.custom")} · ${v}%`;
  const setCustom = (v: number) => setPerformance({ preset: "custom", customThreadsPercent: v });
  // The graphics card has its own mode: lowering it keeps the PC smooth while you work.
  const gpuPreset = config?.performance.gpuPreset ?? "performance";
  const gpuShare = shareOf(gpuPreset, config?.performance.customGpuPercent ?? 100);
  const setPerformance = (p: Partial<NonNullable<typeof config>["performance"]>) =>
    config &&
    saveConfig({
      ...config,
      performance: { ...config.performance, ...p },
    }).catch((e) => toast("error", translateError(lang, String(e))));

  // Money: net of the electricity when its cost is known; otherwise the revenue, said so.
  const revenue = p?.valuePerDay ?? null;
  const cost = p?.energyCostPerDay ?? null;
  const day = cost != null && revenue != null ? (p?.netPerDay ?? revenue - cost) : revenue;
  const priced =
    config?.energy.pricePerKwh != null ||
    !!config?.energy.bands.length ||
    !!config?.energy.dynamic?.enabled;
  const loss = day != null && day < 0;
  // The heating credit this month (Energy settings): why the electricity may cost little or 0.
  const heat = config?.energy.heatingMonths[new Date().getMonth()]
    ? (config?.energy.heatingCreditPercent ?? 0)
    : 0;
  const eur = (v: number) => money(v, currency, locale);
  const sub = held
    ? t(`home.sub.held.${held}`)
    : state === "error" && status?.error
      ? status.error
      : state === "paused"
        ? t("home.sub.paused")
        : null;

  return (
    <div className="space-y-8">
      {/* What runs where (the coin is a menu), then the power key: nothing to read first. */}
      <section>
        <h1 className="font-display flex flex-wrap items-center gap-x-2.5 text-2xl leading-tight">
          {held ? (
            t("home.title.held")
          ) : state === "running" || state === "stopped" ? (
            <>
              <span aria-live="polite">{t(`home.title.${state}.pre`)}</span>
              <CoinPicker />
              {/* Which computer: with several, Home is one of them. */}
              {device && <span>{t("home.title.on", { d: device })}</span>}
            </>
          ) : (
            t(`home.title.${state}`, { c: coin?.name ?? "" })
          )}
        </h1>
        {sub && <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-muted">{sub}</p>}
        {feeLeft(status) && (
          <p
            role="status"
            className="mt-2.5 flex max-w-lg items-start gap-2 text-sm leading-relaxed text-muted"
          >
            <HeartHandshake className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            <span>
              <span className="num font-medium text-fg">
                {t("devfee.session", { t: feeLeft(status)! })}
              </span>{" "}
              {t("devfee.session.hint", { p: status!.devfee.percent })}
            </span>
          </p>
        )}

        {/* One control: the power key. No pause: stopping is just as quick (a run
            paused from the terminal shows "Resume", with stop beside it). */}
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
          <PowerDial
            state={held ? "held" : state}
            busy={busy}
            disabled={!status || (!active && !!status?.startBlocker)}
            hashrate={status?.stats?.hashrate10s ?? null}
            secs={status?.sessionSecs ?? 0}
            onClick={() =>
              act(state === "paused" ? api.resumeMining : active ? api.stopMining : api.startMining)
            }
          />
          {state === "paused" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => act(api.stopMining)}
              className="text-sm font-medium text-stop hover:underline disabled:opacity-50"
            >
              {t("dash.stop")}
            </button>
          )}
          {/* A break, then mining comes back by itself: how long is picked here. */}
          {state === "running" && <StopFor onPick={(m) => !busy && act(() => api.stopFor(m))} />}
          {status?.resumeInSecs != null && (
            <p className="text-xs text-faint" role="status">
              {t("dash.resumeIn", {
                m: Math.max(1, Math.ceil(status.resumeInSecs / 60)),
              })}
            </p>
          )}
          {!active && status?.startBlocker && (
            <p className="max-w-xs text-xs text-warn" role="status">
              {translateError(lang, status.startBlocker)}
            </p>
          )}
        </div>
      </section>

      {/* The mode on one row: rarely changed, so it takes little room. Its description is
          each mode's tooltip; Custom shows its meter (the slider). */}
      <section aria-labelledby="q-mode" className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <h2 id="q-mode" className="flex h-[46px] items-center gap-1.5 text-sm font-semibold">
          {t("home.mode")}
          <Explain term="mode" align="left" />
        </h2>
        {coin?.device === "gpu" ? (
          // GPU miners run with the CPU disabled: the share here is the graphics card's.
          <div className="max-w-full min-w-0">
            <ModeSelector
              key={modeKey}
              compact
              labelledBy="q-mode"
              withCustom
              unit="GPU"
              value={gpuPreset}
              customPercent={config?.performance.customGpuPercent ?? 100}
              onChange={(p) =>
                p === "custom"
                  ? setPerformance({ gpuPreset: "custom", customGpuPercent: gpuShare })
                  : confirmed(t(`hw.mode.${p}`), shareOf(p, 0) !== gpuShare, () =>
                      setPerformance({ gpuPreset: p }),
                    )
              }
              onCustom={(v) =>
                confirmed(custom(v), v !== gpuShare, () =>
                  setPerformance({ gpuPreset: "custom", customGpuPercent: v }),
                )
              }
            />
            {/* What the mode takes and what it is for. */}
            <p className="mt-2 max-w-xl px-1 text-xs leading-relaxed text-faint">
              {t(`home.mode.gpu.${gpuPreset}.desc`)}
            </p>
          </div>
        ) : (
          <div className="max-w-full min-w-0">
            <ModeSelector
              key={modeKey}
              compact
              labelledBy="q-mode"
              withCustom
              value={preset}
              customPercent={config?.performance.customThreadsPercent ?? 50}
              onChange={(p) =>
                p === "custom"
                  ? setCustom(cpuShare)
                  : confirmed(t(`hw.mode.${p}`), shareOf(p, 0) !== cpuShare, () => setPreset(p))
              }
              onCustom={(v) => confirmed(custom(v), v !== cpuShare, () => setCustom(v))}
            />
            <p className="mt-2 max-w-xl px-1 text-xs leading-relaxed text-faint">
              {t(`home.mode.${preset}.desc`)}
            </p>
          </div>
        )}
        <ConfirmDialog
          open={ask != null}
          title={t("confirm.mode.title", { m: ask?.mode ?? "" })}
          text={t("confirm.mode.body")}
          confirmLabel={t("confirm.mode.ok")}
          cancelLabel={t("confirm.cancel")}
          onConfirm={() => {
            ask?.apply();
            setAsk(null);
          }}
          onCancel={() => {
            setAsk(null);
            setModeKey((k) => k + 1);
          }}
        />
      </section>

      {/* The money: what a day leaves (the month under it), and what has piled up. Net of
          the electricity when its cost is known; when it is not, it says so and where to fix it. */}
      <section>
        <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="panel flex min-w-0 flex-col p-5">
            {/* Room under the split, so the month's rule reads as a divider, not an underline. */}
            <dl className="grid pb-5">
              <Figure
                label={t(cost != null ? "home.day.net" : "home.day.revenue")}
                help="estimate"
                tone={loss ? "text-danger" : undefined}
                sub={
                  day == null ? (
                    t(active ? "home.noEstimate.running.short" : "home.noEstimate.short")
                  ) : cost != null && revenue != null ? (
                    <>
                      {t("home.split", { r: eur(revenue), c: eur(cost) })}
                      {heat > 0 && (
                        <Tip content={t("energy.heating.credit.hint")}>
                          <button
                            type="button"
                            onClick={() => setPage("computerSettings")}
                            className="ml-1 text-accent hover:underline"
                          >
                            {t("home.heatCredit", { p: heat })}
                          </button>
                        </Tip>
                      )}
                    </>
                  ) : (
                    <span className="text-warn">{t(priced ? "home.noPower" : "home.noPrice")}</span>
                  )
                }
                extra={
                  day != null &&
                  cost == null &&
                  !priced && (
                    <button
                      type="button"
                      onClick={() => setPage("computerSettings")}
                      className="inline-flex items-center gap-0.5 text-xs text-accent hover:underline"
                    >
                      {t("home.setPrice")}
                      <ChevronRight className="size-3.5" aria-hidden />
                    </button>
                  )
                }
              >
                {day != null ? <Ticker value={day} locale={locale} currency={currency} /> : "—"}
              </Figure>
            </dl>
            {/* The month under the day: the same estimate, a longer look. */}
            {day != null && (
              <p
                className={cx(
                  "num mt-auto border-t border-line pt-4 text-lg font-semibold",
                  loss && "text-danger",
                )}
              >
                <span className="sr-only">{t("home.month.short")}: </span>≈{" "}
                <Ticker value={day * MONTH_DAYS} locale={locale} currency={currency} />{" "}
                <span className="text-sm font-normal text-muted">{t("home.perMonth")}</span>
              </p>
            )}
            {loss && <p className="mt-1.5 text-sm text-danger">{t("home.loss")}</p>}
          </div>
          <dl className="panel grid content-start p-5">
            {paysBtc ? (
              <Figure
                label={t(
                  payout === "kryptex" ? "home.btc.kryptex.short" : "home.btc.unmineable.short",
                )}
                help="btc"
                sub={
                  status?.minedBtc != null && btcPrice != null ? (
                    <>
                      ≈{" "}
                      <Ticker
                        value={status.minedBtc * btcPrice}
                        locale={locale}
                        currency={currency}
                      />
                    </>
                  ) : undefined
                }
                extra={payout === "kryptex" && <RealBalanceLink />}
              >
                <Ticker value={status?.minedBtc ?? 0} locale={locale} decimals={8} suffix=" BTC" />
              </Figure>
            ) : (
              <Figure label={t("home.mined")} help="mined">
                {mined.length ? mined.map((m) => coinAmount(m.amount, m.coin)).join(" · ") : "—"}
              </Figure>
            )}
          </dl>
        </div>
        {/* Only when there is something to say: how the card performs, a manual coin,
            a better payout, a cheaper power limit. */}
        <div className="mt-4 max-w-xl space-y-4 empty:hidden">
          <Outside />
          <GpuHealth />
          <CoinAdvice card={false} warnOnly />
          <TuneOffer />
        </div>
      </section>

      {/* The machine: its speed (stored readings, so full from the start) and the live
          figures under it; the full charts are on Computer. */}
      <section aria-labelledby="q-pc">
        <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
          <h2 id="q-pc" className="min-w-0 truncate text-sm font-semibold">
            {device ?? t("home.computer")}
            {/* What it is and where: only on its old device page before. */}
            {specs && <span className="ml-2 font-normal text-faint">{specs}</span>}
          </h2>
          <button
            type="button"
            onClick={() => setPage("computer")}
            className="inline-flex items-center gap-0.5 text-xs text-accent hover:underline"
          >
            {t("nav.computer")}
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        </div>
        <HashCard />
      </section>
    </div>
  );
}

/**
 * Keeps a figure on one line and whole: if it is wider than its column, its size steps
 * down just enough to fit (to 16 px at the least, then it may wrap). Measured on resize
 * and whenever the figure changes.
 */
function Fit({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fit = () => {
      el.style.fontSize = "";
      el.style.whiteSpace = "nowrap";
      const room = box.clientWidth;
      const need = el.scrollWidth;
      if (need <= room || room === 0) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      const size = Math.floor((base * room) / need);
      el.style.fontSize = `${Math.max(16, size)}px`;
      if (size < 16) el.style.whiteSpace = "normal";
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  });
  return (
    <span ref={ref} className="inline-block max-w-full whitespace-nowrap">
      {children}
    </span>
  );
}

function Figure({
  label,
  help,
  sub,
  extra,
  className,
  tone,
  children,
}: {
  label: string;
  help: HelpTerm;
  sub?: ReactNode;
  extra?: ReactNode;
  className?: string;
  /** Colour of the figure, when it says something (a loss). */
  tone?: string;
  children: ReactNode;
}) {
  return (
    // Rows shared with the figure beside it: a label on two lines doesn't push its
    // number below the other one.
    // (The size query lives on the number's row: containment there, not here, where it
    // would switch the shared rows off.)
    <div
      className={cx("row-span-4 grid min-w-0 gap-y-0", className)}
      style={{ gridTemplateRows: "subgrid" }}
    >
      <dt className="flex items-end gap-1.5 text-sm text-muted">
        {label}
        <Explain term={help} align="left" />
      </dt>
      {/* One line, whole: smaller digits in a narrow column, never cut. */}
      <dd className="@container mt-1.5">
        <div
          className={cx(
            "num text-xl leading-none font-bold tracking-tight @[13rem]:text-2xl @[16rem]:text-3xl",
            tone,
          )}
        >
          <Fit>{children}</Fit>
        </div>
      </dd>
      {sub && <dd className="num mt-2.5 text-sm text-faint">{sub}</dd>}
      {extra && <dd className="mt-1.5">{extra}</dd>}
    </div>
  );
}

/**
 * What outside Erebor slows this computer's mining down (another miner, a card held
 * below its stock power), said in place while it lasts, with what to do about it.
 */
function Outside() {
  const t = useT();
  const o = useApp((s) => s.status?.outside);
  const remote = useRemote();
  const device = useShown()?.name;
  const lang = useLang();
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  if (!o || (!o.otherMiners.length && !o.gpuPowerCapped && !o.gpuLimitIgnored)) return null;
  const [l, st] = o.gpuPowerCapped ?? [0, 0];
  const [w, en] = o.gpuLimitIgnored ?? [0, 0];
  const cmd = (n: number) => (
    <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">
      nvidia-smi -pl {Math.round(n)}
    </code>
  );
  return (
    <Notice tone="warn" icon={<CircleAlert />}>
      <div className="space-y-2">
        {o.otherMiners.length > 0 && (
          <p>{t("home.outside.miners", { d: o.otherMiners.join(", ") })}</p>
        )}
        {o.gpuPowerCapped && (
          <p>
            {t("home.outside.capped", { l: Math.round(l), s: Math.round(st) })} {cmd(st)}
          </p>
        )}
        {o.gpuLimitIgnored && (
          <div className="space-y-2">
            <p>
              {t("home.outside.ignored", { w: Math.round(w), l: Math.round(en) })} {cmd(w)}
            </p>
            {/* Better than typing it after every restart: Erebor sets it itself. */}
            {o.gpuLimitFix && remote && o.gpuLimitFix === "allow" && (
              <p>
                {t("home.outside.allowRemote", { d: device ?? "" })}{" "}
                <code className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs">
                  erebor gpu allow
                </code>
              </p>
            )}
            {o.gpuLimitFix && !remote && (
              <Button
                variant="default"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await own.allowGpuPower();
                    toast("info", t("home.outside.allowed"));
                  } catch (e) {
                    const code = errorText(e);
                    if (code !== "cancelled") toast("error", translateError(lang, code));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t(o.gpuLimitFix === "allow" ? "home.outside.allow" : "home.outside.admin")}
              </Button>
            )}
          </div>
        )}
      </div>
    </Notice>
  );
}

/** Spans the speed card shows: the last hour by default, or the day. */
const SPANS = { "1h": 3600, "24h": 86_400 } as const;

/**
 * The speed from the stored readings, so it is full as soon as Home opens, for whichever
 * computer is shown (reloaded every minute), then the live figures of the machine.
 */
function HashCard() {
  const t = useT();
  const target = useApp((s) => s.target);
  const now = useApp((s) => s.status?.stats?.hashrate10s ?? s.status?.stats?.hashrate60s ?? null);
  const [span, setSpan] = useState<keyof typeof SPANS>("1h");
  const [pts, setPts] = useState<SeriesPoint[] | null>(null);
  useEffect(() => {
    let alive = true;
    setPts(null);
    const load = () =>
      api
        .getStats(SPANS[span])
        .then((r) => alive && setPts(r.series))
        .catch(() => {});
    void load();
    const stop = everyVisible(load, 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, [target, span]);
  const values = (pts ?? []).map((p) => p.hashrate);
  const enough = values.filter((v) => v != null).length >= 2;
  return (
    <Card className="min-w-0 p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm text-muted">{t("home.hash")}</h3>
          <div className="num mt-1.5 text-3xl leading-none font-bold tracking-tight">
            {now ? hashrate(now) : "—"}
          </div>
        </div>
        <Segmented
          size="sm"
          label={t("home.hash")}
          value={span}
          onChange={setSpan}
          options={[
            { value: "1h", label: t("home.span.1h") },
            { value: "24h", label: t("home.span.24h") },
          ]}
        />
      </div>
      {enough ? (
        <TrendChart
          ts={(pts ?? []).map((p) => p.ts)}
          values={values}
          fmt={hashrate}
          label={t("home.hash")}
          long={false}
          tone="text-go"
          height={150}
        />
      ) : (
        <p className="flex h-[150px] items-center justify-center text-center text-sm text-faint">
          {pts == null ? "" : t("home.hash.empty")}
        </p>
      )}
      <MachineRow />
    </Card>
  );
}

/**
 * The live figures under the speed: load and temperature of the part that mines (the
 * busy cards for a GPU coin, like the engine's samples), the draw, the shares.
 */
function MachineRow() {
  const t = useT();
  const { status, config } = useAppPick("status", "config");
  const hw = status?.hardware;
  const maxT = config?.safety.maxTempC ?? 85;
  const gpu = status?.coin.device === "gpu";
  // An idle card (the processor's graphics, a display card) is not the one mining.
  const cards = (hw?.gpus ?? []).filter((g) => (g.utilPercent ?? 0) >= 50);
  const mining = cards.length ? cards : (hw?.gpus ?? []);
  const top = (v: (number | null | undefined)[]) => {
    const n = v.filter((x): x is number => x != null);
    return n.length ? Math.max(...n) : null;
  };
  const load = gpu ? top(mining.map((g) => g.utilPercent)) : (hw?.cpuUsage ?? null);
  const temp = gpu ? top(mining.map((g) => g.tempC)) : (hw?.cpuTempC ?? null);
  const watts = status?.powerW ?? hw?.powerW ?? null;
  const tone =
    temp == null || temp < maxT - 10 ? undefined : temp >= maxT ? "text-stop" : "text-hold";
  const st = status?.stats;
  const cells: [ReactNode, string, ReactNode, string?][] = [
    [
      <Activity />,
      t(gpu ? "home.kpi.loadGpu" : "home.kpi.load"),
      load != null ? `${load.toFixed(0)} %` : "—",
    ],
    [<Thermometer />, t("home.kpi.temp"), temp != null ? `${temp.toFixed(0)} °C` : "—", tone],
    [<Zap />, t("home.kpi.power"), watts != null ? `${watts.toFixed(0)} W` : "—"],
    [
      <Layers />,
      t("home.shares"),
      st
        ? t("home.shares.value", {
            a: st.accepted.toLocaleString(),
            r: st.rejected.toLocaleString(),
          })
        : "—",
      st && st.rejected > 0 ? "text-warn" : undefined,
    ],
  ];
  return (
    <dl className="mt-5 grid grid-cols-2 gap-y-5 border-t border-line pt-5 md:grid-cols-4">
      {cells.map(([icon, label, value, valueTone], i) => (
        <div
          key={i}
          className={cx("min-w-0 px-4 first:pl-0", i > 0 && "md:border-l md:border-line")}
        >
          <dt className="flex items-center gap-1.5 text-sm text-muted [&>svg]:size-4 [&>svg]:shrink-0">
            {icon}
            <span className="truncate">{label}</span>
          </dt>
          <dd className={cx("num mt-1.5 truncate text-xl font-semibold tracking-tight", valueTone)}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
