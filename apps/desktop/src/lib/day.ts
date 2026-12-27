import type { AppConfig, DeviceRow, FleetHistory, SeriesPoint, Status } from "./api";

export const COIN_NAME: Record<string, string> = {
  PRL: "Pearl",
  XMR: "Monero",
  CFX: "Conflux",
  QUANTUS: "Quantus",
  DCR: "Decred",
  QUBITCOIN: "Qubitcoin",
};

/** Today on the timeline: minutes from midnight, 0 to 1440. */
export const DAY = 1440;
export interface Block {
  start: number;
  end: number;
  coin: string | null;
}

/** Same rule as the engine (erebor-core `in_window`): Monday = 0, windows may cross midnight. */
export function inWindow(
  days: boolean[],
  start: number,
  end: number,
  weekday: number,
  minute: number,
) {
  if (start === end) return days[weekday % 7];
  if (start < end) return days[weekday % 7] && minute >= start && minute < end;
  if (minute >= start) return days[weekday % 7];
  if (minute < end) return days[(weekday + 6) % 7];
  return false;
}

/** Grid price at a time: the first band that covers it, else the base price (erebor-core `grid_price`). */
export function gridPrice(e: AppConfig["energy"], weekday: number, minute: number): number | null {
  const b = e.bands.find((b) => inWindow(b.days, b.startMinute, b.endMinute, weekday, minute));
  return b ? b.price : e.pricePerKwh;
}

export const weekdayOf = (d: Date) => (d.getDay() + 6) % 7;
export const minuteOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
export function midnight(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
}

/**
 * Price through the day. A market tariff has no known future: the price of now
 * for the hours ahead.
 */
export function priceAt(c: AppConfig, s: Status | null, now: Date, minute: number) {
  if (c.energy.dynamic?.enabled && minute >= minuteOf(now) && s?.energyPrice != null)
    return s.energyPrice;
  return gridPrice(c.energy, weekdayOf(now), minute) ?? s?.energyPrice ?? null;
}

const ALGO_COIN: Record<string, string> = {
  pearlhash: "PRL",
  octopus: "CFX",
  "rx/0": "XMR",
  quantus: "QUANTUS",
  blake3_decred: "DCR",
  qhash: "QUBITCOIN",
};

/** Coin by time from the device history, whose speeds are kept by algorithm. */
function coinByTime(h: FleetHistory | null) {
  return Object.entries(h?.hashrate ?? {})
    .flatMap(([algo, list]) =>
      list
        .filter((p) => p.hashrate > 0)
        .map((p) => ({ ts: p.ts, coin: ALGO_COIN[algo.toLowerCase()] ?? null })),
    )
    .sort((a, b) => a.ts - b.ts);
}

/**
 * When a computer mined today, from its own samples (or, while it can't be reached, from
 * what this app recorded of it): buckets with a speed, joined over the short breaks of a
 * restart, one block per coin.
 */
export function minedBlocks(
  series: Pick<SeriesPoint, "ts" | "hashrate">[] | null,
  bucketSecs: number,
  history: FleetHistory | null,
  coin: string | null,
  from: number,
): Block[] {
  const coins = coinByTime(history);
  const span = series ? bucketSecs : (history?.bucketSecs ?? 900);
  const points = series
    ? series.filter((p) => p.hashrate).map((p) => ({ ts: p.ts, coin: null as string | null }))
    : coins;
  const out: Block[] = [];
  const join = Math.max(10, (span / 60) * 1.5);
  for (const p of points) {
    const start = (p.ts - from) / 60;
    const end = start + span / 60;
    if (end <= 0 || start >= DAY) continue;
    const near = coins.filter((c) => c.ts <= p.ts + span).pop() ?? coins[0];
    const c = p.coin ?? (near && Math.abs(near.ts - p.ts) < 3600 ? near.coin : coin);
    const last = out[out.length - 1];
    if (last && last.coin === c && start - last.end <= join) last.end = Math.min(DAY, end);
    else out.push({ start: Math.max(0, start), end: Math.min(DAY, end), coin: c });
  }
  return out;
}

const SLOT = 10;

export const isOn = (s: Status | null) =>
  !!s && (s.state === "running" || s.state === "paused" || !!s.held);

/** What the computer earns and uses in a full day of mining, from its own estimate. */
function rates(s: Status | null, row: DeviceRow) {
  const p = s?.projection;
  const kwh =
    p?.energyCostPerDay != null && s?.energyPrice
      ? p.energyCostPerDay / s.energyPrice
      : row.powerW != null
        ? (row.powerW * 24) / 1000
        : null;
  return { revenue: p?.valuePerDay ?? row.revenueDay, kwh };
}

/**
 * The rest of the day by the computer's own rules (schedule, only when it pays, a break
 * that ends). Empty while it waits for something no clock tells (someone using it, a program open).
 */
export function planned(c: AppConfig, s: Status, row: DeviceRow, now: Date): Block[] {
  const from = minuteOf(now);
  const wd = weekdayOf(now);
  const { revenue, kwh } = rates(s, row);
  const sched = c.schedule;
  const inHours = (m: number) => inWindow(sched.days, sched.startMinute, sched.endMinute, wd, m);
  const on = isOn(s);
  if (s.held === "in_use" || s.held === "app") return [];
  // Started by hand outside its hours, it keeps going; stopped by hand inside them, it
  // stays off until they start again.
  let follows = sched.enabled && inHours(from) === on;
  const back = s.resumeInSecs != null ? from + s.resumeInSecs / 60 : null;
  // "Mine now": no rule counts until then, every one after.
  const free = s.rulesOffSecs != null ? from + s.rulesOffSecs / 60 : from;
  const out: Block[] = [];
  for (let m = from; m < DAY; m += SLOT) {
    if (sched.enabled && s.rulesOffSecs != null && m >= free) follows = true;
    if (sched.enabled && inHours(m) === on) follows = true;
    let runs = m < free || (follows ? inHours(m) : on || (back != null && m >= back));
    if (m >= free && runs && c.energy.stopIfUnprofitable && revenue != null && kwh != null) {
      const price = priceAt(c, s, now, m);
      if (price != null && revenue - kwh * price < c.energy.minProfitPerDay) runs = false;
    }
    if (!runs) continue;
    const end = Math.min(DAY, m + SLOT);
    const last = out[out.length - 1];
    if (last && last.end === m) last.end = end;
    else out.push({ start: m, end, coin: s.coin.id });
  }
  return out;
}

/** What the blocks ahead should leave, net when the electricity has a price. */
export function aheadValue(c: AppConfig, s: Status, row: DeviceRow, plan: Block[], now: Date) {
  const { revenue, kwh } = rates(s, row);
  if (revenue == null) return 0;
  let sum = 0;
  for (const b of plan)
    for (let m = b.start; m < b.end; m += SLOT) {
      const price = priceAt(c, s, now, m);
      const day = revenue - (price != null && kwh != null ? kwh * price : 0);
      sum += (day / DAY) * Math.min(SLOT, b.end - m);
    }
  return sum;
}

/** Runs of the same price through the day, for the steps of the price line. */
export function priceSteps(price: (minute: number) => number | null) {
  const out: { start: number; end: number; price: number | null }[] = [];
  for (let m = 0; m < DAY; m += 15) {
    const p = price(m);
    const last = out[out.length - 1];
    if (last && last.price === p) last.end = m + 15;
    else out.push({ start: m, end: m + 15, price: p });
  }
  return out;
}
