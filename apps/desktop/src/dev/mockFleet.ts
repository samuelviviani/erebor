// Simulated device management for tests and the browser-only preview. Every device is
// flagged `simulated`; nothing here talks to real hardware.
import { mockHistory } from "./mockEngines";
import type { DeviceRow, FleetEvent, FleetSettings, OpResult } from "../lib/api";

const cap = (supported: boolean, reason: string | null = null) => ({
  supported,
  reason: supported ? null : reason,
});

/** The engine's `history::issue`, for the browser preview (keep in step with it). */
function issueOf(r: DeviceRow): DeviceRow["issue"] {
  const it = (
    level: "err" | "warn",
    code: NonNullable<DeviceRow["issue"]>["code"],
    value: number | null = null,
  ) => ({ level, code, value });
  if (r.conn !== "online")
    return r.error === "agent_left" || r.error === "hibernated"
      ? null
      : it("err", r.conn === "offline" ? "offline" : "conn");
  if (r.mining === "error") return it("err", "mining_error");
  if (r.tempC != null && r.maxTempC != null && r.tempC >= r.maxTempC)
    return it("warn", "hot", r.tempC);
  if (r.error) return it("warn", "error");
  const shares = r.accepted + r.rejected;
  const p = shares ? (r.rejected / shares) * 100 : 0;
  if (shares >= 20 && p > (r.alerts?.rejectedPercent ?? 5)) return it("warn", "rejected", p);
  if (r.netDay != null && r.netDay < 0 && r.mining === "mining")
    return it("warn", "loss", r.netDay);
  return null;
}

function row(p: Partial<DeviceRow> & Pick<DeviceRow, "id" | "name" | "kind">): DeviceRow {
  return {
    address: "127.0.0.1",
    conn: "online",
    mining: "idle",
    error: null,
    simulated: true,
    hardware: "Demo CPU",
    os: "Linux 6.8",
    version: "0.1.7",
    algo: "rx/0",
    coin: "XMR",
    pool: "stratum+tcp://sim-pool.invalid:3333",
    hashrate: null,
    tempC: 55,
    powerW: 140,
    powerMeasured: false,
    revenueDay: null,
    costDay: null,
    netDay: null,
    energyPrice: null,
    maxTempC: 85,
    alerts: {
      hashrateDropPercent: 30,
      powerRisePercent: 50,
      rejectedPercent: 5,
      cooldownMinutes: 360,
    },
    currency: "EUR",
    accepted: 120,
    rejected: 1,
    lastSeen: Math.floor(Date.now() / 1000),
    issue: null,
    actions: {
      start: cap(true),
      stop: cap(true),
      restart: cap(true),
      configure: cap(true),
      remove: cap(p.kind !== "local_pc", "cannot_remove_local"),
      rename: cap(true),
      wake: cap(p.conn != null && p.conn !== "online", "wake_unknown"),
    },
    ...p,
  };
}

// The site's screenshots (?demo): one PC with an RTX 4090 mining Pearl, managed from this one; with
// &fleet three more. Same figures as `SPECS` in mockEngines.ts (WhatToMine, 30 Dec 2026).
const SITE_PC = {
  id: "agent:site",
  hashrate: 320e12,
  powerW: 340,
  revenueDay: 3.68,
  costDay: 1.86,
};

export function mockFleet(withDevices: boolean | "site" | "fleet") {
  let seq = 1;
  const events: FleetEvent[] = [];
  const ev = (
    deviceId: string | null,
    level: FleetEvent["level"],
    code: string,
    detail: string | null = null,
  ) =>
    events.unshift({
      id: seq++,
      ts: Math.floor(Date.now() / 1000),
      deviceId,
      deviceName: devices.find((d) => d.id === deviceId)?.name ?? null,
      level,
      code,
      detail,
    });
  let devices: DeviceRow[] = [
    row({ id: "local", name: "This PC", kind: "local_pc", simulated: false }),
  ];
  if (withDevices === "site" || withDevices === "fleet") {
    devices = [
      row({
        id: "local",
        name: "This PC",
        kind: "local_pc",
        simulated: false,
        hardware: "Mac mini",
        os: "macOS 15",
        powerW: null,
        tempC: 44,
      }),
      row({
        id: SITE_PC.id,
        name: "gaming-pc",
        kind: "remote_pc",
        simulated: false,
        address: "192.168.1.20:7420",
        mining: "mining",
        hardware: "NVIDIA GeForce RTX 4090",
        coin: "PRL",
        algo: "pearlhash",
        pool: "prl.kryptex.network:7048",
        hashrate: SITE_PC.hashrate,
        tempC: 61,
        powerW: SITE_PC.powerW,
        powerMeasured: true,
        revenueDay: SITE_PC.revenueDay,
        costDay: SITE_PC.costDay,
        netDay: SITE_PC.revenueDay - SITE_PC.costDay,
        energyPrice: 0.2,
        accepted: 18342,
        rejected: 9,
      }),
    ];
    if (withDevices === "fleet") {
      // `?asleep` and `?offline`: one of the four doesn't answer.
      const query = new URLSearchParams(location.search);
      const away = query.has("asleep") ? "hibernated" : query.has("offline") ? "unreachable" : null;
      const mac = devices.shift()!;
      devices.push(
        row({
          id: "agent:living",
          name: "living-room",
          kind: "remote_pc",
          simulated: false,
          hardware: "NVIDIA GeForce RTX 5080",
          coin: "PRL",
          algo: "pearlhash",
          powerW: 24,
          tempC: 44,
          revenueDay: 2.41,
          costDay: 1.09,
          netDay: 1.32,
          energyPrice: 0.22,
        }),
        row({
          id: "agent:studio",
          name: "studio",
          kind: "remote_pc",
          simulated: false,
          mining: "mining",
          hardware: "NVIDIA GeForce RTX 4080 Super",
          coin: "PRL",
          algo: "pearlhash",
          hashrate: 200e12,
          powerW: 210,
          tempC: 60,
          revenueDay: 2.3,
          costDay: 1.15,
          netDay: 1.15,
          energyPrice: 0.22,
        }),
        away
          ? row({
              id: "agent:workshop",
              name: "workshop",
              kind: "remote_pc",
              simulated: false,
              conn: "offline",
              hardware: "NVIDIA GeForce RTX 5070 Ti",
              coin: "PRL",
              algo: "pearlhash",
              tempC: null,
              powerW: null,
              error: away,
              lastSeen: Math.floor(Date.now() / 1000) - 9600,
            })
          : row({
              id: "agent:workshop",
              name: "workshop",
              kind: "remote_pc",
              simulated: false,
              mining: "mining",
              hardware: "NVIDIA GeForce RTX 5070 Ti",
              coin: "PRL",
              algo: "pearlhash",
              hashrate: 175e12,
              powerW: 180,
              tempC: 58,
              revenueDay: 2.01,
              costDay: 0.98,
              netDay: 1.03,
              energyPrice: 0.22,
            }),
        {
          ...mac,
          name: "This Mac",
          hardware: "Apple M4 Pro",
          mining: "mining",
          coin: "XMR",
          algo: "rx/0",
          hashrate: 4200,
          tempC: 55,
          maxTempC: 95,
          powerW: 45,
          revenueDay: 0.31,
          costDay: 0.24,
          netDay: 0.07,
          energyPrice: 0.22,
        },
      );
      const at = (h: number) => Math.floor(Date.now() / 1000 - h * 3600);
      const old = (h: number, id: string, level: FleetEvent["level"], code: string) =>
        events.push({
          id: seq++,
          ts: at(h),
          deviceId: id,
          deviceName: devices.find((d) => d.id === id)?.name ?? null,
          level,
          code,
          detail: null,
        });
      old(1.2, "agent:living", "info", "command_start");
      old(1.9, "agent:living", "warning", "temperature_high");
      if (away) old(2.7, "agent:workshop", "error", "device_offline");
      old(4.3, "agent:site", "info", "device_reconnected");
    }
  } else if (withDevices) {
    devices.push(
      row({
        id: "agent:rig1",
        name: "sim-gaming-1",
        kind: "remote_pc",
        mining: "mining",
        hashrate: 2430,
        revenueDay: 0.31,
        costDay: 0.84,
        netDay: -0.53,
        energyPrice: 0.25,
      }),
      row({
        id: "agent:pc2",
        name: "sim-pc-2",
        kind: "remote_pc",
        mining: "mining",
        algo: "pearlhash",
        coin: "PRL",
        hashrate: 67.5e12,
        revenueDay: 0.75,
      }),
      row({
        id: "agent:off",
        name: "sim-offline",
        kind: "server",
        conn: "offline",
        tempC: null,
        powerW: null,
        error: "unreachable",
      }),
    );
  }
  let settings: FleetSettings = {
    currency: "EUR",
    retentionDays: 30,
    discovery: true,
  };
  const results = (ids: string[]): OpResult[] =>
    ids.map((id) => {
      const d = devices.find((x) => x.id === id)!;
      const error = d.conn !== "online" ? "unreachable" : null;
      return { id, name: d.name, state: error ? "failed" : "completed", error };
    });
  const overview = () => {
    const algos = new Map<string, { hashrate: number; devices: number }>();
    for (const d of devices)
      if (d.algo && d.hashrate != null) {
        const a = algos.get(d.algo) ?? { hashrate: 0, devices: 0 };
        algos.set(d.algo, { hashrate: a.hashrate + d.hashrate, devices: a.devices + 1 });
      }
    // Like the engine: a total only when some device has that figure.
    const sum = (k: "revenueDay" | "costDay") =>
      devices.some((d) => d[k] != null) ? devices.reduce((s, d) => s + (d[k] ?? 0), 0) : null;
    const [revenueDay, costDay] = [sum("revenueDay"), sum("costDay")];
    const power = devices.filter((d) => d.powerW != null && d.conn === "online");
    return {
      total: devices.length,
      online: devices.filter((d) => d.conn === "online").length,
      offline: devices.filter((d) => d.conn !== "online").length,
      mining: devices.filter((d) => d.mining === "mining").length,
      simulated: devices.filter((d) => d.simulated).length,
      powerW: power.reduce((s, d) => s + d.powerW!, 0),
      powerMeasuredW: power.filter((d) => d.powerMeasured).reduce((s, d) => s + d.powerW!, 0),
      powerDevices: power.length,
      hashrate: [...algos].map(([algo, v]) => ({ algo, ...v })),
      money: [
        {
          currency: "EUR",
          revenueDay,
          costDay,
          netDay: revenueDay != null && costDay != null ? revenueDay - costDay : null,
        },
      ],
    };
  };

  const handle = (cmd: string, a: Record<string, any>): unknown => {
    switch (cmd) {
      case "fleet_list":
        devices = devices.map((d) => ({ ...d, issue: issueOf(d) }));
        return {
          overview: overview(),
          licence: { devices: devices.filter((d) => !d.simulated).length, free: 10 },
          devices,
          identity: "0000:5157:0000:0000",
        };
      case "fleet_refresh":
        return null;
      case "fleet_add_agent": {
        if (String(a.code).replace(/[^a-z0-9]/gi, "").length !== 12) throw "pairing_code_invalid";
        const d = row({
          id: `agent:${seq}`,
          name: `sim-agent-${seq}`,
          kind: a.kind ?? "remote_pc",
          address: a.address,
        });
        devices.push(d);
        ev(d.id, "info", "device_added");
        return d;
      }
      case "fleet_remove":
        if (a.id === "local") throw "cannot_remove_local";
        devices = devices.filter((d) => d.id !== a.id);
        return null;
      case "fleet_wake":
        return null;
      case "fleet_rename":
        devices = devices.map((d) => (d.id === a.id ? { ...d, name: a.name } : d));
        return null;
      case "fleet_mining": {
        const r = results(a.ids);
        for (const x of r)
          if (x.state === "completed")
            devices = devices.map((d) =>
              d.id === x.id
                ? {
                    ...d,
                    mining: a.action === "stop" ? "idle" : "mining",
                    hashrate: a.action === "stop" ? null : (d.hashrate ?? 2400),
                  }
                : d,
            );
        r.forEach((x) => ev(x.id, x.error ? "warning" : "info", `command_${a.action}`, x.error));
        return r;
      }
      case "fleet_config":
        throw "device_offline";
      case "fleet_set_config":
        return null;
      case "fleet_query":
        return a.cmd === "logs" ? ["[sim] miner started"] : a.cmd === "coins" ? [] : null;
      case "fleet_history":
        return (withDevices === "site" && a.id !== "local") || withDevices === "fleet"
          ? mockHistory(String(a.id), Number(a.rangeSecs))
          : { bucketSecs: 900, points: [], hashrate: {} };
      case "fleet_events":
        return events.filter((e) => e.id > (a.sinceId ?? 0)).slice(0, a.limit ?? 200);
      case "fleet_settings":
        return settings;
      case "fleet_set_settings":
        settings = a.settings;
        return settings;
      default:
        throw `mock: unknown command ${cmd}`;
    }
  };
  return handle;
}
