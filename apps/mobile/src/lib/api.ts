// The phone is a controller like the desktop app: it sends the same `fleet_*` commands
// (crates/erebor-core/src/controller/commands.rs). Types mirror the serde structs, like
// apps/desktop/src/lib/api.ts: change them together.
import { requireOptionalNativeModule } from "expo";
import { demoCall } from "./demo";

export type DeviceKind = "local_pc" | "remote_pc" | "server" | "gpu_rig" | "cpu_rig" | "asic";
export type Conn = "online" | "offline" | "connecting" | "unreachable" | "unauthorized";
export type MiningState = "idle" | "starting" | "mining" | "stopping" | "error" | "maintenance";

export interface Capability {
  supported: boolean;
  reason: string | null;
}

export interface DeviceRow {
  id: string;
  kind: DeviceKind;
  name: string;
  address: string;
  conn: Conn;
  mining: MiningState;
  error: string | null;
  simulated: boolean;
  hardware: string;
  os: string | null;
  version: string | null;
  algo: string | null;
  coin: string | null;
  pool: string | null;
  hashrate: number | null;
  tempC: number | null;
  powerW: number | null;
  powerMeasured: boolean;
  revenueDay: number | null;
  costDay: number | null;
  netDay: number | null;
  energyPrice: number | null;
  maxTempC: number | null;
  currency: string;
  accepted: number;
  rejected: number;
  lastSeen: number | null;
  actions: Record<"start" | "stop" | "restart" | "configure" | "remove" | "rename", Capability>;
}

export interface FleetOverview {
  total: number;
  online: number;
  offline: number;
  mining: number;
  powerW: number;
  /** Summed per algorithm only: hashrates of different algorithms never add up. */
  hashrate: { algo: string; hashrate: number; devices: number }[];
  money: { currency: string; revenueDay: number | null; costDay: number | null; netDay: number | null }[];
}

export interface FleetList {
  overview: FleetOverview;
  devices: DeviceRow[];
  /** This installation's certificate fingerprint (short form). */
  identity: string;
}

export interface FleetEvent {
  id: number;
  ts: number;
  deviceId: string | null;
  deviceName: string | null;
  level: "info" | "warning" | "error";
  code: string;
  detail: string | null;
}

export interface FleetHistory {
  bucketSecs: number;
  points: { ts: number; powerW: number | null; tempMax: number | null; revenueDay: number | null; costDay: number | null }[];
  hashrate: Record<string, { ts: number; hashrate: number }[]>;
}

export interface OpResult {
  id: string;
  name: string;
  state: "completed" | "failed" | "skipped" | "rolled_back";
  error: string | null;
}

/** `fleet::GpuTelemetry` */
export interface Gpu {
  name: string;
  vendor: string;
  tempC: number | null;
  fanPercent: number | null;
  powerW: number | null;
  utilPercent: number | null;
  hashrate: number | null;
}

/** `fleet::Telemetry`, the fields the phone shows. */
export interface Telemetry {
  hostname: string;
  os: string;
  cpuModel: string;
  cpuUsage: number | null;
  gpus: Gpu[];
  snapshot: {
    state: string;
    coin: string;
    coinName: string;
    algo: string;
    pool: string | null;
    hashrate: number | null;
    uptimeSecs: number;
    cpuTempC: number | null;
    powerW: number | null;
  };
}

/** The part of a computer's `AppConfig` the phone edits; the rest is sent back untouched. */
export type AppConfig = Record<string, unknown> & {
  performance: { gpuPowerLimitW: number | null } & Record<string, unknown>;
  energy: { pricePerKwh: number | null; currency: string } & Record<string, unknown>;
};

type Call = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The Rust controller (crates/erebor-mobile) compiled into the app; absent in Expo Go. */
const native = requireOptionalNativeModule<{ call(cmd: string, args: string): Promise<string> }>("EreborNative");

export const nativeAvailable = native != null;

let demo = false;
export function setDemo(on: boolean) {
  demo = on;
}

/** Errors are string codes (`err.<code>` in i18n), as on the desktop. */
const call: Call = async (cmd, args = {}) => {
  if (demo) return demoCall(cmd, args);
  if (!native) throw "native_unavailable";
  const r = JSON.parse(await native.call(cmd, JSON.stringify(args))) as { ok?: unknown; err?: string };
  if (r.err !== undefined) throw r.err;
  return r.ok ?? null;
};

export const fleet = {
  list: () => call("fleet_list") as Promise<FleetList>,
  refresh: () => call("fleet_refresh"),
  pair: (code: string) => call("fleet_add_agent", { address: null, code, kind: null }) as Promise<DeviceRow>,
  remove: (id: string) => call("fleet_remove", { id }),
  mining: (id: string, action: "start" | "stop" | "restart") =>
    call("fleet_mining", { ids: [id], action }) as Promise<OpResult[]>,
  telemetry: (id: string) => call("fleet_query", { id, cmd: "telemetry", args: null }) as Promise<Telemetry>,
  history: (id: string, rangeSecs: number) => call("fleet_history", { id, rangeSecs }) as Promise<FleetHistory>,
  events: (sinceId = 0) => call("fleet_events", { sinceId, limit: 200 }) as Promise<FleetEvent[]>,
  /** This phone's Expo push token to every paired computer; null takes it back. */
  push: (token: string | null) => call("fleet_push", { token }) as Promise<OpResult[]>,
  /** An engine command on that computer (`REMOTE_ENGINE` in remote/server.rs). */
  engine: (id: string, cmd: string, args: unknown = null) => call("fleet_engine", { id, cmd, args }),
  config: (id: string) => call("fleet_config", { id }) as Promise<AppConfig>,
  setConfig: (id: string, config: AppConfig) => call("fleet_set_config", { id, config }),
};
