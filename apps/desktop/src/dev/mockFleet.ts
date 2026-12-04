// Simulated device management for tests and the browser-only preview. Every device is
// flagged `simulated`; nothing here talks to real hardware.
import type {
  AsicStatus,
  DeviceGroup,
  DeviceRow,
  FleetEvent,
  FleetSettings,
  MiningProfile,
  OpResult,
} from "../lib/api";
import { farmAsic, farmDevices, farmEvents, farmGroups, farmHistory } from "./mockFarm";

export const cap = (supported: boolean, reason: string | null = null) => ({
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
    return r.error === "agent_left" ? null : it("err", r.conn === "offline" ? "offline" : "conn");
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

export function row(p: Partial<DeviceRow> & Pick<DeviceRow, "id" | "name" | "kind">): DeviceRow {
  const asic = p.kind === "asic";
  return {
    address: "127.0.0.1",
    group: null,
    groupName: null,
    tags: [],
    conn: "online",
    mining: "idle",
    error: null,
    simulated: true,
    hardware: asic ? "Antminer S19 (Erebor simulator)" : "Demo CPU",
    os: asic ? null : "Linux 6.8",
    version: asic ? "BMMiner 2.0.0" : "0.1.7",
    algo: asic ? "sha256d" : "rx/0",
    coin: asic ? null : "XMR",
    pool: "stratum+tcp://sim-pool.invalid:3333",
    hashrate: null,
    tempC: 55,
    powerW: asic ? 3250 : 140,
    powerMeasured: asic,
    revenueDay: null,
    costDay: null,
    netDay: null,
    energyPrice: null,
    priceFrom: null,
    maxTempC: p.kind === "asic" ? 90 : 85,
    alerts: {
      hashrateDropPercent: 30,
      powerRisePercent: 50,
      rejectedPercent: 5,
      cooldownMinutes: 30,
      ...(asic ? { maxTempC: 90 } : {}),
    },
    currency: "EUR",
    accepted: 120,
    rejected: 1,
    lastSeen: Math.floor(Date.now() / 1000),
    gateway: null,
    issue: null,
    actions: {
      start: cap(!asic, "asic_no_stop_command"),
      stop: cap(!asic, "asic_no_stop_command"),
      restart: cap(true),
      configure: cap(!asic, "asic_configure_via_pool"),
      setPool: cap(true),
      remove: cap(p.kind !== "local_pc", "cannot_remove_local"),
      rename: cap(true),
    },
    ...p,
  };
}

// The site's screenshots (?demo): one Antminer S21 Pro mining Bitcoin, as a miner already running ASICs
// sees it. Rated hashrate and power; revenue from Bitcoin network data on 3 Dec 2026 (difficulty 145.09 T,
// 3.159 BTC per block with fees, BTC €49,957), electricity not counted. Redo the sum when the data ages.
const S21_PRO = { id: "asic:192.168.1.50:4028", hashrate: 234e12, powerW: 3510, revenueDay: 5.12 };

export function mockFleet(withDevices: boolean | "asic" | "farm") {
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
  if (withDevices === "farm") {
    devices = farmDevices();
    events.push(...farmEvents(devices));
  } else if (withDevices === "asic") {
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
        id: S21_PRO.id,
        name: "S21 Pro",
        kind: "asic",
        simulated: false,
        address: "192.168.1.50:4028",
        mining: "mining",
        hardware: "Antminer S21 Pro",
        version: null,
        coin: "BTC",
        pool: "stratum+tcp://btc.kryptex.network:7014",
        hashrate: S21_PRO.hashrate,
        tempC: 68,
        powerW: S21_PRO.powerW,
        revenueDay: S21_PRO.revenueDay,
        netDay: S21_PRO.revenueDay,
        accepted: 18342,
        rejected: 9,
      }),
    ];
  } else if (withDevices) {
    devices.push(
      row({
        id: "agent:rig1",
        name: "sim-rig-1",
        kind: "gpu_rig",
        mining: "mining",
        hashrate: 2430,
        revenueDay: 0.31,
        costDay: 0.84,
        netDay: -0.53,
        energyPrice: 0.25,
        priceFrom: "computer",
      }),
      row({ id: "agent:pc2", name: "sim-pc-2", kind: "remote_pc" }),
      row({
        id: "agent:off",
        name: "sim-offline",
        kind: "server",
        conn: "offline",
        tempC: null,
        powerW: null,
        error: "unreachable",
      }),
      row({
        id: "asic:127.0.0.1:17524",
        name: "sim-s19-hot",
        kind: "asic",
        mining: "mining",
        hashrate: 95e12,
        tempC: 96,
        revenueDay: 4.1,
      }),
    );
  }
  const groups: DeviceGroup[] = withDevices === "farm" ? farmGroups() : [];
  let profiles: MiningProfile[] = [];
  let settings: FleetSettings = {
    currency: "EUR",
    energyPrice: withDevices === "farm" ? 0.035 : null,
    retentionDays: 30,
    curtail: { enabled: false, above: 0.15, lowPower: false },
    discovery: true,
  };
  const results = (ids: string[], f: (d: DeviceRow) => string | null): OpResult[] =>
    ids.map((id) => {
      const d = devices.find((x) => x.id === id)!;
      const error = d.conn !== "online" ? "unreachable" : f(d);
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
      // Another computer's always-on controller: in the preview, the same simulated set.
      case "fleet_controller":
        return handle(a.cmd, a.args ?? {});
      case "fleet_list":
        devices = devices.map((d) => ({
          ...d,
          groupName: groups.find((g) => g.id === d.group)?.name ?? null,
        }));
        devices = devices.map((d) => ({ ...d, issue: issueOf(d) }));
        return {
          overview: overview(),
          licence: { devices: devices.filter((d) => !d.simulated).length, free: 10 },
          devices,
          groups,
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
      case "fleet_add_asic": {
        const d = row({
          id: `asic:${a.host}:${a.port ?? 4028}`,
          name: a.name || "Antminer S19 (Erebor simulator)",
          kind: "asic",
          address: `${a.host}:${a.port ?? 4028}`,
          gateway: a.via,
        });
        if (devices.some((x) => x.id === d.id)) throw "device_exists";
        devices.push(d);
        return d;
      }
      case "fleet_scan":
        return [
          {
            id: "asic:192.168.1.50:4028",
            host: "192.168.1.50",
            port: 4028,
            name: "",
            vendor: "antminer",
            model: "Antminer S19j Pro",
            online: true,
            hashrate: 104e12,
            algo: "sha256d",
          },
          {
            id: "asic:127.0.0.1:17524",
            host: "127.0.0.1",
            port: 17524,
            name: "",
            vendor: "antminer",
            model: "Antminer S19",
            online: true,
            hashrate: 95e12,
            algo: "sha256d",
          },
        ];
      case "fleet_remove":
        if (a.id === "local") throw "cannot_remove_local";
        devices = devices.filter((d) => d.id !== a.id);
        return null;
      case "fleet_rename":
        devices = devices.map((d) => (d.id === a.id ? { ...d, name: a.name } : d));
        return null;
      case "fleet_set_kind":
        devices = devices.map((d) => (d.id === a.id ? { ...d, kind: a.kind } : d));
        return null;
      case "fleet_set_price":
        if (devices.find((d) => d.id === a.id)?.kind !== "asic") throw "price_in_computer_energy";
        devices = devices.map((d) =>
          d.id === a.id
            ? { ...d, energyPrice: a.price, priceFrom: a.price == null ? null : "device" }
            : d,
        );
        return null;
      case "fleet_set_alerts":
        if (devices.find((d) => d.id === a.id)?.kind !== "asic")
          throw "alerts_in_computer_settings";
        devices = devices.map((d) =>
          d.id === a.id ? { ...d, alerts: a.alerts, maxTempC: a.alerts.maxTempC ?? 90 } : d,
        );
        return null;
      case "fleet_mining": {
        const r = results(a.ids, (d) =>
          d.kind === "asic" && a.action !== "restart" ? "asic_no_stop_command" : null,
        );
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
      case "fleet_apply":
        return results(a.ids, () => null);
      case "fleet_assign_group":
        devices = devices.map((d) => (a.ids.includes(d.id) ? { ...d, group: a.group } : d));
        return a.ids.length;
      case "fleet_tag":
        devices = devices.map((d) =>
          a.ids.includes(d.id)
            ? {
                ...d,
                tags: a.remove
                  ? d.tags.filter((t) => !a.tags.includes(t))
                  : [...new Set([...d.tags, ...a.tags])],
              }
            : d,
        );
        return null;
      case "fleet_save_group": {
        const g = a.group as DeviceGroup;
        if (groups.some((x) => x.name.toLowerCase() === g.name.toLowerCase() && x.id !== g.id))
          throw "group_exists";
        // Like the engine: the saved group comes back with its id.
        if (g.id)
          return Object.assign(
            groups.find((x) => x.id === g.id)!,
            g,
          );
        const added = { ...g, id: seq++ };
        groups.push(added);
        return added;
      }
      case "fleet_delete_group":
        groups.splice(
          groups.findIndex((g) => g.id === a.id),
          1,
        );
        return null;
      case "fleet_profiles":
        return profiles;
      case "fleet_save_profile": {
        const p = a.profile as MiningProfile;
        profiles = p.id
          ? profiles.map((x) => (x.id === p.id ? p : x))
          : [...profiles, { ...p, id: seq++ }];
        return p;
      }
      case "fleet_delete_profile":
        profiles = profiles.filter((p) => p.id !== a.id);
        return null;
      case "fleet_config":
        throw "device_offline";
      case "fleet_set_config":
        return null;
      case "fleet_query":
        if (a.cmd === "asic" && a.id === S21_PRO.id) return s21Status();
        if (a.cmd === "asic" && withDevices === "farm") {
          const d = devices.find((x) => x.id === a.id);
          if (d) return farmAsic(d);
        }
        return a.cmd === "logs" ? ["[sim] miner started"] : a.cmd === "coins" ? [] : null;
      case "fleet_history":
        if (withDevices === "farm")
          return farmHistory(
            a.id == null ? devices : devices.filter((d) => d.id === a.id),
            Number(a.rangeSecs),
          );
        // The whole fleet (id null) is the S21 alone in the screenshot set.
        return a.id === S21_PRO.id || (a.id == null && withDevices === "asic")
          ? s21History(Number(a.rangeSecs))
          : { bucketSecs: 900, points: [], hashrate: {} };
      case "fleet_events":
        return events.filter((e) => e.id > (a.sinceId ?? 0)).slice(0, a.limit ?? 200);
      case "fleet_settings":
        return settings;
      case "fleet_set_settings":
        settings = a.settings;
        return settings;
      case "fleet_export":
        return { erebor: "controller-export", version: 1, devices, groups, profiles, settings };
      case "fleet_import":
        return { added: 0 };
      case "fleet_asic_action":
        return results(a.ids, (d) => (d.kind === "asic" ? null : "only_for_asic"));
      case "fleet_asic_login":
        return { antminer: a.antminer?.user ?? null, whatsminer: a.whatsminer ? "admin" : null };
      case "fleet_import_csv": {
        const rows = String(a.csv).trim().split(/\r?\n/).slice(1).filter(Boolean);
        for (const r of rows) {
          const host = r.split(/[,;]/)[0].split(":")[0];
          if (!devices.some((d) => d.address.startsWith(host + ":")))
            devices.push(
              row({ id: `asic:${host}:4028`, name: host, kind: "asic", address: `${host}:4028` }),
            );
        }
        return { added: rows.length, skipped: [] };
      }
      default:
        throw `mock: unknown command ${cmd}`;
    }
  };
  return handle;
}

const wave = (i: number, amp: number) => amp * (Math.sin(i / 3.7) * 0.6 + Math.sin(i / 1.3) * 0.4);

function s21History(range: number) {
  const n = 96;
  const step = range / n;
  const to = Math.floor(Date.now() / 1000);
  const ts = Array.from({ length: n }, (_, i) => Math.round(to - range + i * step));
  return {
    bucketSecs: Math.round(step),
    points: ts.map((t, i) => ({
      ts: t,
      powerW: S21_PRO.powerW + wave(i, 25),
      tempMax: 68 + wave(i, 2),
      revenueDay: S21_PRO.revenueDay * (1 + wave(i, 0.01)),
      costDay: null,
    })),
    hashrate: {
      sha256d: ts.map((t, i) => ({ ts: t, hashrate: S21_PRO.hashrate * (1 + wave(i, 0.015)) })),
    },
  };
}

function s21Status(): AsicStatus {
  const board = (index: number, tempC: number) => ({
    index,
    hashrate: S21_PRO.hashrate / 3,
    tempC,
    chipTempC: tempC + 8,
    chips: null,
  });
  return {
    id: S21_PRO.id,
    host: "192.168.1.50",
    port: 4028,
    name: "S21 Pro",
    vendor: "antminer",
    model: "Antminer S21 Pro",
    firmware: null,
    apiVersion: null,
    simulated: false,
    online: true,
    error: null,
    algo: "sha256d",
    hashrate: S21_PRO.hashrate,
    hashrateAvg: S21_PRO.hashrate,
    accepted: 18342,
    rejected: 9,
    hardwareErrors: 0,
    uptimeSecs: 9 * 86400 + 4 * 3600,
    boards: [board(0, 66), board(1, 68), board(2, 67)],
    fansRpm: [4320, 4380, 4290, 4350],
    tempMaxC: 76,
    powerW: S21_PRO.powerW,
    pools: [
      {
        index: 0,
        url: "stratum+tcp://btc.kryptex.network:7014",
        user: "krxexample.s21pro",
        status: "Alive",
        active: true,
        priority: 0,
        accepted: 18342,
        rejected: 9,
      },
    ],
  };
}
