import type { AppConfig, DeviceRow, Status } from "./api";
import { aheadValue, gridPrice, inWindow, minedBlocks, planned, priceSteps } from "./day";

const all = Array(7).fill(true);
const now = new Date(2026, 11, 23, 12, 0);
const row = { powerW: 100, revenueDay: 1.2 } as DeviceRow;
const cfg = (p: object = {}, schedule: object = {}) =>
  ({
    energy: {
      pricePerKwh: 0.2,
      bands: [],
      stopIfUnprofitable: false,
      minProfitPerDay: 0,
      ...p,
    },
    schedule: { enabled: false, startMinute: 0, endMinute: 0, days: all, ...schedule },
  }) as unknown as AppConfig;
const st = (p: object = {}) =>
  ({
    state: "running",
    held: null,
    resumeInSecs: null,
    energyPrice: 0.2,
    coin: { id: "PRL" },
    projection: { valuePerDay: 1.2, energyCostPerDay: 0.48 },
    ...p,
  }) as unknown as Status;

test("windows and price bands follow the engine's rule, also across midnight", () => {
  const night = { startMinute: 1380, endMinute: 420, days: all, price: 0.1 };
  expect(inWindow(all, 1380, 420, 2, 60)).toBe(true);
  expect(inWindow(all, 1380, 420, 2, 720)).toBe(false);
  const e = cfg({ bands: [night] }).energy;
  expect([gridPrice(e, 2, 60), gridPrice(e, 2, 720)]).toEqual([0.1, 0.2]);
  expect(priceSteps((m) => gridPrice(e, 2, m)).map((s) => [s.start, s.price])).toEqual([
    [0, 0.1],
    [420, 0.2],
    [1380, 0.1],
  ]);
});

test("the plan: on until midnight, by schedule, only when it pays, after a break", () => {
  const plan = (c: AppConfig, s: Status) => planned(c, s, row, now).map((b) => [b.start, b.end]);
  expect(plan(cfg(), st())).toEqual([[720, 1440]]);
  expect(plan(cfg(), st({ state: "stopped" }))).toEqual([]);
  expect(plan(cfg(), st({ held: "in_use" }))).toEqual([]);
  expect(plan(cfg(), st({ state: "stopped", resumeInSecs: 3600 }))).toEqual([[780, 1440]]);
  // Night hours: it starts at 23. Stopped by hand inside its hours: not again today.
  const night = { enabled: true, startMinute: 1380, endMinute: 420 };
  expect(plan(cfg({}, night), st({ state: "stopped" }))).toEqual([[1380, 1440]]);
  const day = { enabled: true, startMinute: 480, endMinute: 1080 };
  expect(plan(cfg({}, day), st())).toEqual([[720, 1080]]);
  expect(plan(cfg({}, day), st({ state: "stopped" }))).toEqual([]);
  // 2.4 kWh a day at 0.6 cost more than the 1.2 it earns.
  const dear = { startMinute: 1080, endMinute: 1440, days: all, price: 0.6 };
  expect(plan(cfg({ bands: [dear], stopIfUnprofitable: true }), st())).toEqual([[720, 1080]]);
});

test("mine now: no rule counts until it ends, then they all do", () => {
  const plan = (c: AppConfig, s: Status) => planned(c, s, row, now).map((b) => [b.start, b.end]);
  const morning = { enabled: true, startMinute: 480, endMinute: 600 };
  expect(plan(cfg({}, morning), st({ rulesOffSecs: 3600 }))).toEqual([[720, 780]]);
});

test("the day's value ahead is net of the electricity at each hour's price", () => {
  const s = st();
  const plan = planned(cfg(), s, row, now);
  expect(aheadValue(cfg(), s, row, plan, now)).toBeCloseTo((1.2 - 0.48) / 2);
});

test("mined blocks join restarts, split on real breaks and on another coin", () => {
  const at = (min: number, h: number | null = 5) => ({ ts: min * 60, hashrate: h });
  const series = [at(0), at(10), at(20), at(30, null), at(60), at(70)];
  expect(minedBlocks(series, 600, null, "PRL", 0)).toEqual([
    { start: 0, end: 30, coin: "PRL" },
    { start: 60, end: 80, coin: "PRL" },
  ]);
  const history = {
    bucketSecs: 600,
    points: [],
    hashrate: {
      pearlhash: [{ ts: 0, hashrate: 1 }],
      octopus: [
        { ts: 600, hashrate: 1 },
        { ts: 1200, hashrate: 1 },
      ],
    },
  };
  expect(minedBlocks(null, 0, history, null, 0).map((b) => [b.start, b.end, b.coin])).toEqual([
    [0, 10, "PRL"],
    [10, 30, "CFX"],
  ]);
});
