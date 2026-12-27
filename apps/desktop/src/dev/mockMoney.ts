// The estimate and the payouts of the simulated backend: made-up figures, worked out the way
// engine/discover.rs and engine/payouts.rs do.
import type { AppConfig, Assumptions, Coin, CoinMonth, Discovery, Payout } from "../lib/api";
import { CURRENCIES } from "../lib/currency-list";

/** One BTC in each currency (rounded, 2026-12-26). */
const BTC = [
  49460, 46207, 38641, 181643, 80620202, 75801, 6176950, 18646, 279416, 71027, 42639, 49959845,
  330721, 1130167, 345201, 127855, 387815, 16913426, 911893626, 163187, 4594118, 8006373, 65940896,
  15261, 16498700, 981687, 205680, 68918403, 491482, 91678, 3172133, 13678615, 204107, 4045917,
  185736, 518334, 64239, 1673802, 2551728, 1632139, 2224169, 1285516511, 877544,
];
export const mockRates = Object.fromEntries(CURRENCIES.map((c, i) => [c, BTC[i]]));

/** Per coin: BTC a day before fees, speed, watts. */
const GPU: [string, number, number, number][] = [
  ["PRL", 1.92e-5, 126e12, 180],
  ["QUANTUS", 1.31e-5, 1.1e9, 175],
  ["CFX", 0.62e-5, 62e6, 120],
];
const CPU: typeof GPU = [["XMR", 0.24e-5, 4200, 65]];

/**
 * `?estimate=`: `cpu` (tested), `two` (cards, one unknown), `nowatts`, `stale`, `demo`, or a
 * reason there is none (`offline`, `unknown_gpu`, `not_measured`…).
 */
export function mockDiscover(a: Assumptions, c: AppConfig, coins: Coin[]): Discovery {
  const kind = new URLSearchParams(location.search).get("estimate") ?? "";
  const currency = a.currency ?? c.energy.currency;
  const price = a.noPrice ? null : (a.pricePerKwh ?? c.energy.pricePerKwh);
  const hours = a.hoursPerDay ?? 24;
  const other = a.otherWatts ?? c.energy.otherWatts ?? 0;
  const none = [
    "loading",
    "offline",
    "unknown_gpu",
    "unsupported_gpu",
    "not_measured",
    "unsupported",
  ].includes(kind);
  const cpu = kind === "cpu" || kind === "not_measured" || kind === "unsupported";
  const demo = kind === "demo" || c.demoMode;
  const known = demo ? "simulated" : cpu ? "measured" : "estimated";
  const list = (cpu ? CPU : GPU).map(([id, day, hashrate, w]): CoinMonth => {
    const coin = coins.find((x) => x.id === id)!;
    const share = (30 * hours) / 24;
    const btc = day * share * 0.99 * (1 - coin.minerFeePercent / 100) * 0.99;
    const watts = kind === "nowatts" ? other || null : w + other;
    const value = btc * mockRates[currency];
    const kwh = watts == null ? null : (watts / 1000) * 24 * share;
    const energyCost = kwh != null && price != null ? kwh * price : null;
    return {
      coin,
      hashrate,
      speed: known,
      watts,
      draw: kind === "nowatts" ? null : known,
      btc,
      grossBtc: day * share,
      value,
      energyCost,
      net: energyCost == null ? null : value - energyCost,
      breakEven: kwh ? value / kwh : null,
      poolFeePercent: 1,
      minerFeePercent: coin.minerFeePercent,
      ereborFeePercent: 1,
    };
  });
  const rtx = "NVIDIA GeForce RTX 4070";
  const now = Math.floor(Date.now() / 1000);
  return {
    demo,
    device: cpu ? "cpu" : "gpu",
    cards: cpu
      ? []
      : kind === "unknown_gpu"
        ? [{ name: "NVIDIA GeForce RTX 9999", counted: false }]
        : kind === "unsupported_gpu"
          ? [{ name: "AMD Radeon RX 580", counted: false }]
          : kind === "two"
            ? [
                { name: rtx, counted: true },
                { name: rtx, counted: true },
                { name: "NVIDIA GeForce RTX 9999", counted: false },
              ]
            : [{ name: rtx, counted: true }],
    currency,
    pricePerKwh: price,
    hoursPerDay: hours,
    otherWatts: other,
    monthDays: 30,
    coins: none ? [] : list.sort((x, y) => (y.net ?? y.btc) - (x.net ?? x.btc)),
    missing: none ? (kind as Discovery["missing"]) : null,
    marketUpdated: kind === "stale" ? now - 9 * 3600 : now - 120,
    marketStale: kind === "stale",
  };
}

const typed = new Map<string, { amount: number; at: number }>();
/** `?payout=pool` (a balance the pool gives), `reached`, `silent` (it stopped answering). */
export function mockPayouts(
  id: string,
  c: AppConfig,
  cmd: string,
  args: Record<string, unknown>,
): Payout[] {
  const kind = new URLSearchParams(location.search).get("payout") ?? "";
  const pool = kind === "pool" || kind === "silent" || kind === "reached";
  const slot = `${id}|${c.wallet}`;
  if (cmd === "sync_payout") typed.set(slot, { amount: Number(args.amount), at: Number(args.at) });
  const synced = typed.get(slot) ?? null;
  const now = Math.floor(Date.now() / 1000);
  const threshold = pool ? 0.00075 : 0.00025;
  const mined = synced ? 0 : 0.0001842;
  const amount = kind === "reached" ? 0.00076 : pool ? 0.00041237 : mined + (synced?.amount ?? 0);
  const perDay = 0.0000219;
  const remaining = Math.max(0, threshold - amount);
  if (!c.wallet && !c.demoMode) return [];
  return [
    {
      key: pool ? "unmineable:BTC:bc1demo" : `kryptex:BTC:${c.wallet || "krxDEMO"}`,
      provider: pool ? "unmineable" : "kryptex",
      name: pool ? "unMineable" : "Kryptex",
      currency: "BTC",
      address: c.wallet,
      coin: null,
      threshold,
      manual: !pool,
      url: pool ? "https://unmineable.com" : "https://www.kryptex.com/login",
      api: pool ? "unmineable" : "none",
      current: true,
      simulated: true,
      balance: pool ? amount : null,
      unconfirmed: null,
      asOf: pool ? now - (kind === "silent" ? 7200 : 60) : null,
      error: kind === "silent" ? "timeout" : null,
      estimate: pool ? null : amount,
      mined: pool ? null : mined,
      minedSince: pool || synced ? null : now - 9 * 86_400,
      synced,
      perDay,
      perDayFromPool: pool,
      progress: {
        percent: (amount / threshold) * 100,
        remaining,
        etaDays: remaining ? remaining / perDay : 0,
      },
      price: mockRates.EUR,
      priceCurrency: "EUR",
      payments: pool ? [{ ts: now - 12 * 86_400, amount: 0.00075612, tx: "demo" }] : [],
    },
  ];
}
