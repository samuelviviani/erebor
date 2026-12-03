// Demo mode: simulated devices answering the same `fleet_*` commands as the Rust
// controller. For App Store / Play reviewers (they have no computer to pair), tests and
// Expo Go. Nothing here talks to real hardware.
import type { AppConfig, DeviceRow, FleetEvent, FleetHistory, Gpu, OpResult, Telemetry } from "./api";
import { pairingCode } from "./format";

interface Sim {
  row: DeviceRow;
  /** Per-GPU base values at full power; empty for CPU-only machines and ASICs. */
  gpus: { name: string; hashrate: number; powerW: number; tempC: number }[];
  baseHashrate: number;
  basePowerW: number;
  idlePowerW: number;
  /** Revenue per hash per day at today's price, so a lower hashrate earns less. */
  revenuePerHash: number;
  powerLimitW: number | null;
  startedAt: number;
}

const now = () => Math.floor(Date.now() / 1000);
const ok = (supported = true, reason: string | null = null) => ({ supported, reason: supported ? null : reason });

function sim(p: Partial<DeviceRow> & Pick<DeviceRow, "id" | "name" | "kind">, s: Omit<Sim, "row" | "powerLimitW" | "startedAt">): Sim {
  const asic = p.kind === "asic";
  return {
    ...s,
    powerLimitW: null,
    startedAt: now() - 3600 * 27,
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
      energyPrice: 0.22,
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
  const rtx = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `RTX 3070 #${i + 1}`, hashrate: 28.4e6, powerW: 125, tempC: 61 + i * 2 }));
  return [
    sim(
      { id: "agent:rig", name: "Rig 4×3070", kind: "gpu_rig", hardware: "AMD Ryzen 5 5600 · 4× RTX 3070", coin: "RVN", algo: "kawpow", pool: "rvn.kryptex.network:7031", energyPrice: 0.12 },
      { gpus: rtx(4), baseHashrate: 4 * 28.4e6, basePowerW: 560, idlePowerW: 70, revenuePerHash: 2.35 / 113.6e6 },
    ),
    sim(
      { id: "agent:ws", name: "Workstation", kind: "remote_pc", hardware: "AMD Ryzen 9 7950X", coin: "XMR", algo: "rx/0", pool: "xmr.kryptex.network:7029" },
      { gpus: [], baseHashrate: 21_400, basePowerW: 185, idlePowerW: 45, revenuePerHash: 1.12 / 21_400 },
    ),
    sim({ id: "agent:mini", name: "Mini PC", kind: "remote_pc", hardware: "Intel N100", mining: "idle" }, { gpus: [], baseHashrate: 1_900, basePowerW: 22, idlePowerW: 7, revenuePerHash: 0.1 / 1_900 }),
    sim(
      { id: "agent:garage", name: "Server garage", kind: "server", hardware: "Intel Xeon E-2236", conn: "unreachable", mining: "idle", error: "unreachable", lastSeen: now() - 3600 * 5 },
      { gpus: [], baseHashrate: 0, basePowerW: 0, idlePowerW: 0, revenuePerHash: 0 },
    ),
    sim(
      { id: "asic:192.168.1.50:4028", name: "Antminer S19j Pro", kind: "asic", hardware: "Antminer S19j Pro", coin: "BTC", algo: "sha256d", pool: "btc.kryptex.network:7777", energyPrice: 0.08, maxTempC: 90 },
      { gpus: [], baseHashrate: 104e12, basePowerW: 3050, idlePowerW: 3050, revenuePerHash: 6.4 / 104e12 },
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

/** How a GPU behaves under a power limit: hashrate falls slower than power. */
function gpuAt(g: Sim["gpus"][number], limit: number | null) {
  const p = limit == null ? g.powerW : Math.min(g.powerW, limit);
  const f = p / g.powerW;
  return { powerW: p, hashrate: g.hashrate * f ** 0.45, tempC: g.tempC - (1 - f) * 18 };
}

/** Recompute the live row from the simulation, with a little noise like real sensors. */
function live(s: Sim): DeviceRow {
  const r = s.row;
  if (r.conn !== "online") return { ...r, hashrate: null, powerW: null, tempC: null, revenueDay: null, costDay: null, netDay: null };
  const mining = r.mining === "mining";
  let hash = s.baseHashrate;
  let power = s.basePowerW;
  let tempC = r.kind === "asic" ? 78 : 58;
  if (s.gpus.length) {
    const g = s.gpus.map((x) => gpuAt(x, s.powerLimitW));
    hash = g.reduce((a, x) => a + x.hashrate, 0);
    power = g.reduce((a, x) => a + x.powerW, 0) + 60;
    tempC = Math.max(...g.map((x) => x.tempC));
  }
  if (!mining) {
    hash = 0;
    power = s.idlePowerW;
    tempC = 41;
  }
  const h = mining ? jitter(hash, 0.015) : null;
  const w = jitter(power, 0.01);
  const revenue = h == null ? 0 : h * s.revenuePerHash;
  const cost = r.energyPrice == null ? null : (w / 1000) * 24 * r.energyPrice;
  return {
    ...r,
    hashrate: h,
    powerW: w,
    tempC: jitter(tempC, 0.01),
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

function telemetry(s: Sim): Telemetry {
  if (s.row.conn !== "online") throw "device_offline";
  const r = live(s);
  const mining = r.mining === "mining";
  const gpus: Gpu[] = s.gpus.map((g) => {
    const x = gpuAt(g, s.powerLimitW);
    return {
      name: g.name,
      vendor: "nvidia",
      tempC: Math.round(jitter(mining ? x.tempC : 38, 0.02)),
      fanPercent: mining ? Math.round(40 + (x.tempC - 50) * 2) : 0,
      powerW: mining ? Math.round(jitter(x.powerW, 0.02)) : 12,
      utilPercent: mining ? 100 : 0,
      hashrate: mining ? jitter(x.hashrate, 0.02) : null,
    };
  });
  return {
    hostname: s.row.name.toLowerCase().replace(/\W+/g, "-"),
    os: s.row.os ?? "",
    cpuModel: s.row.hardware.split(" · ")[0],
    cpuUsage: mining && !s.gpus.length ? 96 : 8,
    gpus,
    snapshot: {
      state: mining ? "running" : "stopped",
      coin: r.coin ?? "",
      coinName: r.coin ?? "",
      algo: r.algo ?? "",
      pool: r.pool,
      hashrate: r.hashrate,
      uptimeSecs: mining ? now() - s.startedAt : 0,
      cpuTempC: s.gpus.length ? 52 : r.tempC,
      powerW: r.powerW,
    },
  };
}

/** Smooth made-up history ending at the live values; one bucket per 15 min (1 day) or hour. */
function history(s: Sim, rangeSecs: number): FleetHistory {
  const bucketSecs = rangeSecs > 86400 ? 3600 : 900;
  const n = Math.floor(rangeSecs / bucketSecs);
  const end = Math.floor(now() / bucketSecs) * bucketSecs;
  const r = live(s);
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
      revenueDay: r.revenueDay,
      costDay: r.costDay,
    });
    if (s.baseHashrate > 0) hash.push({ ts, hashrate: s.baseHashrate * (1 + wave) * dip });
  }
  return { bucketSecs, points, hashrate: r.algo ? { [r.algo]: hash } : {} };
}

function config(s: Sim): AppConfig {
  return {
    performance: { gpuPowerLimitW: s.powerLimitW },
    energy: { pricePerKwh: s.row.energyPrice, currency: s.row.currency },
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
        { id: `agent:new${seq}`, name: `PC ${sims.length + 1}`, kind: "remote_pc", hardware: "Intel Core i7-12700", coin: "XMR", algo: "rx/0", mining: "idle" },
        { gpus: [], baseHashrate: 9_800, basePowerW: 95, idlePowerW: 30, revenuePerHash: 0.5 / 9_800 },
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
    case "fleet_mining": {
      const action = a.action as "start" | "stop" | "restart";
      return (a.ids as string[]).map((id): OpResult => {
        const s = find(id);
        const cap = s.row.actions[action];
        const error = s.row.conn !== "online" ? "device_offline" : cap.supported ? null : cap.reason;
        if (!error) {
          s.row.mining = action === "stop" ? "idle" : "mining";
          if (action !== "stop") s.startedAt = now();
          event(s, "info", `command_${action}`);
        }
        return { id, name: s.row.name, state: error ? "failed" : "completed", error };
      });
    }
    case "fleet_push":
      return [];
    case "fleet_query":
      if (a.cmd !== "telemetry") throw "unknown_command";
      return telemetry(find(a.id));
    case "fleet_history":
      return history(find(a.id), Number(a.rangeSecs));
    case "fleet_events":
      return events.filter((e) => e.id > Number(a.sinceId ?? 0)).slice(0, Number(a.limit ?? 200));
    case "fleet_config": {
      const s = find(a.id);
      if (s.row.conn !== "online") throw "device_offline";
      return config(s);
    }
    case "fleet_set_config": {
      const s = find(a.id);
      const c = a.config as AppConfig;
      const w = c.performance.gpuPowerLimitW;
      // Same range the engine accepts (AppConfig::validate).
      if (w != null && (w < 30 || w > 1000)) throw "performance.gpuPowerLimitW: 30..1000";
      s.powerLimitW = w;
      s.row.energyPrice = c.energy.pricePerKwh;
      event(s, "info", "config_changed");
      return null;
    }
    default:
      throw "unknown_command";
  }
}
