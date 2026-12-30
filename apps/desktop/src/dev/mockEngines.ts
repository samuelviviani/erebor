// The engines behind the demo's computers (?demo and ?fleet): each its own settings, day and
// coins, so the pages about every computer show different things. Figures as in the design.
import type {
  AppConfig,
  Coin,
  CoinOption,
  FleetHistory,
  MinerStats,
  StatsReport,
  Status,
} from "../lib/api";
import { mockDiscover, mockPayouts } from "./mockMoney";
import { gridPrice, midnight, weekdayOf } from "../lib/day";

interface Spec {
  coin: string;
  algo: string;
  revenue: number;
  watts: number;
  hash: number;
  /** When it mined today, as shares of the time since midnight. */
  past: [number, number][];
  /** Net a day per coin it can mine. */
  nets: Record<string, number>;
  running: boolean;
  config?: (c: AppConfig) => AppConfig;
  held?: Status["held"];
  /** Amounts mined so far, by coin. */
  mined: [string, number][];
}

// Pearl on each card of `mockFleet`, a whole day: speed and draw from gpu-hashrates.json, revenue after fees from
// WhatToMine on 30 Dec 2026. Four strong cards leave about €5 a day; change the cards, not the sums. Redo when it ages.
const SPECS: Record<string, Spec> = {
  "agent:site": {
    coin: "PRL",
    algo: "pearlhash",
    revenue: 3.68,
    watts: 340,
    hash: 320e12,
    past: [[0, 1]],
    nets: { PRL: 1.82, QUANTUS: -0.36, CFX: -1.12 },
    running: true,
    mined: [["PRL", 48.2]],
  },
  "agent:living": {
    coin: "PRL",
    algo: "pearlhash",
    revenue: 2.41,
    watts: 200,
    hash: 210e12,
    past: [
      [0, 0.55],
      [0.66, 0.91],
    ],
    nets: { PRL: 1.32, QUANTUS: 0.1, CFX: -0.34 },
    running: false,
    held: "in_use",
    config: (c) => ({ ...c, performance: { ...c.performance, idleMinutes: 5 } }),
    mined: [["PRL", 29.6]],
  },
  "agent:studio": {
    coin: "PRL",
    algo: "pearlhash",
    revenue: 2.3,
    watts: 210,
    hash: 200e12,
    past: [[0, 1]],
    nets: { PRL: 1.15, QUANTUS: -0.04, CFX: -0.57 },
    running: true,
    mined: [["PRL", 28.1]],
  },
  "agent:workshop": {
    coin: "PRL",
    algo: "pearlhash",
    revenue: 2.01,
    watts: 180,
    hash: 175e12,
    past: [[0, 1]],
    nets: { PRL: 1.03, QUANTUS: -0.01, CFX: -0.44 },
    running: true,
    mined: [["PRL", 24.7]],
  },
  local: {
    coin: "XMR",
    algo: "rx/0",
    revenue: 0.31,
    watts: 45,
    hash: 4200,
    past: [[0.7, 1]],
    nets: { XMR: 0.06 },
    running: true,
    mined: [["XMR", 0.0021]],
  },
};

const allDays = Array(7).fill(true) as boolean[];
const demoEnergy = (c: AppConfig): AppConfig => ({
  ...c,
  wallet: c.wallet || "krxDEMO01",
  energy: {
    ...c.energy,
    pricePerKwh: 0.22,
    bands: [
      { startMinute: 23 * 60, endMinute: 7 * 60, days: allDays, price: 0.16 },
      { startMinute: 8 * 60, endMinute: 19 * 60, days: allDays, price: 0.28 },
    ],
  },
});

const wave = (i: number, amp: number) => amp * (Math.sin(i / 3.7) * 0.6 + Math.sin(i / 1.3) * 0.4);

function minedAt(s: Spec, ts: number) {
  const now = Date.now() / 1000;
  const from = midnight(new Date());
  if (ts > now) return false;
  // Earlier days: on for most of the day, a little less at weekends.
  if (ts < from) return (ts / 3600) % 24 < 24 - ((Math.floor(ts / 86_400) * 7) % 9);
  const x = (ts - from) / (now - from);
  return s.past.some(([a, b]) => x >= a && x <= b);
}

export function mockHistory(id: string, range: number): FleetHistory {
  const s = SPECS[id];
  const to = Math.floor(Date.now() / 1000);
  const n = 96;
  const ts = Array.from({ length: n }, (_, i) => Math.round(to - range + (i * range) / n)).filter(
    (t) => s && minedAt(s, t),
  );
  return {
    bucketSecs: Math.round(range / n),
    points: ts.map((t, i) => ({
      ts: t,
      powerW: s.watts + wave(i, 4),
      tempMax: 61 + wave(i, 2),
      revenueDay: s.revenue,
      costDay: (s.watts * 24 * 0.22) / 1000,
    })),
    hashrate: s
      ? { [s.algo]: ts.map((t, i) => ({ ts: t, hashrate: s.hash * (1 + wave(i, 0.015)) })) }
      : {},
  };
}

/** `?payout=pool`: a pool that confirms, all but the last hour or so. */
const poolSays = () => (new URLSearchParams(location.search).get("payout") === "pool" ? 0.964 : 0);

/** One demo computer's engine: the shared mock's answers with its own figures on top. */
export class MockEngine {
  private s: Spec;
  running: boolean;
  private config: AppConfig | null = null;
  constructor(
    id: string,
    private coins: Coin[],
    private base: (cmd: string, args: Record<string, unknown>) => unknown,
  ) {
    this.s = SPECS[id] ?? SPECS.local;
    this.running = this.s.running;
  }
  static has = (id: string) => id in SPECS;

  private cfg(): AppConfig {
    if (!this.config) {
      const c = demoEnergy(this.base("get_config", {}) as AppConfig);
      this.config = this.s.config?.(c) ?? c;
    }
    return this.config;
  }
  private coinId = () => (this.cfg().coin === "AUTO" ? this.s.coin : this.cfg().coin);
  private revenue = () => {
    const kwh = (this.s.watts * 24) / 1000;
    return this.coinId() === this.s.coin
      ? this.s.revenue
      : (this.s.nets[this.coinId()] ?? 0) + kwh * 0.22;
  };

  private rulesOff: number | null = null;

  call(cmd: string, args: Record<string, unknown>): unknown {
    const { s } = this;
    const c = this.cfg();
    const now = new Date();
    const price = gridPrice(c.energy, weekdayOf(now), now.getHours() * 60 + now.getMinutes())!;
    const kwh = (s.watts * 24) / 1000;
    switch (cmd) {
      case "get_config":
        return c;
      case "update_config":
        this.config = args.config as AppConfig;
        return this.config;
      case "mine_now":
        this.running = true;
        this.rulesOff = Date.now() + (args.minutes as number) * 60_000;
        return null;
      case "start_mining":
        this.running = true;
        return null;
      case "stop_mining":
      case "stop_for":
        this.running = false;
        this.rulesOff = null;
        s.held = null;
        return null;
      case "get_status": {
        const b = this.base("get_status", {}) as Status;
        const coin = this.coins.find((x) => x.id === this.coinId())!;
        const speed = this.running ? s.hash * (1 + wave(Date.now() / 9000, 0.01)) : null;
        return {
          ...b,
          state: this.running ? "running" : "stopped",
          held: this.running ? null : (s.held ?? null),
          startBlocker: null,
          rulesOffSecs: this.rulesOff && (this.rulesOff - Date.now()) / 1000,
          coin,
          autoCoin: c.coin === "AUTO",
          stats: speed
            ? {
                ...(b.stats as MinerStats),
                hashrate10s: speed,
                hashrate60s: speed,
                connected: true,
                accepted: 2210,
                rejected: 3,
              }
            : null,
          sessionSecs: this.running ? 5400 : 0,
          powerW: this.running ? s.watts : null,
          energyPrice: price,
          projection: {
            hashrate: s.hash,
            live: this.running,
            btcPerDay: this.revenue() / 78_000,
            valuePerDay: this.revenue(),
            energyCostPerDay: kwh * price,
            netPerDay: this.revenue() - kwh * price,
          },
          advice: { ...b.advice, device: coin.device, coin, gainPercent: 0 },
          minedBtc: s.mined[0][1] * (s.coin === "XMR" ? 0.004 : 2.4e-5),
          minedBtcConfirmed: poolSays() * s.mined[0][1] * (s.coin === "XMR" ? 0.004 : 2.4e-5),
          mined: s.mined.map(([id, amount]) => ({
            coin: id,
            amount,
            confirmed: poolSays() * amount,
            secs: 9e5,
          })),
          gpus: [{ hashrate: speed, expected: s.hash }],
        } satisfies Partial<Status> as Status;
      }
      case "get_stats": {
        const range = Number(args.rangeSecs);
        const to = args.to == null ? Math.floor(Date.now() / 1000) : Number(args.to);
        const from = to - range;
        const step = range / 60;
        // Averaged over ten-minute looks, so a bucket of a day knows how long it mined.
        const looks = Math.max(1, Math.round(step / 600));
        let [revenue, cost, energy] = [0, 0, 0];
        const series = Array.from({ length: 60 }, (_, i) => {
          const ts = from + i * step;
          let on = 0;
          for (let k = 0; k < looks; k++) {
            const at = ts + ((k + 0.5) * step) / looks;
            if (!minedAt(s, at)) continue;
            on++;
            const d = new Date(at * 1000);
            const p = gridPrice(c.energy, weekdayOf(d), d.getHours() * 60 + d.getMinutes()) ?? 0;
            const day = step / looks / 86_400;
            const v = s.revenue * (1 + wave(Math.floor(at / 86_400), 0.16)) * day;
            revenue += v;
            energy += kwh * day;
            cost += kwh * day * p;
          }
          const share = on / looks;
          const day = step / 86_400;
          return {
            ts: Math.floor(ts),
            hashrate: on ? s.hash * (1 + wave(i, 0.02)) : null,
            userXmr: 0,
            userBtc:
              (s.revenue * (1 + wave(Math.floor((ts + step / 2) / 86_400), 0.16)) * share * day) /
              78_000,
            energyWh: kwh * 1000 * share * day,
            tempC: on ? 61 : null,
          };
        }).filter((p) => p.hashrate != null);
        const b = this.base("get_stats", args) as StatsReport;
        return {
          ...b,
          from,
          to,
          series,
          earnings: {
            ...b.earnings,
            netBtc: revenue / 78_000,
            confirmedBtc: poolSays() * (revenue / 78_000),
            measuredBtc: poolSays() ? 0 : 0.93 * (revenue / 78_000),
            netValue: revenue,
            energyKwh: energy,
            energyCost: cost,
            netProfit: revenue - cost,
            miningSecs: series.length * step,
          },
        };
      }
      case "coin_options": {
        const all = this.base("coin_options", {}) as CoinOption[];
        const top = Object.entries(s.nets).sort((a, b) => b[1] - a[1])[0][0];
        return all.map((o) => {
          const net = s.nets[o.coin.id];
          const none = { autoRank: null, netPerDay: null, valuePerDay: null, hashrate: null };
          // Decred, Qubitcoin: this card could, with a wallet.
          if (!o.coin.host && s.nets.PRL != null)
            return { ...o, ...none, blocker: "own_wallet_required", requirements: [] };
          if (net == null)
            return {
              ...o,
              ...none,
              blocker: "no_gpu",
              requirements: [{ kind: "hardware", status: "missing", code: "no_gpu" }],
            };
          return {
            ...o,
            blocker: null,
            minerInstalled: true,
            autoRank: o.coin.id === top ? 0 : 1,
            hashrate: o.coin.id === s.coin ? s.hash : 48e6,
            netPerDay: net,
            valuePerDay: net + kwh * 0.22,
            requirements: o.requirements.map((r) =>
              r.kind === "hardware" ? { ...r, status: "ok", code: o.coin.device } : r,
            ),
          };
        });
      }
      case "discover":
        return mockDiscover(args, c, this.coins);
      case "payouts":
        return mockPayouts(c);
      default:
        return this.base(cmd, args);
    }
  }
}
