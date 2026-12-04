// `?demo&farm`: a small-to-medium farm as its operator would see it — three halls of ASICs in
// racks, a GPU room, an industrial electricity price and the usual handful of problems (a rack
// running hot, a dead hashboard, machines offline, high rejects, a crashed rig). Deterministic:
// the same devices and figures on every load, so screenshots match.
//
// Revenue: BTC hashprice from the S21 Pro figure in mockFleet.ts (€5.12/day for 234 TH/s,
// 3 Dec 2026), i.e. ≈ €0.0219 per TH/s per day. Scrypt and KawPow figures are illustrative.
// At €0.035/kWh the S19j Pros lose money: the case for curtailment, on purpose.
import type { AsicStatus, DeviceGroup, DeviceRow, FleetEvent, FleetHistory } from "../lib/api";
import { cap, row } from "./mockFleet";

const HASHPRICE = 5.12 / 234e12; // € per H/s per day, SHA-256d
const PRICE = 0.035; // € per kWh, the farm's contract

interface Model {
  hardware: string;
  vendor: AsicStatus["vendor"];
  algo: string;
  coin: string;
  hashrate: number;
  powerW: number;
  revenueDay?: number; // non-SHA-256d: illustrative
  boards: number;
  fans: number;
}
const M: Record<string, Model> = {
  s21pro: {
    hardware: "Antminer S21 Pro",
    vendor: "antminer",
    algo: "sha256d",
    coin: "BTC",
    hashrate: 234e12,
    powerW: 3510,
    boards: 3,
    fans: 4,
  },
  s21: {
    hardware: "Antminer S21",
    vendor: "antminer",
    algo: "sha256d",
    coin: "BTC",
    hashrate: 200e12,
    powerW: 3500,
    boards: 3,
    fans: 4,
  },
  s19xp: {
    hardware: "Antminer S19 XP",
    vendor: "antminer",
    algo: "sha256d",
    coin: "BTC",
    hashrate: 141e12,
    powerW: 3010,
    boards: 3,
    fans: 4,
  },
  s19jpro: {
    hardware: "Antminer S19j Pro",
    vendor: "antminer",
    algo: "sha256d",
    coin: "BTC",
    hashrate: 104e12,
    powerW: 3068,
    boards: 3,
    fans: 4,
  },
  m50s: {
    hardware: "WhatsMiner M50S",
    vendor: "whatsminer",
    algo: "sha256d",
    coin: "BTC",
    hashrate: 126e12,
    powerW: 3276,
    boards: 3,
    fans: 2,
  },
  l7: {
    hardware: "Antminer L7",
    vendor: "antminer",
    algo: "scrypt",
    coin: "LTC",
    hashrate: 9.5e9,
    powerW: 3425,
    revenueDay: 4.6,
    boards: 3,
    fans: 4,
  },
};

const POOL: Record<string, { url: string; user: string }> = {
  sha256d: { url: "stratum+tcp://btc.viabtc.io:3333", user: "northfarm" },
  scrypt: { url: "stratum+tcp://ltc.viabtc.io:3333", user: "northfarm" },
};

/** 0..1, stable per device. */
const jitter = (i: number, salt = 0) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

// Hall → racks of 12, each rack one model. Names are hall-rack-slot, like the stickers.
const HALLS: { hall: string; group: number; racks: string[] }[] = [
  {
    hall: "A",
    group: 1,
    racks: ["s21pro", "s21pro", "s21", "s21", "s21", "s19xp", "s19xp", "s19xp"],
  },
  { hall: "B", group: 2, racks: ["s19jpro", "s19jpro", "s19jpro", "m50s", "m50s"] },
  { hall: "C", group: 3, racks: ["l7"] },
];

const GROUPS: DeviceGroup[] = [
  { id: 1, name: "Hall A · S21 / S19 XP", energyPrice: PRICE },
  { id: 2, name: "Hall B · S19j Pro / M50S", energyPrice: PRICE },
  { id: 3, name: "Hall C · Scrypt", energyPrice: PRICE },
  { id: 4, name: "GPU room", energyPrice: PRICE },
];

/** What is wrong with a few machines, by name. */
const FAULTS: Record<string, "offline" | "hot" | "board" | "rejects"> = {
  "A-R05-04": "offline",
  "B-R02-11": "offline",
  "B-R04-03": "offline",
  "A-R07-09": "hot",
  "A-R07-10": "hot",
  "A-R07-11": "hot",
  "A-R02-05": "board",
  "B-R03-06": "rejects",
};

const asicModel = new Map<string, Model>();

export function farmDevices(): DeviceRow[] {
  const now = Math.floor(Date.now() / 1000);
  const out: DeviceRow[] = [
    row({
      id: "local",
      name: "Control PC",
      kind: "local_pc",
      simulated: false,
      hardware: "Mac mini",
      os: "macOS 15",
      powerW: null,
      tempC: 41,
    }),
  ];
  let i = 0;
  for (const { hall, group, racks } of HALLS)
    racks.forEach((key, r) => {
      const m = M[key];
      for (let slot = 1; slot <= 12; slot++, i++) {
        const name = `${hall}-R${String(r + 1).padStart(2, "0")}-${String(slot).padStart(2, "0")}`;
        const host = `10.10.${group}.${r * 12 + slot + 10}`;
        const id = `asic:${host}:4028`;
        asicModel.set(id, m);
        const fault = FAULTS[name];
        const off = fault === "offline";
        const hashrate = off
          ? null
          : m.hashrate * (fault === "board" ? 2 / 3 : 0.97 + jitter(i) * 0.05);
        const powerW = off
          ? null
          : Math.round(m.powerW * (fault === "board" ? 0.72 : 0.98 + jitter(i, 1) * 0.04));
        const revenueDay =
          hashrate == null
            ? null
            : m.revenueDay != null
              ? (m.revenueDay * hashrate) / m.hashrate
              : hashrate * HASHPRICE;
        const costDay = powerW == null ? null : (powerW / 1000) * 24 * PRICE;
        const accepted = 15000 + Math.round(jitter(i, 2) * 9000);
        const whats = m.vendor === "whatsminer";
        out.push(
          row({
            id,
            name,
            kind: "asic",
            simulated: false,
            address: `${host}:4028`,
            group,
            tags: [`rack ${hall}-R${String(r + 1).padStart(2, "0")}`, m.hardware.split(" ").pop()!],
            conn: off ? "offline" : "online",
            error: off ? "unreachable" : null,
            mining: off ? "idle" : "mining",
            hardware: m.hardware,
            version: whats ? "btminer API 2.0.5" : "BMMiner 2.0.0",
            algo: m.algo,
            coin: m.coin,
            pool: POOL[m.algo].url,
            hashrate,
            tempC: off
              ? null
              : fault === "hot"
                ? 91 + Math.round(jitter(i) * 4)
                : 62 + Math.round(jitter(i, 3) * 12),
            powerW,
            powerMeasured: !off,
            revenueDay,
            costDay,
            netDay: revenueDay != null && costDay != null ? revenueDay - costDay : null,
            energyPrice: PRICE,
            priceFrom: "group",
            accepted,
            rejected: Math.round(
              accepted * (fault === "rejects" ? 0.064 : 0.002 + jitter(i, 4) * 0.004),
            ),
            lastSeen: off ? now - 3600 * (2 + Math.round(jitter(i) * 20)) : now,
            actions: {
              start: cap(false, "asic_no_stop_command"),
              stop: cap(false, "asic_no_stop_command"),
              restart: whats ? cap(false, "whatsminer_write_api_not_implemented") : cap(true),
              configure: cap(false, "asic_configure_via_pool"),
              setPool: whats ? cap(false, "whatsminer_write_api_not_implemented") : cap(true),
              remove: cap(true),
              rename: cap(true),
            },
          }),
        );
      }
    });
  for (let n = 1; n <= 6; n++, i++) {
    const crashed = n === 4;
    const hashrate = crashed ? null : 6 * 44e6 * (0.96 + jitter(i) * 0.06);
    const powerW = crashed ? 180 : Math.round(1150 * (0.97 + jitter(i, 1) * 0.05));
    const revenueDay = hashrate == null ? null : (1.9 * hashrate) / (6 * 44e6);
    const costDay = (powerW / 1000) * 24 * PRICE;
    out.push(
      row({
        id: `agent:gpu-${n}`,
        name: `GPU-${String(n).padStart(2, "0")}`,
        kind: "gpu_rig",
        simulated: false,
        address: `10.10.4.${20 + n}`,
        group: 4,
        tags: ["6× RTX 3070"],
        mining: crashed ? "error" : "mining",
        error: crashed ? "miner_crashed" : null,
        hardware: "6× NVIDIA RTX 3070",
        os: "Ubuntu 24.04",
        version: "0.2.1",
        algo: "kawpow",
        coin: "RVN",
        pool: "stratum+tcp://rvn.2miners.com:6060",
        hashrate,
        tempC: 58 + Math.round(jitter(i, 3) * 10),
        powerW,
        powerMeasured: true,
        revenueDay,
        costDay,
        netDay: revenueDay != null ? revenueDay - costDay : null,
        energyPrice: PRICE,
        priceFrom: "computer",
      }),
    );
  }
  return out;
}

export const farmGroups = (): DeviceGroup[] => GROUPS.map((g) => ({ ...g }));

/** The last two days of the log, newest first. */
export function farmEvents(devices: DeviceRow[]): FleetEvent[] {
  const now = Math.floor(Date.now() / 1000);
  const id = (name: string) => devices.find((d) => d.name === name)?.id ?? null;
  const list: [number, string | null, FleetEvent["level"], string, string | null][] = [
    [4, "A-R07-11", "warning", "temperature_high", "93 °C"],
    [6, "A-R07-09", "warning", "temperature_high", "94 °C"],
    [9, "A-R07-10", "warning", "temperature_high", "91 °C"],
    [25, "GPU-04", "error", "miner_crashed", "exit code 139"],
    [42, "B-R03-06", "warning", "rejected_high", "6.4%"],
    [75, "B-R04-03", "error", "device_offline", null],
    [140, "A-R02-05", "warning", "hashrate_low", "−33%"],
    [180, "A-R02-05", "info", "command_restart", null],
    [195, "A-R02-05", "warning", "hashrate_low", "−33%"],
    [320, "B-R02-11", "error", "device_offline", null],
    [610, "A-R04-08", "info", "device_reconnected", null],
    [640, "A-R04-08", "error", "device_offline", null],
    [900, "A-R05-04", "error", "device_offline", null],
    [1300, "GPU-02", "info", "update_available", "0.2.2"],
    [1500, "B-R05-01", "warning", "pool_unreachable", "btc.viabtc.io"],
    [1505, "B-R05-01", "info", "device_reconnected", null],
    [2200, "C-R01-07", "warning", "temperature_high", "88 °C"],
    [2600, null, "info", "profile_completed", "Hall A · S21 / S19 XP"],
  ];
  return list.map(([minsAgo, name, level, code, detail], n) => ({
    id: 10_000 - n,
    ts: now - minsAgo * 60,
    deviceId: name ? id(name) : null,
    deviceName: name,
    level,
    code,
    detail,
  }));
}

const wave = (i: number, amp: number) => amp * (Math.sin(i / 3.7) * 0.6 + Math.sin(i / 1.3) * 0.4);

/** One device's history, or the whole farm's (`devices` = all of them). */
export function farmHistory(devices: DeviceRow[], range: number): FleetHistory {
  const n = 96;
  const step = range / n;
  const to = Math.floor(Date.now() / 1000);
  const live = devices.filter((d) => d.conn === "online");
  const sum = (k: "powerW" | "revenueDay" | "costDay") => live.reduce((s, d) => s + (d[k] ?? 0), 0);
  const [power, revenue, cost] = [sum("powerW"), sum("revenueDay"), sum("costDay")];
  const temp = Math.max(...live.map((d) => d.tempC ?? 0));
  const algos = new Map<string, number>();
  for (const d of live)
    if (d.algo && d.hashrate) algos.set(d.algo, (algos.get(d.algo) ?? 0) + d.hashrate);
  // Machines went offline over the period: the farm's totals were a bit higher before.
  const ramp = (i: number) => (devices.length > 1 ? 1 + 0.02 * (1 - i / n) : 1);
  const ts = Array.from({ length: n }, (_, i) => Math.round(to - range + i * step));
  return {
    bucketSecs: Math.round(step),
    points: ts.map((t, i) => ({
      ts: t,
      powerW: power * ramp(i) * (1 + wave(i, 0.006)),
      tempMax: temp ? temp + wave(i, 1.5) : null,
      revenueDay: revenue * ramp(i) * (1 + wave(i, 0.012)),
      costDay: cost * ramp(i),
    })),
    hashrate: Object.fromEntries(
      [...algos].map(([algo, h]) => [
        algo,
        ts.map((t, i) => ({ ts: t, hashrate: h * ramp(i) * (1 + wave(i, 0.015)) })),
      ]),
    ),
  };
}

export function farmAsic(d: DeviceRow): AsicStatus | null {
  const m = asicModel.get(d.id);
  if (!m) return null;
  const [host, port] = d.address.split(":");
  const off = d.conn !== "online";
  const deadBoard = d.name === "A-R02-05";
  const boards = Array.from({ length: m.boards }, (_, index) => {
    const dead = deadBoard && index === 1;
    const t = d.tempC == null ? null : d.tempC - 4 + index;
    return {
      index,
      hashrate: off ? null : dead ? 0 : (d.hashrate ?? 0) / (deadBoard ? 2 : m.boards),
      tempC: off || dead ? null : t,
      chipTempC: off || dead || t == null ? null : t + 8,
      chips: off ? null : dead ? 0 : m.algo === "scrypt" ? 120 : 108,
    };
  });
  return {
    id: d.id,
    host,
    port: Number(port),
    name: d.name,
    vendor: m.vendor,
    model: m.hardware,
    firmware: m.vendor === "whatsminer" ? "20240612.22.REL" : "Antminer 2024-08-15",
    apiVersion: m.vendor === "whatsminer" ? "2.0.5" : "3.1",
    simulated: false,
    online: !off,
    error: off ? "unreachable" : null,
    algo: m.algo,
    hashrate: d.hashrate,
    hashrateAvg: d.hashrate,
    accepted: d.accepted,
    rejected: d.rejected,
    hardwareErrors: deadBoard ? 4312 : Math.round(d.accepted * 0.0004),
    uptimeSecs: off ? null : (3 + (d.accepted % 20)) * 86400,
    boards,
    fansRpm: off
      ? []
      : Array.from({ length: m.fans }, (_, f) => (d.tempC! > 88 ? 6000 : 4300) + f * 40),
    tempMaxC: d.tempC == null ? null : d.tempC + 8,
    powerW: d.powerW,
    pools: [
      {
        index: 0,
        url: POOL[m.algo].url,
        user: `${POOL[m.algo].user}.${d.name.replaceAll("-", "")}`,
        status: off ? "Dead" : "Alive",
        active: !off,
        priority: 0,
        accepted: d.accepted,
        rejected: d.rejected,
      },
    ],
  };
}
