import type { Payout } from "./api";
import { confirmedShare, mergePayouts } from "./payouts";

const payout = (p: Partial<Payout>): Payout => ({
  key: "kryptex:BTC:krx1",
  provider: "kryptex",
  name: "Kryptex",
  currency: "BTC",
  address: "krx1",
  coin: null,
  threshold: 100,
  manual: true,
  url: null,
  api: "none",
  current: true,
  simulated: false,
  balance: null,
  unconfirmed: null,
  asOf: null,
  error: null,
  estimate: null,
  mined: null,
  minedSince: null,
  perDay: null,
  perDayFromPool: false,
  progress: null,
  price: null,
  priceCurrency: "EUR",
  payments: [],
  ...p,
});

test("a pool's balance counts once however many computers are paid there", () => {
  const [p, ...rest] = mergePayouts([
    [payout({ balance: 40, asOf: 1, perDay: 2 })],
    [payout({ balance: 50, asOf: 2, perDay: 3 })],
  ]);
  expect(rest).toHaveLength(0);
  expect(p.balance).toBe(50);
  expect(p.progress).toEqual({ percent: 50, remaining: 50, etaDays: 10 });
});

test("each computer's estimate is its own part: they add up", () => {
  const [p] = mergePayouts([
    [payout({ mined: 20, minedSince: 7, estimate: 20, perDay: 5 })],
    [payout({ mined: 30, minedSince: 6, estimate: 30, perDay: 5 })],
  ]);
  expect(p.estimate).toBe(50);
  expect(p.balance).toBeNull();
  expect(p.minedSince).toBe(6);
  expect(p.progress?.etaDays).toBe(5);
});

test("nothing known stays unknown, and different wallets stay apart", () => {
  const list = mergePayouts([[payout({})], [payout({}), payout({ key: "other", current: false })]]);
  expect(list).toHaveLength(2);
  expect(list[0]).toMatchObject({ estimate: null, progress: null });
});

test("says 100% confirmed only when nothing is left", () => {
  expect(confirmedShare(0, 1)).toBeNull();
  expect(confirmedShare(1, 0)).toBeNull();
  expect(confirmedShare(0.999, 1)).toBe("99%");
  expect(confirmedShare(1, 1)).toBe("100%");
});
