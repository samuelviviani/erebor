import type { Payout } from "./api";
import { mergePayouts, readPayouts } from "./payouts";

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
  synced: null,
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

test("each computer's estimate is its own part: they add up, the typed balance once", () => {
  const synced = { amount: 10, at: 5 };
  const [p] = mergePayouts([
    [payout({ mined: 20, minedSince: 7, estimate: 30, synced, perDay: 5 })],
    [payout({ mined: 30, minedSince: 6, estimate: 40, synced, perDay: 5 })],
  ]);
  expect(p.estimate).toBe(60);
  expect(p.balance).toBeNull();
  expect(p.minedSince).toBe(6);
  expect(p.progress?.etaDays).toBe(4);
});

test("nothing known stays unknown, and different wallets stay apart", () => {
  const list = mergePayouts([[payout({})], [payout({}), payout({ key: "other", current: false })]]);
  expect(list).toHaveLength(2);
  expect(list[0]).toMatchObject({ estimate: null, progress: null });
});

test("a balance typed on one computer reaches the others; one too old to know is skipped", async () => {
  const sent: unknown[] = [];
  const lists: Record<string, Payout[]> = {
    a: [payout({ mined: 1, minedSince: 9, synced: { amount: 50, at: 8 } })],
    b: [payout({ mined: 70, minedSince: 1 })],
  };
  const [p] = await readPayouts(["a", "b", "old"], {
    payouts: async (id: string) => lists[id] ?? Promise.reject("unknown_command"),
    syncPayout: async (id: string, key: string, amount: number, at: number) => {
      sent.push([id, key, amount, at]);
      return [payout({ mined: 2, minedSince: 9, synced: { amount, at } })];
    },
  } as never);
  expect(sent).toEqual([["b", "kryptex:BTC:krx1", 50, 8]]);
  expect(p.estimate).toBe(53);
});
