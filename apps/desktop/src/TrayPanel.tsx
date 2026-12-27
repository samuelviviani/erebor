import { ChevronDown, ChevronRight, PcCase, Pause, Plus, Settings2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CoinIcon } from "./components/CoinIcon";
import { KIND_ICON, tempTone, useIssue, watts } from "./components/fleet";
import { Logo } from "./components/Logo";
import { feeLeft } from "./components/MinerStatus";
import { LevelPicker, RunButton, RunIcon } from "./components/MiningControls";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./components/shadcn/collapsible";
import { Switch } from "./components/shadcn/switch";
import { cx, Tip } from "./components/ui";
import {
  api,
  errorText,
  fleet,
  trayPanel,
  type AppConfig,
  type DeviceRow,
  type FleetList,
  type Status,
} from "./lib/api";
import { useMoney } from "./lib/currency";
import { COIN_NAME } from "./lib/day";
import { hashrate, about } from "./lib/format";
import { translateError, useT } from "./lib/i18n";
import { minesHere, noteMarket, readCurrency, useApp, useResolvedTheme } from "./lib/store";

/** Other computers listed; the rest are in the app. */
const MAX_DEVICES = 4;
/** The breaks one click away, in minutes. */
const BREAKS = [30, 60, 240];

/**
 * The macOS menu bar panel (src-tauri/src/panel.rs): what is needed without opening Erebor.
 * On a computer that mines: what it makes, start or stop, a break, how hard, the two rules,
 * then the others. On one that only manages: how they are doing together, then each.
 * Another computer is stopped only from beside its own figures. Solid, in the
 * app's own theme. Read only while the panel is open.
 */
export default function TrayPanel() {
  const t = useT();
  const { signed } = useMoney();
  const config = useApp((s) => s.config);
  const [status, setStatus] = useState<Status | null>(null);
  const [list, setList] = useState<FleetList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pausing, setPausing] = useState(false);
  // The computer unfolded under its line; undefined: none picked yet.
  const [unfolded, setUnfolded] = useState<string | null>();
  const body = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const [c, s, f] = await Promise.allSettled([api.getConfig(), api.getStatus(), fleet.list()]);
    if (c.status === "fulfilled") useApp.getState().setConfig(c.value);
    if (s.status === "fulfilled") (setStatus(s.value), noteMarket(s.value));
    // Picked in the main window, a page of its own.
    useApp.setState({ currency: readCurrency() });
    if (f.status === "fulfilled") setList(f.value);
  }, []);

  // Fresh on every opening, then every 2 s while it is open (it hides on losing focus).
  useEffect(() => {
    refresh();
    const id = setInterval(() => document.hasFocus() && refresh(), 2000);
    const onFocus = () => {
      setPausing(false);
      refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const theme = useResolvedTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // The window takes the height of the content.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const fit = () =>
      trayPanel("fit", {
        height: Math.ceil(el.getBoundingClientRect().height),
      });
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const open = (page?: string, id?: string) => trayPanel("open", { page, id });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") trayPanel("hide");
      else if (e.metaKey && e.key === "o") (e.preventDefault(), open());
      else if (e.metaKey && e.key === ",") (e.preventDefault(), open("settings"));
      else if (e.metaKey && e.key === "q") (e.preventDefault(), trayPanel("quit"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      await refresh();
    } catch (e) {
      setError(translateError(errorText(e)));
    } finally {
      setBusy(false);
    }
  };
  const save = (next: AppConfig) => act(() => api.updateConfig(next));

  // Mining here is set up and not turned off (a laptop that only manages the others).
  const local = !!config?.onboardingCompleted && minesHere(config);
  const setup = !!config && !config.onboardingCompleted && minesHere(config);
  const devices = list?.devices ?? [];
  const here = local ? devices.find((d) => d.kind === "local_pc") : undefined;
  const others = devices.filter((d) => d.kind !== "local_pc");
  const o = list?.overview;
  const m = o?.money.find((x) => x.currency === config?.energy.currency) ?? o?.money[0];
  const day = m?.netDay ?? m?.revenueDay ?? null;
  const mining = status?.state === "running";
  const on = mining || status?.state === "paused" || status?.held != null;
  // Something is making money: here, or on another computer.
  const earning = (local && mining) || (o?.mining ?? 0) > 0;
  const gpu = status?.coin.device === "gpu";
  const h = status?.stats?.hashrate10s ?? status?.stats?.hashrate60s ?? here?.hashrate;
  const figures =
    local && mining
      ? [
          h ? hashrate(h) : null,
          here?.tempC != null ? `${Math.round(here.tempC)}°` : null,
          here?.powerW != null ? watts(here.powerW) : null,
        ].filter(Boolean)
      : [];

  const state = stateOf(t, {
    status: local ? status : null,
    setup,
    mining: o?.mining ?? 0,
    total: others.length + (local ? 1 : 0),
  });
  // How the ones at work are doing, on a computer that only manages: the hottest, and the draw.
  const working = others.filter((d) => d.conn === "online" && isOn(d));
  const hottest = working
    .filter((d) => d.tempC != null)
    .sort((a, b) => b.tempC! - a.tempC!)
    .at(0);
  const draw = working.reduce((a, d) => a + (d.powerW ?? 0), 0);
  // With a single computer there is nothing to pick.
  const shown = unfolded === undefined && !local && others.length === 1 ? others[0].id : unfolded;
  const power = (ids: string[], start: boolean) =>
    act(async () => {
      const failed = (await fleet.mining(ids, start ? "start" : "stop")).find(
        (r) => r.state === "failed",
      );
      if (failed) throw failed.error ?? "failed";
    });
  return (
    <div
      ref={body}
      className="w-[360px] overflow-hidden rounded-[14px] border border-line-strong bg-bg p-3.5 text-fg select-none"
    >
      {config && status && list && (
        <div className="flex flex-col gap-3.5">
          <header className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => open()}
              className="press mr-auto flex h-10 items-center gap-2 rounded-full border border-line-strong pr-4 pl-3 text-sm font-semibold transition-colors hover:bg-fill"
            >
              <Logo className="h-[18px] w-auto" />
              {t("tray.open")}
            </button>
            {status.demo && <span className="pr-1 text-xs text-muted">Demo</span>}
            <IconButton label={t("nav.settings")} keys="⌘," onClick={() => open("settings")}>
              <Settings2 />
            </IconButton>
          </header>

          <section className="rounded-2xl bg-surface p-4">
            <div className="flex items-center gap-3">
              {local && on ? (
                <CoinIcon id={status.coin.id} size={44} />
              ) : (
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-fill text-muted">
                  <PcCase className="size-[22px]" strokeWidth={1.7} aria-hidden />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate font-display text-xl leading-tight">
                  {local || setup ? (here?.name ?? t("switcher.thisComputer")) : t("tray.yours")}
                </h1>
                <p
                  role="status"
                  className={cx("mt-0.5 text-sm leading-snug font-medium", state.tone)}
                >
                  {state.text}
                </p>
              </div>
            </div>

            {earning && day != null && (
              <button
                type="button"
                onClick={() => open("stats")}
                title={t("nav.stats")}
                className="mt-4 flex w-full items-baseline gap-2 text-left"
              >
                <span
                  className={cx(
                    "num font-display text-[32px] leading-none tracking-tight",
                    day < 0 && "text-danger",
                  )}
                >
                  {about(signed(day, m!.currency))}
                </span>
                <span className="text-sm text-muted">
                  {/* More than this computer in it: said, or it reads as this one's. */}
                  {t(
                    m!.netDay == null
                      ? "tray.revenue"
                      : local && (o?.mining ?? 0) > (mining ? 1 : 0)
                        ? "tray.net.all"
                        : "tray.net",
                  )}
                </span>
              </button>
            )}
            {figures.length > 0 && (
              <p className="num mt-2.5 flex gap-4 text-sm text-muted">
                {figures.map((f) => (
                  <span key={f}>{f}</span>
                ))}
              </p>
            )}
            {local && !on && status.startBlocker && (
              <p className="mt-3 text-sm leading-snug text-muted">
                {translateError(status.startBlocker)}
              </p>
            )}

            {!local && working.length > 0 && (
              <p className="num mt-2.5 flex gap-4 text-sm text-muted">
                {hottest && (
                  <span className={tempTone(hottest)}>
                    {t("tray.hottest", { t: Math.round(hottest.tempC!), d: hottest.name })}
                  </span>
                )}
                {draw > 0 && <span>{watts(draw)}</span>}
              </p>
            )}

            <div className="mt-4 flex gap-2 empty:hidden">
              {local ? (
                <>
                  <RunButton
                    active={on}
                    busy={busy}
                    disabled={busy || (!on && !!status.startBlocker)}
                    label={t(
                      on
                        ? "dash.stop.long"
                        : status.resumeInSecs != null
                          ? "day.resume"
                          : "dash.start.long",
                    )}
                    onClick={() => act(on ? api.stopMining : api.startMining)}
                  />
                  {mining && (
                    <Tip content={t("dash.stopFor")}>
                      <button
                        type="button"
                        aria-label={t("dash.stopFor")}
                        aria-expanded={pausing}
                        disabled={busy}
                        onClick={() => setPausing(!pausing)}
                        className="press grid size-[52px] shrink-0 place-items-center rounded-2xl bg-fill transition-colors hover:bg-surface-3 aria-expanded:bg-surface-3"
                      >
                        <Pause className="size-5" fill="currentColor" strokeWidth={0} aria-hidden />
                      </button>
                    </Tip>
                  )}
                </>
              ) : others.length > 0 ? null : (
                <button
                  type="button"
                  onClick={() => open()}
                  className="press flex h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl bg-accent-solid text-[15px] font-semibold text-accent-fg"
                >
                  {!setup && <Plus className="size-5" aria-hidden />}
                  {t(setup ? "onb.welcome.start" : "day.add")}
                </button>
              )}
            </div>
            {mining && local && pausing && (
              <div
                role="group"
                aria-label={t("dash.stopFor")}
                className="page-in mt-2 grid grid-cols-3 gap-2"
              >
                {BREAKS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={busy}
                    onClick={() => (setPausing(false), act(() => api.stopFor(n)))}
                    className="press h-9 rounded-xl bg-fill text-sm font-medium transition-colors hover:bg-surface-3"
                  >
                    {n < 60 ? `${n} min` : `${n / 60} h`}
                  </button>
                ))}
              </div>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {error}
              </p>
            )}
          </section>

          {local && (
            <>
              <section>
                <h2 id="tray-level" className="mb-2 px-1 text-sm text-muted">
                  {t("day.mode")}
                </h2>
                <LevelPicker
                  value={gpu ? config.performance.gpuPreset : config.performance.preset}
                  labelledBy="tray-level"
                  describe={(l) => t(`day.mode.${l}`)}
                  onPick={(l) =>
                    save({
                      ...config,
                      performance: { ...config.performance, [gpu ? "gpuPreset" : "preset"]: l },
                    })
                  }
                />
              </section>
              <section className="divide-y divide-line rounded-2xl bg-surface px-4">
                <Rule
                  label={t("tray.idle")}
                  on={config.performance.idleMinutes != null}
                  onToggle={(v) =>
                    save({
                      ...config,
                      performance: { ...config.performance, idleMinutes: v ? 5 : null },
                    })
                  }
                />
                <Rule
                  label={t("tray.pays")}
                  on={config.energy.stopIfUnprofitable}
                  onToggle={(stopIfUnprofitable) =>
                    save({ ...config, energy: { ...config.energy, stopIfUnprofitable } })
                  }
                />
              </section>
            </>
          )}

          {others.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between px-1 text-sm">
                <h2 className="text-muted">{t(local ? "tray.others" : "nav.dashboard")}</h2>
                <button
                  type="button"
                  onClick={() => open("dashboard")}
                  className="flex items-center gap-1 font-medium hover:text-accent"
                >
                  {t(others.length > MAX_DEVICES ? "tray.more" : "tray.all", {
                    n: others.length - MAX_DEVICES,
                  })}
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </div>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-surface">
                {sortDevices(others)
                  .slice(0, MAX_DEVICES)
                  .map((d) => (
                    <DeviceLine
                      key={d.id}
                      d={d}
                      busy={busy}
                      unfolded={shown === d.id}
                      onUnfold={(on) => setUnfolded(on ? d.id : null)}
                      onOpen={() => open("dashboard", d.id)}
                      onPower={(start) => power([d.id], start)}
                    />
                  ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** What is going on, in a few words and their colour: here, or on how many of the others. */
function stateOf(
  t: ReturnType<typeof useT>,
  {
    status: s,
    setup,
    mining,
    total,
  }: { status: Status | null; setup: boolean; mining: number; total: number },
): { tone: string; text: string } {
  const go = (text: string) => ({ tone: "text-go", text });
  const hold = (text: string) => ({ tone: "text-hold", text });
  const calm = (text: string) => ({ tone: "text-muted", text });
  const others = () => go(t("day.working", { n: mining, of: total }));
  if (!s) {
    if (mining) return others();
    return calm(t(total ? "day.noneWorking" : setup ? "tray.setup" : "tray.nobody"));
  }
  const fee = feeLeft(s);
  if (s.held) return hold(t(`held.${s.held}`));
  if (s.resumeInSecs != null)
    return hold(t("dash.resumeIn", { m: Math.max(1, Math.ceil(s.resumeInSecs / 60)) }));
  if (fee) return go(t("devfee.short", { t: fee }));
  if (s.state === "running")
    return go(t("tray.mining", { c: COIN_NAME[s.coin.id] ?? s.coin.name }));
  if (s.state === "paused") return hold(t("state.paused"));
  if (s.state === "error")
    return { tone: "text-stop", text: s.error ? translateError(s.error) : t("state.error") };
  return mining ? others() : calm(t("tray.stopped"));
}

const isOn = (d: DeviceRow) => d.mining === "mining" || d.mining === "starting";

function Rule({
  label,
  on,
  onToggle,
}: {
  label: string;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  return (
    <label className="flex h-12 items-center justify-between gap-3 text-sm">
      {label}
      <Switch aria-label={label} checked={on} onCheckedChange={onToggle} />
    </label>
  );
}

/** Mining first, then online, then the rest. */
function sortDevices(list: DeviceRow[]) {
  const rank = (d: DeviceRow) => (d.mining === "mining" ? 0 : d.conn === "online" ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * Another computer. A click unfolds how it is doing (temperature against its limit, speed,
 * draw), and only there, beside those figures, is what stops or starts it.
 */
function DeviceLine({
  d,
  busy,
  unfolded,
  onUnfold,
  onOpen,
  onPower,
}: {
  d: DeviceRow;
  busy: boolean;
  unfolded: boolean;
  onUnfold: (on: boolean) => void;
  onOpen: () => void;
  onPower: (start: boolean) => void;
}) {
  const t = useT();
  const { signed } = useMoney();
  const Icon = KIND_ICON[d.kind];
  const online = d.conn === "online";
  const on = online && isOn(d);
  const issue = useIssue()(d);
  const net = d.netDay ?? d.revenueDay;
  const max = d.maxTempC ?? 85;
  const tone = tempTone(d);
  const figures = [
    [
      t("gpu.temp"),
      d.tempC != null ? `${Math.round(d.tempC)}°` : "—",
      t("tray.max", { t: Math.round(max) }),
      tone,
    ],
    [t("fleet.hashrate"), on && d.hashrate ? hashrate(d.hashrate) : "—"],
    [t("gpu.power"), d.powerW != null ? watts(d.powerW) : "—"],
  ];
  return (
    <Collapsible asChild open={unfolded} onOpenChange={onUnfold}>
      <li>
        <CollapsibleTrigger
          className={cx(
            "flex h-14 w-full items-center gap-3 pr-3 pl-4 text-left transition-colors hover:bg-fill",
            !online && "text-muted",
          )}
        >
          {on && d.coin ? (
            <CoinIcon id={d.coin} size={26} />
          ) : (
            <span className="grid size-[26px] shrink-0 place-items-center">
              <Icon className="size-[18px] text-muted" strokeWidth={1.7} aria-hidden />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-tight font-semibold">{d.name}</span>
            <span
              className={cx("block truncate text-xs", online && issue ? "text-hold" : "text-muted")}
            >
              {!online
                ? t(`fleet.conn.${d.conn}`)
                : issue
                  ? issue.text
                  : d.mining === "mining" && d.coin
                    ? t("day.mines", { c: COIN_NAME[d.coin] ?? d.coin })
                    : t(`fleet.mining.${d.mining}`)}
            </span>
          </span>
          {on && d.tempC != null && (
            <span className={cx("num text-sm", tone ?? "text-muted")}>{Math.round(d.tempC)}°</span>
          )}
          {on && net != null && (
            <span className={cx("num min-w-14 text-right text-sm", net < 0 && "text-danger")}>
              {about(signed(net, d.currency))}
            </span>
          )}
          <ChevronDown
            className={cx(
              "size-4 shrink-0 text-muted transition-transform duration-200",
              unfolded && "rotate-180",
            )}
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="unfold overflow-hidden">
          <div className="px-4 pt-1 pb-4">
            {online ? (
              <>
                <dl className="grid grid-cols-3 gap-3">
                  {figures.map(([name, value, sub, tone]) => (
                    <div key={name}>
                      <dt className="text-xs text-muted">{name}</dt>
                      <dd className={cx("num mt-0.5 text-base font-semibold", tone)}>
                        {value}
                        {sub && value !== "—" && (
                          <span className="ml-1.5 text-xs font-normal text-muted">{sub}</span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                {/* How close it is to its limit. */}
                {d.tempC != null && (
                  <div aria-hidden className="mt-3 h-1 overflow-hidden rounded-full bg-fill">
                    <div
                      className={cx("h-full rounded-full bg-current", tone ?? "text-accent")}
                      style={{ width: `${Math.min(100, (d.tempC / max) * 100)}%` }}
                    />
                  </div>
                )}
              </>
            ) : (
              issue && <p className="text-sm leading-snug text-muted">{issue.text}</p>
            )}
            <div className="mt-3.5 flex gap-2">
              {online && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t(on ? "day.stopOne" : "day.startOne", { d: d.name })}
                  onClick={() => onPower(!on)}
                  className={cx(
                    "press flex h-10 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-40",
                    on
                      ? "bg-fill hover:bg-danger/12 hover:text-danger"
                      : "bg-accent-solid text-accent-fg",
                  )}
                >
                  <RunIcon active={on} busy={busy} className="size-4" />
                  {t(on ? "day.stop" : "day.start")}
                </button>
              )}
              <button
                type="button"
                onClick={onOpen}
                className="press flex h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-fill text-sm font-medium transition-colors hover:bg-surface-3"
              >
                {t("tray.details")}
                <ChevronRight className="size-4 text-muted" aria-hidden />
              </button>
            </div>
          </div>
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

function IconButton({
  label,
  keys,
  onClick,
  children,
}: {
  label: string;
  keys: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label} (${keys})`}
      onClick={onClick}
      className="press grid size-10 place-items-center rounded-full border border-line-strong text-muted transition-colors hover:bg-fill hover:text-fg [&>svg]:size-[18px]"
    >
      {children}
    </button>
  );
}
