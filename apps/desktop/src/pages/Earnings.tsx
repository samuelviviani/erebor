import { Download } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CoinIcon } from "../components/CoinIcon";
import { HeroMoney } from "../components/Currency";
import { niceStep, useFleetPolling } from "../components/fleet";
import { Split } from "../components/Layout";
import { payoutMode } from "../components/PayoutChoice";
import { RealBalanceLink } from "../components/shared";
import { cx, Select } from "../components/ui";
import { api, on, type AppConfig, type DeviceRow, type StatsReport, type Status } from "../lib/api";
import { useMoney } from "../lib/currency";
import { dateTime, duration } from "../lib/format";
import { toastError, useLocale, useT } from "../lib/i18n";
import { useAppPick, useOwnMines, useRemote } from "../lib/store";
import { everyVisible } from "../lib/visible";

const DAY = 86_400;
/** `get_stats` gives 60 buckets: 60 days ending at a midnight are one bucket a day. */
const SPAN = 60 * DAY;
const MONTHS = 12;

/** Midnight at the start of a day, unix seconds; day 0 and 32 roll over like `Date`. */
const at = (year: number, month: number, day: number) =>
  new Date(year, month, day).getTime() / 1000;

interface Sum {
  revenue: number;
  cost: number;
}
/** What a computer mined so far, and where it is paid. */
interface Paid {
  status: Status;
  config: AppConfig;
}
/** One computer's month: exact totals, and its days shared out from them. */
interface Month {
  total: Sum;
  days: Map<number, Sum>;
  priced: boolean;
  miningSecs: number;
}

const worth = (r: StatsReport): Sum => ({
  revenue: r.earnings.netValue ?? 0,
  cost: r.earnings.energyCost ?? 0,
});

const sumOf = (list: Sum[]): Sum =>
  list.reduce((s, x) => ({ revenue: s.revenue + x.revenue, cost: s.cost + x.cost }), {
    revenue: 0,
    cost: 0,
  });

/**
 * Every computer's month. The days come from its series, valued at that period's average
 * coin price and tariff; the picked day and the month's totals are its engine's own sums.
 */
async function readMonth(id: string, first: number, end: number): Promise<Month> {
  const [long, month] = await Promise.all([
    on.stats(id, SPAN, end),
    on.stats(id, end - first, end),
  ]);
  const sats = long.series.reduce((s, p) => s + p.userBtc, 0);
  const wh = long.series.reduce((s, p) => s + (p.energyWh ?? 0), 0);
  const w = worth(long);
  const days = new Map<number, Sum>();
  for (const p of long.series) {
    if (p.ts + DAY / 2 < first) continue;
    // The middle of the bucket: an hour's shift of the clocks stays on the right day.
    const d = new Date((p.ts + DAY / 2) * 1000).getDate();
    days.set(d, {
      revenue: sats ? (p.userBtc / sats) * w.revenue : 0,
      cost: wh ? ((p.energyWh ?? 0) / wh) * w.cost : 0,
    });
  }
  return {
    total: worth(month),
    days,
    priced: month.earnings.energyCost != null,
    miningSecs: month.earnings.miningSecs,
  };
}

/**
 * What mining really left, day by day, on every computer. Everything comes from the
 * engines' own samples; nothing is sent anywhere.
 */
export default function Earnings() {
  const t = useT();
  const locale = useLocale();
  useFleetPolling();
  const ownMines = useOwnMines();
  const { fleet: data, toast } = useAppPick("fleet", "toast");
  const rows = useMemo(
    () => (data?.devices ?? []).filter((d) => d.id !== "local" || ownMines),
    [data, ownMines],
  );
  const up = rows.filter((r) => r.id === "local" || r.conn === "online");
  const { cur, to, money, signed } = useMoney();
  const today = new Date();
  const [back, setBack] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [months, setMonths] = useState<Record<string, Month>>({});
  const [states, setStates] = useState<Record<string, Paid>>({});
  const month = new Date(today.getFullYear(), today.getMonth() - back, 1);
  const [y, m] = [month.getFullYear(), month.getMonth()];
  const last = new Date(y, m + 1, 0).getDate();
  const day = Math.min(last, picked ?? (back === 0 ? today.getDate() : last));
  const key = up.map((r) => r.id).join("|");

  useEffect(() => {
    let alive = true;
    setMonths({});
    const load = () => {
      for (const r of up) {
        readMonth(r.id, at(y, m, 1), at(y, m + 1, 1))
          .then((v) => alive && setMonths((all) => ({ ...all, [r.id]: v })))
          .catch(() => {});
        Promise.all([on.status(r.id), on.config(r.id)])
          .then(([status, config]) => ({ status, config }))
          .then((v) => alive && setStates((all) => ({ ...all, [r.id]: v })))
          .catch(() => {});
      }
    };
    load();
    const stop = everyVisible(load, 120_000);
    return () => {
      alive = false;
      stop();
    };
  }, [key, y, m]);

  /** A computer's figures, from the currency it counts in to the one shown. */
  const shown = (id: string, x: Sum): Sum => {
    const from =
      states[id]?.config.energy.currency ?? rows.find((r) => r.id === id)?.currency ?? cur;
    return { revenue: to(x.revenue, from) ?? 0, cost: to(x.cost, from) ?? 0 };
  };
  const all = Object.values(months);
  const total = sumOf(Object.entries(months).map(([id, x]) => shown(id, x.total)));
  const priced = all.some((x) => x.priced);
  const bars = Array.from({ length: last }, (_, i) =>
    Object.entries(months).reduce((s, [id, x]) => {
      const d = x.days.get(i + 1);
      const v = d && shown(id, d);
      return s + (v ? v.revenue - v.cost : 0);
    }, 0),
  );
  const name = (d: Date, long = true) =>
    d.toLocaleDateString(locale, { month: "long", ...(long ? {} : { year: "numeric" }) });
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  // ponytail: the CSV is written to the shown computer's disk, so only for this one;
  // export_csv + a save dialog when someone wants another computer's.
  const remote = useRemote();
  const saveCsv = async () => {
    try {
      const path = await api.saveCsv(366 * DAY);
      toast("info", t("settings.csv.saved", { path }));
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <Split
      asideLabel={t("month.pickedDay")}
      aside={
        <DayPanel
          key={`${y}-${m}-${day}-${key}`}
          start={at(y, m, day)}
          end={at(y, m, day + 1)}
          rows={rows}
          today={back === 0 && day === today.getDate()}
          shown={shown}
          total={total}
          priced={priced}
        />
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-3">
        <div>
          <h1 className="text-[15px] font-medium text-muted">
            {t(priced || !all.length ? "month.net" : "month.revenue", { m: name(month) })}
            {rows.length > 1 && ` · ${t("month.everyComputer")}`}
          </h1>
          <HeroMoney value={all.length ? total.revenue - total.cost : null} />
        </div>
        <div className="flex items-center gap-2.5 pb-1">
          <Select
            label={t("earn.month")}
            className="h-11! w-auto rounded-full! border-0 bg-fill! px-5 text-base font-semibold shadow-none"
            value={String(back)}
            onChange={(v) => {
              setBack(Number(v));
              setPicked(null);
            }}
            items={Array.from({ length: MONTHS }, (_, i) => ({
              value: String(i),
              label: cap(
                name(new Date(today.getFullYear(), today.getMonth() - i, 1), today.getMonth() >= i),
              ),
            }))}
          />
          {!remote && (
            <button
              type="button"
              onClick={saveCsv}
              className="press flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 font-semibold transition-colors hover:bg-fill"
            >
              <Download className="size-4" aria-hidden /> {t("month.csv")}
            </button>
          )}
        </div>
      </div>

      <Bars
        values={bars}
        picked={day}
        until={back === 0 ? today.getDate() : last}
        fmt={(v) => signed(v)}
        axis={(v) => money(v)}
        label={(d) =>
          new Date(y, m, d).toLocaleDateString(locale, { day: "numeric", month: "long" })
        }
        onPick={setPicked}
      />
      {all.length > 0 && all.every((x) => x.miningSecs <= 0) && (
        <p className="px-3 text-muted">{t("earn.empty")}</p>
      )}

      <Mined paid={up.flatMap((x) => states[x.id] ?? [])} />
      <Sessions rows={up} />
    </Split>
  );
}

/** One bar a day; the picked one in blue. Days that lost money hang below the line. */
function Bars({
  values,
  picked,
  until,
  fmt,
  axis,
  label,
  onPick,
}: {
  values: number[];
  picked: number;
  /** The last day there is something to pick (today, in this month). */
  until: number;
  fmt: (v: number) => string;
  axis: (v: number) => string;
  label: (day: number) => string;
  onPick: (day: number) => void;
}) {
  const top = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const step = niceStep((top - low || 1) / 3);
  const max = Math.ceil(top / step - 1e-9) * step || step;
  const min = Math.floor(low / step + 1e-9) * step;
  const y = (v: number) => ((max - v) / (max - min)) * 100;
  const ticks = Array.from(
    { length: Math.round((max - min) / step) + 1 },
    (_, i) => min + i * step,
  );
  return (
    <div className="px-3">
      <div className="relative h-[clamp(180px,32vh,300px)]">
        {ticks.map((v) => (
          <div
            key={v}
            aria-hidden
            className="absolute inset-x-0 border-t border-line"
            style={{ top: `${y(v)}%` }}
          >
            {Math.abs(v) > 1e-9 && (
              <span className="num absolute top-1 left-0 text-xs text-muted">{axis(v)}</span>
            )}
          </div>
        ))}
        <div className="absolute inset-0 left-14 flex gap-[3px] lg:gap-1.5">
          {values.map((v, i) => {
            const d = i + 1;
            const on = d === picked;
            return (
              <button
                key={d}
                type="button"
                disabled={d > until}
                aria-pressed={on}
                aria-label={`${label(d)}: ${fmt(v)}`}
                title={d > until ? undefined : `${label(d)}: ${fmt(v)}`}
                onClick={() => onPick(d)}
                className="group/bar relative h-full min-w-0 flex-1"
              >
                <span
                  className={cx(
                    "absolute inset-x-0 transition-[background-color,top,height] duration-300 ease-[var(--ease)]",
                    v < 0 ? "rounded-b-[4px]" : "rounded-t-[4px]",
                    on ? "bg-accent-solid" : "bg-bar group-hover/bar:bg-faint",
                  )}
                  style={{
                    top: `${y(Math.max(v, 0))}%`,
                    height: `${Math.max(Math.abs(y(v) - y(0)), v ? 0.8 : 0)}%`,
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div aria-hidden className="num mt-2 ml-14 flex gap-[3px] text-xs text-muted lg:gap-1.5">
        {values.map((_, i) => (
          <span
            key={i}
            className={cx(
              "min-w-0 flex-1 text-center",
              i + 1 === picked ? "font-bold text-fg" : i % 2 === 1 && "max-lg:invisible",
            )}
          >
            {i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The picked day, computer by computer, over the month's two sums. */
function DayPanel({
  start,
  end,
  rows,
  today,
  shown,
  total,
  priced,
}: {
  start: number;
  end: number;
  rows: DeviceRow[];
  today: boolean;
  shown: (id: string, x: Sum) => Sum;
  total: Sum;
  priced: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const { money } = useMoney();
  const [got, setGot] = useState<Record<string, StatsReport>>({});
  useEffect(() => {
    let alive = true;
    for (const r of rows)
      if (r.id === "local" || r.conn === "online")
        on.stats(r.id, end - start, end)
          .then((v) => alive && setGot((all) => ({ ...all, [r.id]: v })))
          .catch(() => {});
    return () => {
      alive = false;
    };
  }, [start, end]);
  const n = (v: number) =>
    v
      .toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .replace("-", "−");
  const { revenue, cost } = sumOf(Object.entries(got).map(([id, r]) => shown(id, worth(r))));
  const cell = "num py-3 pl-2 text-right";
  return (
    <>
      <header>
        <h2 className="font-display text-2xl leading-tight">
          {new Date(start * 1000).toLocaleDateString(locale, { day: "numeric", month: "long" })}
        </h2>
        <p className="mt-0.5 text-muted">
          {today
            ? t("month.today")
            : new Date(start * 1000).toLocaleDateString(locale, { weekday: "long" })}
        </p>
      </header>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-line text-muted">
            <th className="w-[34%] pb-2.5 text-left font-normal">{t("nav.dashboard")}</th>
            <th className="pb-2.5 pl-2 text-right font-normal">{t("month.col.revenue")}</th>
            <th className="pb-2.5 pl-2 text-right font-normal">{t("day.power")}</th>
            <th className="pb-2.5 pl-2 text-right font-normal">{t("month.col.net")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const s = got[r.id] && shown(r.id, worth(got[r.id]));
            const known = got[r.id]?.earnings.energyCost != null;
            return (
              <tr key={r.id} className="border-b border-line">
                <th scope="row" className="truncate py-3 text-left font-semibold" title={r.name}>
                  {r.name}
                </th>
                {s ? (
                  <>
                    <td className={cell}>{n(s.revenue)}</td>
                    <td className={cell}>{known ? n(s.cost) : "—"}</td>
                    <td className={cell}>{n(s.revenue - s.cost)}</td>
                  </>
                ) : (
                  <td colSpan={3} className="py-3 text-right text-muted">
                    {r.id !== "local" && r.conn !== "online" ? t(`fleet.conn.${r.conn}`) : "…"}
                  </td>
                )}
              </tr>
            );
          })}
          <tr className="font-bold">
            <th scope="row" className="py-3 text-left">
              {t("month.total")}
            </th>
            <td className={cell}>{n(revenue)}</td>
            <td className={cell}>{n(cost)}</td>
            <td className={cell}>{n(revenue - cost)}</td>
          </tr>
        </tbody>
      </table>
      <dl className="mt-auto space-y-2 border-t border-line pt-4">
        <div className="flex justify-between">
          <dt className="text-muted">{t("month.sumRevenue")}</dt>
          <dd className="num font-semibold">{money(total.revenue)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{t("month.sumPower")}</dt>
          <dd className="num font-semibold">{priced ? money(total.cost) : "—"}</dd>
        </div>
      </dl>
    </>
  );
}

/** Coins mined so far and where they go. The balance itself is the pool's to say. */
function Mined({ paid }: { paid: Paid[] }) {
  const t = useT();
  const { cur, money } = useMoney();
  const locale = useLocale();
  // Per coin: how much on every computer together, and every place it goes to.
  const amounts = new Map<string, { amount: number; to: Set<string> }>();
  for (const { status, config } of paid)
    for (const m of status.mined) {
      const x = amounts.get(m.coin) ?? { amount: 0, to: new Set() };
      x.amount += m.amount;
      x.to.add(
        config.coinWallets?.[m.coin]
          ? t("month.toOwn", { c: m.coin })
          : t(config.wallet ? `coins.dest.${payoutMode(config.wallet)}` : "coins.dest.none"),
      );
      amounts.set(m.coin, x);
    }
  // Kryptex and unMineable pay in Bitcoin: what is collected there, spelled out.
  const inBtc = paid.filter(
    ({ config: c }) => c.wallet && ["kryptex", "bitcoin"].includes(payoutMode(c.wallet)),
  );
  const paysBtc = inBtc.length > 0;
  const kryptex = inBtc.some(({ config: c }) => payoutMode(c.wallet) === "kryptex");
  const btc = inBtc.reduce((s, x) => s + (x.status.minedBtc ?? 0), 0);
  const price = paid[0]?.status.market.btc?.[cur === "USD" ? "usd" : "eur"];
  if (!amounts.size && !paysBtc) return null;
  return (
    <section aria-labelledby="mined" className="px-3">
      <div className="mb-3.5 flex items-baseline justify-between gap-4">
        <h2 id="mined" className="text-lg font-semibold">
          {t("month.mined")}
        </h2>
        {kryptex && <RealBalanceLink />}
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-6 gap-y-4">
        {paysBtc && (
          <li className="flex items-center gap-3">
            <CoinIcon id="BTC" size={32} />
            <span className="min-w-0">
              <span className="num block truncate font-semibold">
                {btc.toLocaleString(locale, { minimumFractionDigits: 8, maximumFractionDigits: 8 })}{" "}
                BTC
                {price != null && (
                  <span className="font-normal text-muted"> ≈ {money(btc * price)}</span>
                )}
              </span>
              <span className="block text-sm text-muted">
                {t(kryptex ? "home.btc.kryptex.short" : "home.btc.unmineable.short")}
              </span>
            </span>
          </li>
        )}
        {[...amounts].map(([coin, { amount, to }]) => (
          <li key={coin} className="flex items-center gap-3">
            <CoinIcon id={coin} size={32} />
            <span className="min-w-0">
              <span className="num block truncate font-semibold">
                {amount.toLocaleString(locale, { maximumSignificantDigits: 4 })} {coin}
              </span>
              <span className="block truncate text-sm text-muted">{[...to].join(" · ")}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Session = StatsReport["sessions"][number] & { device: DeviceRow };

/** The last runs of every computer, or of the one picked here. */
function Sessions({ rows }: { rows: DeviceRow[] }) {
  const t = useT();
  const locale = useLocale();
  const [picked, setPicked] = useState("");
  const [got, setGot] = useState<Record<string, Session[]>>({});
  const key = rows.map((r) => r.id).join("|");
  useEffect(() => {
    let alive = true;
    const load = () => {
      for (const device of rows)
        on.stats(device.id, 60)
          .then(({ sessions }) => {
            if (alive)
              setGot((all) => ({ ...all, [device.id]: sessions.map((s) => ({ ...s, device })) }));
          })
          .catch(() => {});
    };
    load();
    const stop = everyVisible(load, 120_000);
    return () => {
      alive = false;
      stop();
    };
  }, [key]);
  // One that went offline can't stay picked: everything again.
  const only = rows.some((r) => r.id === picked) ? picked : "";
  const list = rows
    .filter((r) => !only || r.id === only)
    .flatMap((r) => got[r.id] ?? [])
    .sort((a, b) => b.started - a.started)
    .slice(0, 20);
  const why = (r: string | null) => {
    if (!r) return "—";
    const s = t(`earn.end.${r}`);
    return s === `earn.end.${r}` ? r.replaceAll("_", " ") : s;
  };
  return (
    <section aria-labelledby="sessions" className="px-3 pb-4">
      <div className="mb-2 flex min-h-11 items-center justify-between gap-4">
        <h2 id="sessions" className="text-lg font-semibold">
          {t("earn.sessions")}
        </h2>
        {rows.length > 1 && (
          <Select
            label={t("earn.sessions.of")}
            className="w-52 rounded-full! px-4 font-semibold"
            value={only}
            onChange={setPicked}
            items={[
              { value: "", label: t("earn.sessions.all") },
              ...rows.map((r) => ({ value: r.id, label: r.name })),
            ]}
          />
        )}
      </div>
      {list.length === 0 ? (
        <p className="py-3 text-sm text-muted">{t("earn.sessions.none")}</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {list.map((s) => (
              <tr key={`${s.device.id}:${s.id}`} className="border-b border-line last:border-0">
                {rows.length > 1 && !only && (
                  <td className="max-w-32 truncate py-2.5 pr-3 font-semibold">{s.device.name}</td>
                )}
                <td className="num py-2.5">{dateTime(s.started, locale)}</td>
                <td className="num py-2.5">
                  {s.ended ? duration(s.ended - s.started) : t("earn.running")}
                </td>
                <td className="py-2.5 text-muted">{s.miner}</td>
                <td className="py-2.5 text-right text-muted">{why(s.endReason)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
