import { ChevronDown, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { AddDevice } from "../components/AddDevice";
import { ResultsModal, useFleetPolling, useIssue, watts } from "../components/fleet";
import { CoinIcon } from "../components/CoinIcon";
import { HeroMoney } from "../components/Currency";
import { firstStart } from "../components/FirstStart";
import { Inspector } from "../components/Inspector";
import { NoComputers } from "../components/NoComputers";
import { Split } from "../components/Layout";
import { RunIcon } from "../components/MiningControls";
import { Sensors } from "../components/Sensors";
import { Collapsible, CollapsibleContent } from "../components/shadcn/collapsible";
import { cx } from "../components/ui";
import {
  fleet,
  on,
  openExternal,
  type AppConfig,
  type DeviceRow,
  type FleetHistory,
  type OpResult,
  type StatsReport,
  type Status,
} from "../lib/api";
import {
  COIN_NAME,
  aheadValue,
  DAY,
  isOn,
  midnight,
  minedBlocks,
  minuteOf,
  planned,
  priceAt,
  priceSteps,
  type Block,
} from "../lib/day";
import { symbolOf, useMoney } from "../lib/currency";
import { minutesToTime, about } from "../lib/format";
import { confirmedShare, credited } from "../lib/payouts";
import { toastError, translateError, useLocale, useT } from "../lib/i18n";
import { useApp, useAppPick, useNoComputers, useOwnMines } from "../lib/store";
import { everyVisible } from "../lib/visible";

const LICENCE_URL = "https://github.com/samuelviviani/erebor/blob/main/LICENSE.md";
/** From this many computers on, a field to find one. */
const MANY = 8;

/** One computer's day as read from it; what it can't tell stays null. */
interface Read {
  config: AppConfig | null;
  status: Status | null;
  stats: StatsReport | null;
  history: FleetHistory | null;
  /** The midnight it was read for: yesterday's is dropped when the day turns. */
  from: number;
}

/**
 * Every computer's day: its rules, its state and what it mined since midnight, from its
 * own engine. One that doesn't answer keeps what this app recorded of it.
 * ponytail: four small calls per computer a minute; one "day" command if fleets grow large.
 */
function useReads(rows: DeviceRow[]) {
  const [reads, setReads] = useState<Record<string, Read>>({});
  const key = rows.map((r) => `${r.id}:${r.conn}:${r.mining}:${r.coin}`).join("|");
  useEffect(() => {
    let alive = true;
    const load = () => {
      const now = new Date();
      const from = midnight(now);
      const secs = Math.max(60, Math.ceil(now.getTime() / 1000 - from));
      for (const r of rows) {
        const up = r.id === "local" || r.conn === "online";
        const get = <T,>(p: () => Promise<T>) => (up ? p().catch(() => null) : null);
        void Promise.all([
          get(() => on.config(r.id)),
          get(() => on.status(r.id)),
          get(() => on.stats(r.id, secs, from + secs)),
          fleet.history(r.id, 86_400).catch(() => null),
        ]).then(([config, status, stats, history]) => {
          if (alive)
            setReads((all) => ({ ...all, [r.id]: { config, status, stats, history, from } }));
        });
      }
    };
    load();
    const stop = everyVisible(load, 60_000);
    return () => {
      alive = false;
      stop();
    };
  }, [key]);
  return reads;
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => everyVisible(() => setNow(new Date()), 15_000), []);
  return now;
}

/** What a computer earned until now and will by midnight, with the blocks behind it. */
export interface Day {
  row: DeviceRow;
  config: AppConfig | null;
  status: Status | null;
  stats: StatsReport | null;
  past: Block[];
  plan: Block[];
  soFar: number | null;
  total: number | null;
  on: boolean;
}

/** Nothing left to mine today, and the pool credited the rest. */
const isExact = ({ plan, stats }: Day) =>
  !plan.length && !!stats && credited(stats.earnings.confirmedBtc ?? 0, stats.earnings.netBtc);

const currencyOf = (d: Day) => d.config?.energy.currency ?? d.row.currency;

function dayOf(row: DeviceRow, read: Read | undefined, now: Date): Day {
  const from = midnight(now);
  const r = read?.from === from ? read : undefined;
  const up = row.id === "local" || row.conn === "online";
  const status = up ? (r?.status ?? null) : null;
  const config = r?.config ?? null;
  const stats = r?.stats ?? null;
  const history = r?.history ?? null;
  const nowMin = minuteOf(now);
  const past = minedBlocks(
    stats?.series ?? null,
    stats ? (stats.to - stats.from) / 60 : 0,
    history,
    status?.coin.id ?? row.coin,
    from,
  )
    .map((b) => ({ ...b, end: Math.min(b.end, nowMin) }))
    .filter((b) => b.end > b.start);
  const plan = config && status ? planned(config, status, row, now) : [];
  // Mining now: the last bucket may still be open, so the block reaches the line.
  const last = past[past.length - 1];
  if (last && status?.state === "running" && nowMin - last.end < 20) last.end = nowMin;
  const e = stats?.earnings;
  const recorded = history?.points.filter((p) => p.ts >= from && p.revenueDay != null) ?? [];
  const soFar = e
    ? (e.netProfit ?? e.netValue ?? 0)
    : recorded.length
      ? recorded.reduce(
          (sum, p) =>
            sum + ((p.revenueDay! - (p.costDay ?? 0)) * (history!.bucketSecs ?? 0)) / 86_400,
          0,
        )
      : null;
  const ahead = config && status ? aheadValue(config, status, row, plan, now) : 0;
  return {
    row,
    config,
    status,
    stats,
    past,
    plan,
    soFar,
    total: soFar == null && !plan.length ? null : (soFar ?? 0) + ahead,
    on: status ? isOn(status) : row.mining === "mining" || row.mining === "starting",
  };
}

/**
 * Home: today, on one line per computer. What each has mined, what it will by its own
 * rules, what the day leaves; the picked computer's controls on the right, its live charts
 * under its line with one more click.
 */
export default function Home() {
  const t = useT();
  const { to, signed } = useMoney();
  useFleetPolling();
  const ownMines = useOwnMines();
  const none = useNoComputers();
  const {
    fleet: data,
    target,
    deviceId,
    config: shownConfig,
    status: shownStatus,
    openDevice,
    refreshFleet,
    refreshStatus,
    setPage,
  } = useAppPick(
    "fleet",
    "target",
    "deviceId",
    "config",
    "status",
    "openDevice",
    "refreshFleet",
    "refreshStatus",
    "setPage",
  );
  const now = useNow();
  const sensors = useApp((s) => s.sensors);
  // Its readings are the store's, once they are there.
  const ready = !!shownStatus && !!shownConfig;
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string[]>([]);
  const [results, setResults] = useState<OpResult[] | null>(null);
  // This computer only when it mines: set to manage the others, it has no day of its own.
  const rows = useMemo(
    () => (data?.devices ?? []).filter((d) => d.id !== "local" || ownMines),
    [data, ownMines],
  );
  const reads = useReads(rows);
  const picked = deviceId ?? target ?? "local";
  const days = rows.map((r) => {
    const read = reads[r.id];
    // The picked computer's settings and state are the store's: a change shows at once.
    const live = r.id === (target ?? "local");
    return dayOf(
      r,
      read && live
        ? { ...read, config: shownConfig ?? read.config, status: shownStatus ?? read.status }
        : read,
      now,
    );
  });
  const current = days.find((d) => d.row.id === picked) ?? days[0];

  // Never one total over two currencies: each in the one shown, or left out without a rate.
  const known = days.flatMap((d) => {
    const total = d.total == null ? null : to(d.total, currencyOf(d));
    return total == null ? [] : [{ ...d, total, soFar: to(d.soFar ?? 0, currencyOf(d)) ?? 0 }];
  });
  const total = known.length ? known.reduce((s, d) => s + d.total, 0) : null;
  const soFar = known.reduce((s, d) => s + d.soFar, 0);
  const btc = (of: "netBtc" | "confirmedBtc" | "measuredBtc") =>
    known.reduce((s, d) => s + (d.stats?.earnings[of] ?? 0), 0);
  // Whichever covers more: said together they would only confuse.
  const how = btc("confirmedBtc") >= btc("measuredBtc") ? "confirmed" : "measured";
  const exact = credited(btc("confirmedBtc"), btc("netBtc"));
  const ahead = known.some((d) => d.plan.length > 0);
  const sure = confirmedShare(btc(`${how}Btc`), btc("netBtc"));
  // Net only if every computer knows what its electricity costs.
  const net = known.every(
    (d) => d.row.conn !== "online" || (d.status?.energyPrice ?? d.row.energyPrice) != null,
  );

  const working = rows.filter((r) => r.mining === "mining").length;
  const draw = rows.reduce((s, r) => s + (r.mining === "mining" ? (r.powerW ?? 0) : 0), 0);
  const reachable = days.filter((d) => d.row.id === "local" || d.row.conn === "online");
  const anyOn = reachable.some((d) => d.on);

  const power = async (ids: string[], start: boolean) => {
    // This computer's first Start, from its row too: explained in the panel, then it mines.
    const own = useApp.getState().ownConfig;
    if (start && ids.length === 1 && ids[0] === "local" && firstStart.pending() && !own?.demoMode) {
      openDevice("local");
      useApp.setState({ tourStep: 0 });
      return;
    }
    setBusy(ids);
    try {
      const r = await fleet.mining(ids, start ? "start" : "stop");
      if (r.some((x) => x.state === "failed")) setResults(r);
    } catch (e) {
      toastError(e);
    } finally {
      await Promise.all([refreshFleet(), refreshStatus()]);
      setBusy([]);
    }
  };

  const needle = q.trim().toLowerCase();
  const list = needle
    ? days.filter(({ row: r }) =>
        [r.name, r.hardware, r.coin, r.address].some((s) => s?.toLowerCase().includes(needle)),
      )
    : days;
  const nowMin = minuteOf(now);

  if (none) return <NoComputers />;
  return (
    <Split asideLabel={t("day.picked")} aside={current ? <Inspector day={current} /> : null}>
      <div className="relative flex flex-wrap items-end justify-between gap-4 px-3">
        <div>
          <h1 className="text-[15px] font-medium text-muted">
            {t(net ? "day.net" : "day.revenue")}
          </h1>
          <HeroMoney value={total} exact={exact && !ahead} />
          {total != null && (
            <p className="num mt-1 text-sm text-muted">
              {sure
                ? t(`day.soFar.${how}`, { v: about(signed(soFar), !exact), p: sure })
                : t("day.soFar", { v: about(signed(soFar), !exact) })}
              {!net && (
                <>
                  {" · "}
                  <button
                    type="button"
                    className="font-medium text-accent hover:underline"
                    onClick={() => setPage("energy")}
                  >
                    {t("home.setPrice")}
                  </button>
                </>
              )}
            </p>
          )}
        </div>
        {rows.length > 0 && (
          <div className="flex items-center gap-4 pb-1">
            <p className="num text-muted" role="status">
              {rows.length === 1
                ? draw > 0 && watts(draw)
                : working
                  ? t("day.working", { n: working, of: rows.length }) +
                    (draw ? `, ${watts(draw)}` : "")
                  : t("day.noneWorking")}
            </p>
            {rows.length > 1 && (
              <button
                type="button"
                disabled={!reachable.length || busy.length > 0}
                onClick={() =>
                  power(
                    reachable.filter((d) => d.on === anyOn).map((d) => d.row.id),
                    !anyOn,
                  )
                }
                className="press flex h-11 items-center gap-2 rounded-full border border-line-strong pr-5 pl-4 font-semibold transition-colors hover:bg-fill disabled:opacity-40"
              >
                <RunIcon active={anyOn} busy={busy.length > 0} className="size-[18px]" />
                {t(anyOn ? "day.stopAll" : "day.startAll")}
              </button>
            )}
          </div>
        )}
      </div>

      {rows.length > MANY && (
        <label className="mx-3 flex h-10 items-center gap-2.5 rounded-xl bg-fill px-3.5 text-muted">
          <Search className="size-4 shrink-0" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("fleet.search")}
            aria-label={t("fleet.search")}
            className="w-full bg-transparent text-sm text-fg outline-none placeholder:text-faint"
          />
        </label>
      )}

      {rows.length > 0 && (
        <div
          className="relative [--name:128px] [--net:72px] lg:[--name:190px] lg:[--net:84px]"
          style={{ "--now": `${(nowMin / DAY) * 100}%` } as CSSProperties}
        >
          {/* Now: one line through the price and every computer. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-[calc(var(--net)+4.875rem)] left-[calc(var(--name)+1.625rem)] z-10"
          >
            <span className="num absolute top-0 left-(--now) -translate-x-1/2 rounded-full bg-accent-solid px-2 py-px text-xs font-bold text-accent-fg">
              {minutesToTime(nowMin)}
            </span>
            <span className="absolute top-5 bottom-0 left-(--now) -ml-px w-0.5 rounded-full bg-accent-solid" />
          </div>
          <div
            aria-hidden
            className="num relative mr-[calc(var(--net)+4.875rem)] ml-[calc(var(--name)+1.625rem)] h-6 text-xs text-muted"
          >
            {[0, 6, 12, 18, 24].map((h) => (
              <span
                key={h}
                className={cx(
                  "absolute transition-opacity",
                  h > 0 && h < 24 && "-translate-x-1/2",
                  h === 24 && "-translate-x-full",
                  // Under the pill the hour would show through it.
                  Math.abs(h * 60 - nowMin) < 115 && "opacity-0",
                )}
                style={{ left: `${(h / 24) * 100}%` }}
              >
                {String(h).padStart(2, "0")}
              </span>
            ))}
          </div>
          {current && (
            <PriceRow config={current.config ?? shownConfig} status={current.status} now={now} />
          )}
          {list.map((d) => (
            <DayRow
              key={d.row.id}
              day={d}
              now={nowMin}
              net={d.total == null ? "—" : about(signed(d.total, currencyOf(d)), !isExact(d))}
              picked={d.row.id === current?.row.id}
              busy={busy.includes(d.row.id)}
              open={
                d.row.id !== current?.row.id || (d.row.id !== "local" && d.row.conn !== "online")
                  ? null
                  : sensors === d.row.id && ready && d.row.id === (target ?? "local")
              }
              // The first click shows it beside, one more unfolds its charts.
              onPick={() => {
                const again =
                  d.row.id === current?.row.id && (d.row.id === "local" || d.row.conn === "online");
                useApp.setState({ sensors: again && sensors !== d.row.id ? d.row.id : null });
                if (!again) openDevice(d.row.id);
              }}
              onPower={() => power([d.row.id], !d.on)}
            />
          ))}
          {!list.length && <p className="px-3 py-6 text-muted">{t("switcher.empty")}</p>}
        </div>
      )}

      <div className={cx("px-1", rows.length > 0 && "-mt-3")}>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="press flex h-11 items-center gap-2 rounded-full px-3 text-muted transition-colors hover:bg-fill hover:text-fg"
        >
          <Plus className="size-4" strokeWidth={2.2} aria-hidden />
          {t("day.add")}
        </button>
        {data && data.licence.devices > data.licence.free && (
          <p className="mt-2 px-3 text-sm text-muted">
            {t("fleet.licence", { free: data.licence.free, n: data.licence.devices })}{" "}
            <button
              type="button"
              className="font-medium text-accent hover:underline"
              onClick={() => openExternal(LICENCE_URL)}
            >
              {t("fleet.licence.link")}
            </button>
          </p>
        )}
      </div>

      <AddDevice open={adding} onClose={() => setAdding(false)} />
      <ResultsModal results={results} onClose={() => setResults(null)} />
    </Split>
  );
}

/** The picked computer's electricity price through the day, as steps over the same hours. */
function PriceRow({
  config: c,
  status: s,
  now,
}: {
  config: AppConfig | null;
  status: Status | null;
  now: Date;
}) {
  const t = useT();
  const locale = useLocale();
  const setPage = useApp((s) => s.setPage);
  const { cur: shown, to } = useMoney();
  const bill = c?.energy.currency ?? "EUR";
  // Without a rate, in the bill's own currency.
  const cur = to(1, bill) == null ? bill : shown;
  const price = (v: number | null) => (v == null ? null : (to(v, bill) ?? v));
  const steps = c ? priceSteps((m) => price(priceAt(c, s, now, m))) : [];
  const prices = steps.flatMap((x) => (x.price == null ? [] : [x.price]));
  const [min, max] = [Math.min(...prices), Math.max(...prices)];
  // Drawn in a 48-unit box: dear on top, cheap lower, always with room for the figure under.
  const y = (p: number) => (max === min ? 20 : 26 - ((p - min) / (max - min)) * 19);
  const num = (p: number) =>
    p.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const known = steps.filter((x) => x.price != null);
  const line = known.map((x) => `M${x.start} ${y(x.price!)}H${x.end}`).join("");
  const joins = known
    .slice(1)
    .map((x, i) =>
      known[i].end === x.start ? `M${x.start} ${y(known[i].price!)}V${y(x.price!)}` : "",
    )
    .join("");
  return (
    <div className="flex h-[68px] items-center gap-2">
      <div className="grid min-w-0 flex-1 grid-cols-[var(--name)_minmax(0,1fr)_var(--net)] items-center gap-3.5 px-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">{t("day.power")}</p>
          <p className="truncate text-sm text-muted">{t("day.perKwh", { c: symbolOf(cur) })}</p>
        </div>
        {prices.length ? (
          <div
            role="img"
            aria-label={`${t("day.power")}: ${known.map((x) => `${minutesToTime(x.start)} ${num(x.price!)}`).join(", ")}`}
            className="relative h-12"
          >
            <svg
              aria-hidden
              viewBox={`0 0 ${DAY} 48`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
            >
              {known.map((x) => (
                <rect
                  key={x.start}
                  x={x.start}
                  width={x.end - x.start}
                  y={y(x.price!)}
                  height={48 - y(x.price!)}
                  className="fill-fill"
                />
              ))}
              <path
                d={line + joins}
                fill="none"
                className="stroke-muted"
                strokeWidth={1.5}
                strokeLinecap="square"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {known
              .filter((x) => x.end - x.start >= 100)
              .map((x) => (
                <span
                  key={x.start}
                  className="num absolute text-xs"
                  style={{
                    left: `calc(${(x.start / DAY) * 100}% + 7px)`,
                    top: `${y(x.price!) + 3}px`,
                  }}
                >
                  {num(x.price!)}
                </span>
              ))}
          </div>
        ) : (
          <p className="text-sm text-muted">{c ? t("energy.today.noPrice") : null}</p>
        )}
        <span />
      </div>
      <button
        type="button"
        onClick={() => setPage("energy")}
        className="press -ml-[calc(var(--net)+0.5rem)] h-11 w-[calc(var(--net)+3.25rem)] rounded-full text-sm text-muted transition-colors hover:bg-fill hover:text-fg"
      >
        {t(prices.length ? "day.edit" : "day.setPrice")}
      </button>
    </div>
  );
}

/** What a computer is doing, in the few words under its name. */
function useStateText() {
  const t = useT();
  const issueOf = useIssue();
  return ({ row, status, plan }: Day, now: number): { text: string; bad?: boolean } => {
    if (row.id !== "local" && row.conn !== "online" && row.error === "hibernated")
      return { text: t("err.hibernated") };
    if (row.id !== "local" && row.conn !== "online")
      return { text: t(`fleet.conn.${row.conn}`), bad: row.conn !== "connecting" };
    if (row.mining === "error")
      return { text: issueOf(row)?.text ?? t("fleet.mining.error"), bad: true };
    if (status?.held) return { text: t(`day.held.${status.held}`) };
    if (row.mining === "mining") {
      const issue = issueOf(row);
      if (issue) return { text: issue.text, bad: true };
      return { text: t("day.mines", { c: COIN_NAME[row.coin ?? ""] ?? row.coin ?? "" }) };
    }
    if (row.mining !== "idle") return { text: t(`fleet.mining.${row.mining}`) };
    if (status?.startBlocker) return { text: translateError(status.startBlocker), bad: true };
    const next = plan.find((b) => b.start > now);
    if (next) return { text: t("day.back", { t: minutesToTime(Math.round(next.start)) }) };
    return { text: t("day.off") };
  };
}

function DayRow({
  day,
  now,
  net,
  picked,
  open,
  busy,
  onPick,
  onPower,
}: {
  day: Day;
  now: number;
  net: string;
  picked: boolean;
  /** Whether its charts are unfolded; null: a click only picks it, or it doesn't answer. */
  open: boolean | null;
  busy: boolean;
  onPick: () => void;
  onPower: () => void;
}) {
  const t = useT();
  const { row, past, plan, on: active } = day;
  const state = useStateText()(day, now);
  const down = row.id !== "local" && row.conn !== "online";
  const pct = (m: number) => `${(m / DAY) * 100}%`;
  const color = (b: Block) => `var(--coin-${(b.coin ?? "").toLowerCase()}, var(--bar))`;
  const flows = plan[0] && plan[0].start <= now + 10;
  const waits = day.status?.held === "in_use" && now < 0.72 * DAY;
  return (
    <Collapsible
      open={!!open}
      className={cx("rounded-2xl transition-colors duration-200", picked && "bg-fill")}
    >
      <div className="flex h-[68px] items-center gap-2">
        <button
          type="button"
          onClick={onPick}
          aria-pressed={picked}
          aria-expanded={open ?? undefined}
          className="grid h-full min-w-0 flex-1 grid-cols-[var(--name)_minmax(0,1fr)_var(--net)] items-center gap-3.5 rounded-2xl px-3 text-left"
        >
          <span className="min-w-0">
            <span className="flex items-center gap-1 text-[15px] font-semibold">
              <span className="truncate">{row.name}</span>
              {open != null && (
                <ChevronDown
                  className={cx(
                    "size-4 shrink-0 text-muted transition-transform duration-200",
                    open && "rotate-180",
                  )}
                  aria-hidden
                />
              )}
            </span>
            <span
              title={state.text}
              className={cx("block truncate text-sm", state.bad ? "text-danger" : "text-muted")}
            >
              {state.text}
            </span>
          </span>
          <span className="relative block h-9 overflow-hidden rounded-[9px] bg-fill">
            {past.map((b, i) => {
              const joins = flows && i === past.length - 1 && now - b.end < 20;
              const first = i === 0 || past[i - 1].coin !== b.coin;
              return (
                <span
                  key={b.start}
                  className={cx(
                    "absolute inset-y-0 flex items-center overflow-hidden text-sm font-semibold text-ink",
                    joins ? "rounded-l-[9px]" : "rounded-[9px]",
                  )}
                  style={{ left: pct(b.start), width: pct(b.end - b.start), background: color(b) }}
                >
                  {first && b.coin && b.end - b.start > 70 && (
                    <CoinIcon id={b.coin} size={20} className="ml-2" />
                  )}
                  {first && b.end - b.start > 200 && (
                    <span className="truncate px-2">{COIN_NAME[b.coin ?? ""] ?? b.coin}</span>
                  )}
                </span>
              );
            })}
            {plan.map((b, i) => (
              <span
                key={b.start}
                className={cx(
                  "absolute inset-y-0 opacity-35",
                  i === 0 && flows && past.length ? "rounded-r-[9px]" : "rounded-[9px]",
                )}
                style={{ left: pct(b.start), width: pct(b.end - b.start), background: color(b) }}
              />
            ))}
            {waits && (
              <span
                className="absolute inset-y-0 flex items-center text-sm text-muted"
                style={{ left: `calc(${pct(now)} + 12px)` }}
              >
                {t("day.whenFree")}
              </span>
            )}
          </span>
          <span className="num text-right text-lg font-semibold">{net}</span>
        </button>
        <button
          type="button"
          disabled={down || busy || !(active ? row.actions.stop : row.actions.start).supported}
          onClick={onPower}
          aria-label={t(active ? "day.stopOne" : "day.startOne", { d: row.name })}
          className={cx(
            "press grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-fill disabled:opacity-35",
            active ? "hover:text-danger" : "text-muted hover:text-accent",
          )}
        >
          <RunIcon active={active} busy={busy} className="size-5" />
        </button>
      </div>
      {/* Over the line of now, which belongs to the hours above and below. */}
      <CollapsibleContent className="unfold relative z-20 overflow-hidden rounded-b-2xl bg-bg bg-[linear-gradient(var(--fill),var(--fill))]">
        <div className="px-3">
          <Sensors />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
