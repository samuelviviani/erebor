// What was earned, month by month and since the first day, from each computer's `get_stats`.
import { on, type StatsReport } from "./api";

const DAY = 86_400;
/** `get_stats` gives 60 buckets: 60 days ending at a midnight are one bucket a day. */
const SPAN = 60 * DAY;
/** The most `get_stats` sums at once. */
const YEAR = 366 * DAY;
/** Erebor's first month: nothing was mined with it before. */
const FIRST = new Date(2026, 10, 1).getTime() / 1000;

/** Midnight at the start of a day, unix seconds; day 0 and 32 roll over like `Date`. */
export const at = (year: number, month: number, day: number) =>
  new Date(year, month, day).getTime() / 1000;

export interface Sum {
  revenue: number;
  cost: number;
  /** The part of `revenue` the pool confirmed. */
  confirmed: number;
  /** The part whose work the pool measured. */
  measured: number;
}
/** One computer's month: exact totals, and its days shared out from them. */
export interface Month {
  total: Sum;
  days: Map<number, Sum>;
  priced: boolean;
  miningSecs: number;
}

const part = (r: StatsReport, btc = 0) =>
  r.earnings.netBtc ? (btc / r.earnings.netBtc) * (r.earnings.netValue ?? 0) : 0;

export const worth = (r: StatsReport): Sum => ({
  revenue: r.earnings.netValue ?? 0,
  cost: r.earnings.energyCost ?? 0,
  confirmed: part(r, r.earnings.confirmedBtc),
  measured: part(r, r.earnings.measuredBtc),
});

export const sumOf = (list: Sum[]): Sum =>
  list.reduce(
    (s, x) => ({
      revenue: s.revenue + x.revenue,
      cost: s.cost + x.cost,
      confirmed: s.confirmed + x.confirmed,
      measured: s.measured + x.measured,
    }),
    { revenue: 0, cost: 0, confirmed: 0, measured: 0 },
  );

/**
 * Every computer's month. The days come from its series, valued at that period's average
 * coin price and tariff; the picked day and the month's totals are its engine's own sums.
 */
export async function readMonth(id: string, first: number, end: number): Promise<Month> {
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
      confirmed: 0, // both said for the month, not day by day
      measured: 0,
    });
  }
  return {
    total: worth(month),
    days,
    priced: month.earnings.energyCost != null,
    miningSecs: month.earnings.miningSecs,
  };
}

/** Everything a computer mined since the first day. */
export async function readAll(id: string): Promise<Sum> {
  const ends: number[] = [];
  for (let to = Math.ceil(Date.now() / 1000); to > FIRST; to -= YEAR) ends.push(to);
  return sumOf((await Promise.all(ends.map((to) => on.stats(id, YEAR, to)))).map(worth));
}
