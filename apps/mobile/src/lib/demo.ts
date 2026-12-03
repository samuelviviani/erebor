// Demo mode: simulated devices answering the same `fleet_*` commands as the Rust
// controller, and each simulated computer answering the desktop pages' engine commands
// (`fleet_engine`). For App Store / Play reviewers (they have no computer to pair), tests
// and Expo Go. Nothing here talks to real hardware.
import type { AppConfig, AsicStatus, Coin, CoinOption, DeviceRow, FleetEvent, FleetHistory, Gpu, HardwareInfo, JobStatus, OpResult, RunState, StatsReport, Status, Telemetry } from "./api";
import { pairingCode } from "./format";

/** What a coin does on one machine at full power (value per day at today's price). */
interface Yield {
  hashrate: number;
  valuePerDay: number;
}

interface Sim {
  row: DeviceRow;
  /** Per-GPU base values at full power; empty for CPU-only machines and ASICs. */
  gpus: { name: string; powerW: number; tempC: number }[];
  /** Coins this machine can mine and what each yields; empty for ASICs. */
  yields: Record<string, Yield>;
  basePowerW: number;
  idlePowerW: number;
  cfg: AppConfig;
  state: RunState;
  startedAt: number;
  /** `stop_for`: mining comes back by itself at this time. */
  resumeAt: number | null;
  job: (JobStatus & { started: number; secs: number }) | null;
  /** ASICs only: what they mine and yield. */
  asic: Yield | null;
}

const now = () => Math.floor(Date.now() / 1000);
const ok = (supported = true, reason: string | null = null) => ({ supported, reason: supported ? null : reason });
const BTC_EUR = 88_000;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const coin = (id: string, name: string, algo: string, device: "cpu" | "gpu", miner: string, host: string | null, asic = false): Coin => ({
  id, name, algo, device, miner, host, port: 7000, minerFeePercent: 1, unmineableHost: null, asic,
});

/** The demo coin catalog (a slice of `coins::CATALOG`). */
const COINS: Coin[] = [
  coin("RVN", "Ravencoin", "kawpow", "gpu", "srbminer", "rvn.kryptex.network"),
  coin("ETC", "Ethereum Classic", "etchash", "gpu", "srbminer", "etc.kryptex.network"),
  coin("ERG", "Ergo", "autolykos2", "gpu", "lolminer", "erg.kryptex.network"),
  coin("FIRO", "Firo", "firopow", "gpu", "srbminer", null),
  coin("XMR", "Monero", "rx/0", "cpu", "xmrig", "xmr.kryptex.network"),
  coin("ZEPH", "Zephyr", "rx/0", "cpu", "xmrig", "zeph.kryptex.network"),
  coin("RTM", "Raptoreum", "ghostrider", "cpu", "xmrig", "rtm.kryptex.network"),
  coin("BTC", "Bitcoin", "sha256d", "gpu", "", null, true),
  coin("LTC", "Litecoin", "scrypt", "gpu", "", null, true),
];
const byId = (id: string) => COINS.find((c) => c.id === id)!;

function defaultConfig(coinId: string, price: number | null): AppConfig {
  return {
    coin: coinId,
    wallet: "krxDEMO0000",
    pool: { id: "kryptex", host: "", port: 7000, tls: false, worker: "" },
    autoExclude: [],
    coinWallets: {},
    performance: { preset: "performance", customThreadsPercent: 50, gpuPreset: "performance", customGpuPercent: 100, idleMinutes: null, gpuPowerLimitW: null },
    safety: { maxTempC: 85, stopOnOverheat: true, autoRestart: true },
    energy: {
      pricePerKwh: price,
      currency: "EUR",
      bands: [],
      heatingMonths: Array(12).fill(false),
      heatingCreditPercent: 0,
      stopIfUnprofitable: false,
      minProfitPerDay: 0,
      solar: { enabled: false, url: "", token: "", field: "", exportPositive: false, feedInPrice: 0 },
      thermostat: { enabled: false, url: "", token: "", field: "state", onBelowC: 20, offAboveC: 21 },
    },
    schedule: { enabled: false, startMinute: 22 * 60, endMinute: 7 * 60, days: Array(7).fill(true) },
    autoUpdateMiners: true,
    startOnLaunch: true,
    notify: { desktop: true, quiet: false, quietStart: 23 * 60, quietEnd: 7 * 60, monthlySummary: true },
    alerts: { hashrateDropPercent: 30, powerRisePercent: 50, rejectedPercent: 5, cooldownMinutes: 30 },
  };
}

function sim(p: Partial<DeviceRow> & Pick<DeviceRow, "id" | "name" | "kind">, s: Pick<Sim, "gpus" | "yields" | "basePowerW" | "idlePowerW"> & { coin?: string; price?: number | null; asic?: Yield }): Sim {
  const asic = p.kind === "asic";
  const price = s.price === undefined ? 0.22 : s.price;
  return {
    gpus: s.gpus,
    yields: s.yields,
    basePowerW: s.basePowerW,
    idlePowerW: s.idlePowerW,
    cfg: defaultConfig(s.coin ?? "AUTO", price),
    state: p.mining === "idle" ? "stopped" : "running",
    startedAt: now() - 3600 * 27,
    resumeAt: null,
    job: null,
    asic: s.asic ?? null,
    row: {
      address: "",
      conn: "online",
      mining: "mining",
      error: null,
      simulated: true,
      hardware: "",
      os: asic ? null : "Linux 6.8",
      version: asic ? "BMMiner 2.0.0" : "0.2.1",
      algo: null,
      coin: null,
      pool: null,
      hashrate: null,
      tempC: null,
      powerW: null,
      powerMeasured: true,
      revenueDay: null,
      costDay: null,
      netDay: null,
      energyPrice: price,
      maxTempC: asic ? 90 : 85,
      currency: "EUR",
      accepted: 1840,
      rejected: 6,
      lastSeen: now(),
      actions: {
        start: ok(!asic, "asic_no_stop_command"),
        stop: ok(!asic, "asic_no_stop_command"),
        restart: ok(),
        configure: ok(!asic, "asic_configure_via_pool"),
        remove: ok(),
        rename: ok(),
      },
      ...p,
    },
  };
}

function initial(): Sim[] {
  const rtx = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `RTX 3070 #${i + 1}`, powerW: 125, tempC: 61 + i * 2 }));
  return [
    sim(
      { id: "agent:rig", name: "Rig 4×3070", kind: "gpu_rig", hardware: "AMD Ryzen 5 5600 · 4× RTX 3070" },
      {
        gpus: rtx(4),
        yields: {
          RVN: { hashrate: 4 * 28.4e6, valuePerDay: 2.35 },
          ETC: { hashrate: 4 * 58e6, valuePerDay: 2.05 },
          ERG: { hashrate: 4 * 165e6, valuePerDay: 1.92 },
          FIRO: { hashrate: 4 * 24e6, valuePerDay: 2.21 },
          XMR: { hashrate: 7_500, valuePerDay: 0.39 },
        },
        basePowerW: 560,
        idlePowerW: 70,
        coin: "RVN",
        price: 0.12,
      },
    ),
    sim(
      { id: "agent:ws", name: "Workstation", kind: "remote_pc", hardware: "AMD Ryzen 9 7950X" },
      {
        gpus: [],
        yields: { XMR: { hashrate: 21_400, valuePerDay: 1.12 }, ZEPH: { hashrate: 21_100, valuePerDay: 1.04 }, RTM: { hashrate: 6_200, valuePerDay: 0.86 } },
        basePowerW: 185,
        idlePowerW: 45,
      },
    ),
    sim(
      { id: "agent:mini", name: "Mini PC", kind: "remote_pc", hardware: "Intel N100", mining: "idle" },
      { gpus: [], yields: { XMR: { hashrate: 1_900, valuePerDay: 0.1 }, ZEPH: { hashrate: 1_880, valuePerDay: 0.09 } }, basePowerW: 22, idlePowerW: 7 },
    ),
    sim(
      { id: "agent:garage", name: "Server garage", kind: "server", hardware: "Intel Xeon E-2236", conn: "unreachable", mining: "idle", error: "unreachable", lastSeen: now() - 3600 * 5 },
      { gpus: [], yields: { XMR: { hashrate: 9_000, valuePerDay: 0.47 } }, basePowerW: 110, idlePowerW: 35 },
    ),
    sim(
      { id: "asic:192.168.1.50:4028", name: "Antminer S19j Pro", kind: "asic", hardware: "Antminer S19j Pro", coin: "BTC", algo: "sha256d", pool: "btc.kryptex.network:7777", maxTempC: 90 },
      { gpus: [], yields: {}, basePowerW: 3050, idlePowerW: 3050, price: 0.08, asic: { hashrate: 104e12, valuePerDay: 6.4 } },
    ),
  ];
}

let sims = initial();
let events: FleetEvent[] = [];
let seq = 1;

function event(s: Sim | null, level: FleetEvent["level"], code: string, detail: string | null = null, ts = now()) {
  events.unshift({ id: seq++, ts, deviceId: s?.row.id ?? null, deviceName: s?.row.name ?? null, level, code, detail });
}

export function resetDemo() {
  sims = initial();
  events = [];
  seq = 1;
  const [rig, ws, , garage] = sims;
  event(ws, "info", "command_start", null, now() - 3600 * 27);
  event(garage, "warning", "device_offline", "unreachable", now() - 3600 * 5);
  event(rig, "warning", "temperature_high", "86 °C", now() - 3600 * 2);
  event(rig, "info", "device_reconnected", null, now() - 60 * 40);
}
resetDemo();

const jitter = (v: number, pct: number) => v * (1 + (Math.random() * 2 - 1) * pct);
const SHARES = { eco: 25, balanced: 50, performance: 100 } as const;
const share = (preset: AppConfig["performance"]["preset"], custom: number) => (preset === "custom" ? custom : SHARES[preset]) / 100;

/** The coin a computer mines: its choice, or the best paid one it can mine ("AUTO"). */
function mined(s: Sim): Coin | null {
  if (s.asic) return byId(s.row.coin ?? "BTC");
  const options = coinOptions(s).filter((o) => !o.blocker && !s.cfg.autoExclude.includes(o.coin.id));
  if (s.cfg.coin !== "AUTO") return byId(s.cfg.coin);
  return options.sort((a, b) => (b.valuePerDay ?? 0) - (a.valuePerDay ?? 0))[0]?.coin ?? null;
}

/** How a GPU behaves under a power limit: hashrate falls slower than power. */
function gpuAt(g: Sim["gpus"][number], limit: number | null, load: number) {
  const p = (limit == null ? g.powerW : Math.min(g.powerW, limit)) * (0.35 + 0.65 * load);
  const f = p / g.powerW;
  return { powerW: p, factor: f ** 0.45, tempC: g.tempC - (1 - f) * 18 };
}

/** Speed, draw and temperature right now, at the computer's settings. */
function physics(s: Sim) {
  const c = mined(s);
  const y = s.asic ?? (c ? s.yields[c.id] : undefined);
  const mining = s.state === "running" && y != null;
  if (s.asic) return { coin: c, y, mining: true, factor: 1, powerW: s.basePowerW, tempC: 78, gpus: [] };
  const gpuCoin = c?.device === "gpu";
  const p = s.cfg.performance;
  const load = gpuCoin ? share(p.gpuPreset, p.customGpuPercent) : share(p.preset, p.customThreadsPercent);
  if (!mining) return { coin: c, y, mining, factor: 0, powerW: s.idlePowerW, tempC: 41, gpus: s.gpus.map(() => null) };
  if (gpuCoin && s.gpus.length) {
    const g = s.gpus.map((x) => gpuAt(x, p.gpuPowerLimitW, load));
    return {
      coin: c,
      y,
      mining,
      factor: g.reduce((a, x) => a + x.factor, 0) / g.length,
      powerW: g.reduce((a, x) => a + x.powerW, 0) + 60,
      tempC: Math.max(...g.map((x) => x.tempC)),
      gpus: g,
    };
  }
  // CPU mining: hashrate follows the thread share, power a little less than linearly.
  return { coin: c, y, mining, factor: load, powerW: s.idlePowerW + (s.basePowerW - s.idlePowerW) * load ** 0.9, tempC: 48 + 30 * load, gpus: s.gpus.map(() => null) };
}

/** Jobs move on with time; a finished one leaves its result in the configuration. */
function tick(s: Sim) {
  if (s.resumeAt != null && now() >= s.resumeAt) {
    s.resumeAt = null;
    s.state = "running";
    s.startedAt = now();
  }
  const j = s.job;
  if (j && !j.done) {
    j.progress = Math.min(1, (now() - j.started) / j.secs);
    if (j.progress >= 1) {
      j.done = true;
      if (j.kind === "tune") {
        s.cfg.performance.gpuPowerLimitW = 105;
        j.value = 105;
        event(s, "info", "config_changed", "105 W");
      }
      if (j.kind === "benchmark") j.value = physics(s).y?.hashrate ?? null;
    }
  }
}

/** Recompute the live row from the simulation, with a little noise like real sensors. */
function live(s: Sim): DeviceRow {
  tick(s);
  const r = s.row;
  if (r.conn !== "online") return { ...r, hashrate: null, powerW: null, tempC: null, revenueDay: null, costDay: null, netDay: null };
  const x = physics(s);
  const h = x.mining && x.y ? jitter(x.y.hashrate * x.factor, 0.015) : null;
  const w = jitter(x.powerW, 0.01);
  const revenue = h == null || !x.y ? 0 : (h / x.y.hashrate) * x.y.valuePerDay;
  const price = s.asic ? r.energyPrice : s.cfg.energy.pricePerKwh;
  const cost = price == null ? null : (w / 1000) * 24 * price;
  return {
    ...r,
    mining: s.asic ? "mining" : x.mining ? "mining" : "idle",
    coin: x.coin?.id ?? null,
    algo: x.coin?.algo ?? null,
    pool: x.coin?.host ? `${x.coin.host}:${x.coin.port}` : r.pool,
    hashrate: h,
    powerW: w,
    tempC: jitter(x.tempC, 0.01),
    energyPrice: price,
    maxTempC: s.asic ? r.maxTempC : s.cfg.safety.maxTempC,
    revenueDay: revenue,
    costDay: cost,
    netDay: cost == null ? null : revenue - cost,
    lastSeen: now(),
  };
}

function overview(rows: DeviceRow[]) {
  const algos = new Map<string, { hashrate: number; devices: number }>();
  for (const d of rows)
    if (d.algo && d.hashrate != null) {
      const a = algos.get(d.algo) ?? { hashrate: 0, devices: 0 };
      algos.set(d.algo, { hashrate: a.hashrate + d.hashrate, devices: a.devices + 1 });
    }
  const sum = (k: "revenueDay" | "costDay") => rows.reduce((s, d) => s + (d[k] ?? 0), 0);
  return {
    total: rows.length,
    online: rows.filter((d) => d.conn === "online").length,
    offline: rows.filter((d) => d.conn !== "online").length,
    mining: rows.filter((d) => d.mining === "mining").length,
    powerW: rows.reduce((s, d) => s + (d.powerW ?? 0), 0),
    hashrate: [...algos].map(([algo, v]) => ({ algo, ...v })),
    money: [{ currency: "EUR", revenueDay: sum("revenueDay"), costDay: sum("costDay"), netDay: sum("revenueDay") - sum("costDay") }],
  };
}

function find(id: unknown): Sim {
  const s = sims.find((x) => x.row.id === id);
  if (!s) throw "device_not_found";
  return s;
}

function online(id: unknown): Sim {
  const s = find(id);
  if (s.row.conn !== "online") throw "device_offline";
  return s;
}

function telemetry(s: Sim): Telemetry {
  const st = status(s);
  return {
    hostname: s.row.name.toLowerCase().replace(/\W+/g, "-"),
    os: s.row.os ?? "",
    cpuModel: s.row.hardware.split(" · ")[0],
    cpuUsage: st.hardware.cpuUsage,
    gpus: st.hardware.gpus.map((g, i): Gpu => ({ ...g, hashrate: st.gpus[i]?.hashrate ?? null })),
    snapshot: {
      state: st.state,
      coin: st.coin.id,
      coinName: st.coin.name,
      algo: st.coin.algo,
      pool: st.stats?.pool ?? null,
      hashrate: st.stats?.hashrate10s ?? null,
      uptimeSecs: st.sessionSecs,
      cpuTempC: st.hardware.cpuTempC,
      powerW: st.powerW,
    },
  };
}

function coinOptions(s: Sim): CoinOption[] {
  return COINS.filter((c) => !c.asic).map((c) => {
    const y = s.yields[c.id];
    const hw = c.device === "gpu" && !s.gpus.length ? "no_gpu" : null;
    const pay = !c.host && !(s.cfg.coinWallets as Record<string, string>)[c.id] ? "own_wallet_required" : null;
    const blocker = hw ?? pay;
    return {
      coin: c,
      blocker,
      requirements: [
        { kind: "hardware", status: hw ? "missing" : "ok", code: hw ?? c.device },
        { kind: "miner", status: "ok", code: "miner_installed" },
        { kind: "payout", status: pay ? "missing" : "ok", code: pay ?? "main_payout" },
      ],
      minerInstalled: true,
      hashrate: y && !hw ? y.hashrate : null,
      btcPerDay: y && !hw ? y.valuePerDay / BTC_EUR : null,
      valuePerDay: y && !hw ? y.valuePerDay : null,
    };
  });
}

function status(s: Sim): Status {
  const r = live(s);
  const x = physics(s);
  const c = x.coin ?? COINS[4];
  const best = coinOptions(s).filter((o) => !o.blocker).sort((a, b) => (b.valuePerDay ?? 0) - (a.valuePerDay ?? 0))[0];
  const secs = x.mining ? now() - s.startedAt : 0;
  const value = x.y ? x.y.valuePerDay * (x.mining ? x.factor : 1) : null;
  const cost = r.costDay ?? null;
  return {
    state: s.state,
    error: null,
    stats: x.mining ? { hashrate10s: r.hashrate, hashrate60s: r.hashrate, accepted: r.accepted, rejected: r.rejected, pool: r.pool, pingMs: 38 } : null,
    sessionSecs: secs,
    hardware: {
      cpuUsage: x.mining && c.device === "cpu" ? Math.round(96 * x.factor) : 7,
      cpuTempC: s.gpus.length ? 52 : r.tempC,
      powerW: r.powerW,
      gpus: s.gpus.map((g, i) => {
        const gx = x.gpus[i];
        return {
          name: g.name,
          vendor: "nvidia",
          tempC: Math.round(jitter(gx ? gx.tempC : 38, 0.02)),
          utilPercent: gx ? 100 : 0,
          powerW: gx ? Math.round(jitter(gx.powerW, 0.02)) : 12,
          fanPercent: gx ? Math.round(40 + (gx.tempC - 50) * 2) : 0,
          powerLimitW: s.cfg.performance.gpuPowerLimitW ?? g.powerW,
          powerStockW: 220,
        };
      }),
    },
    powerW: r.powerW,
    market: { btc: { eur: BTC_EUR, usd: BTC_EUR * 1.08 } },
    job: s.job ? { kind: s.job.kind, progress: s.job.progress, done: s.job.done, error: s.job.error, value: s.job.value } : null,
    startBlocker: null,
    coin: c,
    autoCoin: s.cfg.coin === "AUTO",
    projection: x.y
      ? { hashrate: x.y.hashrate * (x.mining ? x.factor : 1), live: x.mining, btcPerDay: (value ?? 0) / BTC_EUR, valuePerDay: value, energyCostPerDay: cost, netPerDay: value != null && cost != null ? value - cost : null }
      : null,
    minedBtc: 0.000184 + secs * 2e-11,
    advice: { coin: best?.coin ?? null, btcPerDay: best?.btcPerDay ?? null, currentBtcPerDay: value != null ? value / BTC_EUR : null },
    held: null,
    energyPrice: s.cfg.energy.pricePerKwh,
    gpus: x.gpus.map((gx) => ({
      hashrate: gx && x.y ? jitter((x.y.hashrate / s.gpus.length) * gx.factor, 0.02) : null,
      expected: x.y && c.device === "gpu" ? x.y.hashrate / s.gpus.length : null,
    })),
    resumeInSecs: s.resumeAt != null ? Math.max(0, s.resumeAt - now()) : null,
  };
}

/** Smooth made-up history ending at the live values; one bucket per 15 min (1 day) or hour. */
function history(s: Sim, rangeSecs: number): FleetHistory {
  const bucketSecs = rangeSecs > 86400 ? 3600 : 900;
  const n = Math.floor(rangeSecs / bucketSecs);
  const end = Math.floor(now() / bucketSecs) * bucketSecs;
  const r = live(s);
  const x = physics(s);
  const full = x.y?.hashrate ?? 0;
  const points: FleetHistory["points"] = [];
  const hash: { ts: number; hashrate: number }[] = [];
  for (let i = n; i >= 0; i--) {
    const ts = end - i * bucketSecs;
    const wave = Math.sin(ts / 7200 + s.row.id.length) * 0.03 + Math.sin(ts / 40000) * 0.02;
    // A dip in the night, so the chart has something to show.
    const dip = 1 - 0.45 * Math.exp(-(((i - n * 0.35) / Math.max(2, n / 30)) ** 2));
    const base = r.powerW ?? s.basePowerW;
    points.push({
      ts,
      powerW: base * (1 + wave) * (0.25 + 0.75 * dip),
      tempMax: (r.tempC ?? 60) * (1 + wave / 2) - (1 - dip) * 18,
      revenueDay: r.revenueDay == null ? null : r.revenueDay * (1 + wave) * dip,
      costDay: r.costDay == null ? null : r.costDay * (1 + wave) * (0.25 + 0.75 * dip),
    });
    if (full > 0) hash.push({ ts, hashrate: full * (1 + wave) * dip });
  }
  return { bucketSecs, points, hashrate: r.algo ? { [r.algo]: hash } : {} };
}

/** Every device together: power and money added up, hashrate per algorithm. */
function fleetHistory(rangeSecs: number): FleetHistory {
  const all = sims.filter((s) => s.row.conn === "online").map((s) => history(s, rangeSecs));
  const points = all[0]?.points.map((p, i) => {
    const add = (k: "powerW" | "revenueDay" | "costDay") => all.reduce((a, h) => a + (h.points[i]?.[k] ?? 0), 0);
    return { ts: p.ts, powerW: add("powerW"), tempMax: Math.max(...all.map((h) => h.points[i]?.tempMax ?? 0)), revenueDay: add("revenueDay"), costDay: add("costDay") };
  }) ?? [];
  const hashrate: FleetHistory["hashrate"] = {};
  for (const h of all) for (const [algo, pts] of Object.entries(h.hashrate)) hashrate[algo] = (hashrate[algo] ?? pts.map((p) => ({ ...p, hashrate: 0 }))).map((p, i) => ({ ts: p.ts, hashrate: p.hashrate + (pts[i]?.hashrate ?? 0) }));
  return { bucketSecs: all[0]?.bucketSecs ?? 900, points, hashrate };
}

function stats(s: Sim, range: number, end?: number): StatsReport {
  const to = end ?? now();
  const x = physics(s);
  const y = x.y ?? { hashrate: 0, valuePerDay: 0 };
  const days = range / 86400;
  // Mines about 90% of the time, a little less in older months.
  const uptime = Math.min(0.92, 0.6 + ((to - s.startedAt) / 86400 > 30 ? 0.2 : 0.32));
  const value = y.valuePerDay * days * uptime;
  const kwh = ((s.basePowerW * uptime + s.idlePowerW * (1 - uptime)) / 1000) * 24 * days;
  const price = s.cfg.energy.pricePerKwh;
  const series = Array.from({ length: 48 }, (_, i) => ({
    ts: to - range + (i * range) / 48,
    hashrate: y.hashrate * (0.94 + 0.05 * Math.sin(i / 4)),
    userBtc: value / BTC_EUR / 48,
    energyWh: (kwh * 1000) / 48,
    tempC: 62 + 4 * Math.sin(i / 6),
  }));
  return {
    from: to - range,
    to,
    hash: { avg: y.hashrate * 0.96, max: y.hashrate * 1.03, accepted: Math.round(1200 * days), rejected: Math.round(4 * days) },
    earnings: {
      miningSecs: range * uptime,
      netBtc: value / BTC_EUR,
      netValue: value,
      energyKwh: kwh,
      energySource: "measured",
      energyCost: price == null ? null : kwh * price,
      netProfit: price == null ? null : value - kwh * price,
      complete: true,
    },
    series,
    sessions: [
      { id: 3, started: s.startedAt, ended: s.state === "running" ? null : now() - 600, endReason: s.state === "running" ? null : "user", miner: x.coin?.miner ?? "xmrig", pool: s.row.pool ?? "" },
      { id: 2, started: s.startedAt - 86400 * 2, ended: s.startedAt - 120, endReason: "coin_switch", miner: x.coin?.miner ?? "xmrig", pool: s.row.pool ?? "" },
      { id: 1, started: s.startedAt - 86400 * 5, ended: s.startedAt - 86400 * 2 - 300, endReason: "config_changed", miner: x.coin?.miner ?? "xmrig", pool: s.row.pool ?? "" },
    ],
  };
}

function logs(s: Sim): string[] {
  const x = physics(s);
  const t = (ago: number) => new Date((now() - ago) * 1000).toISOString().slice(11, 19);
  if (!x.mining) return [`[${t(600)}] miner stopped by user`];
  const c = x.coin!;
  return [
    `[${t(3600)}] ${c.miner} started · ${c.name} (${c.algo})`,
    `[${t(3598)}] use pool ${c.host}:${c.port}`,
    `[${t(3590)}] new job from ${c.host} diff 48.2K algo ${c.algo}`,
    ...Array.from({ length: 12 }, (_, i) => `[${t(300 - i * 25)}] accepted (${1820 + i}/6) diff 48.2K (${30 + (i % 5) * 4} ms)`),
    `[${t(10)}] speed 10s/60s/15m ${(x.y!.hashrate * x.factor).toFixed(0)} H/s`,
  ];
}

function setConfig(s: Sim, c: AppConfig) {
  const w = c.performance.gpuPowerLimitW;
  // Same ranges the engine accepts (AppConfig::validate).
  if (w != null && (w < 30 || w > 1000)) throw "performance.gpuPowerLimitW: 30..1000";
  if (c.safety.maxTempC < 60 || c.safety.maxTempC > 95) throw "safety.maxTempC: 60..95";
  if (c.energy.pricePerKwh != null && (c.energy.pricePerKwh < 0 || c.energy.pricePerKwh > 10)) throw "energy.pricePerKwh: 0..10";
  if (c.coin !== s.cfg.coin) event(s, "info", "config_changed", c.coin);
  s.cfg = clone(c);
}

/** Cores, threads and memory (GB) of the simulated processors. */
const CPUS: Record<string, [number, number, number]> = {
  "AMD Ryzen 5 5600": [6, 12, 32],
  "AMD Ryzen 9 7950X": [16, 32, 64],
  "Intel N100": [4, 4, 16],
  "Intel Xeon E-2236": [6, 12, 32],
  "Intel Core i7-12700": [12, 20, 32],
};

function hardwareInfo(s: Sim): HardwareInfo {
  const cpuBrand = s.row.hardware.split(" · ")[0];
  const [cores, threads, gb] = CPUS[cpuBrand] ?? [8, 16, 32];
  return {
    cpuBrand,
    physicalCores: cores,
    logicalThreads: threads,
    arch: "x86_64",
    ramTotalBytes: gb * 1024 ** 3,
    osName: "Ubuntu",
    osVersion: "24.04",
    gpus: s.gpus.map(() => ({ name: "NVIDIA GeForce RTX 3070", vendor: "NVIDIA", driver: "550.54", vramMb: 8192, source: "nvml" })),
    temperatureSupported: true,
    powerSupported: true,
    gpuMiningSupported: s.gpus.length > 0,
  };
}

function engine(s: Sim, cmd: string, a: Record<string, unknown>): unknown {
  const start = () => {
    s.state = "running";
    s.startedAt = now();
    s.resumeAt = null;
  };
  const job = (kind: JobStatus["kind"], secs: number) => {
    if (s.job && !s.job.done) throw "job_running";
    s.job = { kind, progress: 0, done: false, error: null, value: null, started: now(), secs };
  };
  switch (cmd) {
    case "get_status":
      return status(s);
    case "detect_hardware":
      return hardwareInfo(s);
    case "get_config":
      return clone(s.cfg);
    case "update_config":
      setConfig(s, a.config as AppConfig);
      return clone(s.cfg);
    case "coin_options":
      return coinOptions(s);
    case "start_mining":
      start();
      event(s, "info", "command_start");
      return null;
    case "stop_mining":
      s.state = "stopped";
      s.resumeAt = null;
      event(s, "info", "command_stop");
      return null;
    case "pause_mining":
      s.state = "paused";
      return null;
    case "resume_mining":
      start();
      return null;
    case "stop_for":
      s.state = "stopped";
      s.resumeAt = now() + Number(a.minutes) * 60;
      event(s, "info", "command_stop");
      return null;
    case "tune_power":
      if (s.state !== "running" || physics(s).coin?.device !== "gpu") throw "tune_needs_gpu_mining";
      job("tune", 8);
      return null;
    case "run_benchmark":
      job("benchmark", 6);
      return null;
    case "install_miner":
      job("install", 4);
      return null;
    case "cancel_job":
      if (s.job) Object.assign(s.job, { done: true, error: "cancelled" });
      return null;
    case "get_stats":
      return stats(s, Number(a.rangeSecs), a.to == null ? undefined : Number(a.to));
    case "get_logs":
      return logs(s);
    case "validate_wallet":
      if (!/^(krx[0-9A-Z]{4,}|bc1[02-9ac-hj-np-z]{20,}|[48][0-9AB][1-9A-HJ-NP-Za-km-z]{93})$/.test(String(a.address ?? "").trim())) throw { code: "invalid_encoding" };
      return { network: "mainnet", kind: String(a.address).startsWith("krx") ? "kryptex" : String(a.address).startsWith("bc1") ? "bitcoin" : "standard" };
    case "test_notify":
      return null;
    default:
      throw "not_allowed_remotely";
  }
}

function asic(s: Sim): AsicStatus {
  const r = live(s);
  return {
    model: s.row.hardware,
    firmware: "2024-01-15",
    hashrate: r.hashrate,
    hashrateAvg: s.asic!.hashrate,
    hardwareErrors: 12,
    uptimeSecs: now() - s.startedAt,
    boards: [0, 1, 2].map((i) => ({ index: i, hashrate: (r.hashrate ?? 0) / 3, tempC: 62 + i * 2, chipTempC: 76 + i * 3, chips: 126 })),
    fansRpm: [5640, 5700, 5580, 5620],
    pools: [
      { index: 0, url: `stratum+tcp://${s.row.pool}`, user: "krxDEMO.s19", status: "Alive", active: true, accepted: 18402, rejected: 21 },
      { index: 1, url: "stratum+tcp://btc.backup.example:3333", user: "krxDEMO.s19", status: "Alive", active: false, accepted: 0, rejected: 0 },
    ],
  };
}

export async function demoCall(cmd: string, a: Record<string, unknown>): Promise<unknown> {
  // A little latency, like a real connection, so loading states get exercised.
  await new Promise((r) => setTimeout(r, process.env.NODE_ENV === "test" ? 0 : 250));
  switch (cmd) {
    case "fleet_list": {
      const rows = sims.map(live);
      return { overview: overview(rows), devices: rows, identity: "DEMO:0000:0000:0000" };
    }
    case "fleet_refresh":
      return null;
    case "fleet_add_agent": {
      if (!pairingCode(String(a.code ?? ""))) throw "pairing_code_invalid";
      const s = sim(
        { id: `agent:new${seq}`, name: `PC ${sims.length + 1}`, kind: "remote_pc", hardware: "Intel Core i7-12700", mining: "idle" },
        { gpus: [], yields: { XMR: { hashrate: 9_800, valuePerDay: 0.5 } }, basePowerW: 95, idlePowerW: 30 },
      );
      sims.push(s);
      event(s, "info", "device_added");
      return live(s);
    }
    case "fleet_remove": {
      const s = find(a.id);
      sims = sims.filter((x) => x !== s);
      event(null, "info", "device_removed", s.row.name);
      return null;
    }
    case "fleet_rename": {
      const name = String(a.name ?? "").trim().slice(0, 64);
      if (!name) throw "bad_argument:name";
      find(a.id).row.name = name;
      return null;
    }
    case "fleet_set_price": {
      const s = find(a.id);
      if (!s.asic) throw "price_in_computer_energy";
      s.row.energyPrice = a.price == null ? null : Number(a.price);
      return null;
    }
    case "fleet_mining": {
      const action = a.action as "start" | "stop" | "restart";
      return (a.ids as string[]).map((id): OpResult => {
        const s = find(id);
        const cap = s.row.actions[action];
        const error = s.row.conn !== "online" ? "device_offline" : cap.supported ? null : cap.reason;
        if (!error) {
          s.state = action === "stop" ? "stopped" : "running";
          s.resumeAt = null;
          if (action !== "stop") s.startedAt = now();
          event(s, "info", `command_${action}`);
        }
        return { id, name: s.row.name, state: error ? "failed" : "completed", error };
      });
    }
    case "fleet_push":
      return [];
    case "fleet_query": {
      const s = online(a.id);
      if (a.cmd === "asic" && s.asic) return asic(s);
      if (a.cmd === "telemetry" && !s.asic) return telemetry(s);
      throw "unknown_command";
    }
    case "fleet_history":
      return a.id == null ? fleetHistory(Number(a.rangeSecs)) : history(find(a.id), Number(a.rangeSecs));
    case "fleet_events":
      return events.filter((e) => e.id > Number(a.sinceId ?? 0)).slice(0, Number(a.limit ?? 200));
    case "fleet_config": {
      const s = online(a.id);
      if (s.asic) throw "asic_configure_via_pool";
      return clone(s.cfg);
    }
    case "fleet_set_config": {
      const s = online(a.id);
      setConfig(s, a.config as AppConfig);
      event(s, "info", "config_changed");
      return null;
    }
    case "fleet_engine": {
      const s = online(a.id);
      if (s.asic) throw "unsupported_for_asic";
      return engine(s, String(a.cmd), (a.args ?? {}) as Record<string, unknown>);
    }
    default:
      throw "unknown_command";
  }
}
