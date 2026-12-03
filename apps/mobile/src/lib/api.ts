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

export type Preset = "eco" | "balanced" | "performance" | "custom";
export type RunState = "stopped" | "running" | "paused" | "error";

/** `coins::Coin` */
export interface Coin {
  id: string;
  name: string;
  algo: string;
  device: "cpu" | "gpu";
  miner: string;
  host: string | null;
  port: number;
  minerFeePercent: number;
  unmineableHost: string | null;
  /** Mined by ASICs: a PC earns almost nothing. */
  asic: boolean;
}

export interface CoinOption {
  coin: Coin;
  blocker: string | null;
  requirements: { kind: "hardware" | "system" | "miner" | "payout"; status: "ok" | "missing" | "warn"; code: string }[];
  minerInstalled: boolean;
  hashrate: number | null;
  btcPerDay: number | null;
  valuePerDay: number | null;
}

export interface PriceBand {
  startMinute: number;
  endMinute: number;
  days: boolean[];
  price: number;
}

/** When the managing computer warns about a device (`config::Alerts`). */
export interface Alerts {
  hashrateDropPercent: number;
  powerRisePercent: number;
  rejectedPercent: number;
  cooldownMinutes: number;
  maxTempC?: number | null;
}

/** `config::AppConfig`: the fields the phone shows or edits. It is always read, changed and
 * sent back whole, so fields not listed here travel through untouched. */
export type AppConfig = Record<string, unknown> & {
  coin: string;
  wallet: string;
  pool: { id: string; host: string; port: number; tls: boolean; worker: string } & Record<string, unknown>;
  autoExclude: string[];
  performance: {
    preset: Preset;
    customThreadsPercent: number;
    gpuPreset: Preset;
    customGpuPercent: number;
    idleMinutes: number | null;
    gpuPowerLimitW: number | null;
  };
  safety: { maxTempC: number; stopOnOverheat: boolean; autoRestart: boolean };
  energy: {
    pricePerKwh: number | null;
    currency: string;
    bands: PriceBand[];
    heatingMonths: boolean[];
    heatingCreditPercent: number;
    stopIfUnprofitable: boolean;
    minProfitPerDay: number;
  } & Record<string, unknown>;
  schedule: { enabled: boolean; startMinute: number; endMinute: number; days: boolean[] };
  autoUpdateMiners: boolean;
  startOnLaunch: boolean;
  notify: { quiet: boolean; quietStart: number; quietEnd: number } & Record<string, unknown>;
  alerts: Alerts;
};

export interface JobStatus {
  kind: "install" | "benchmark" | "tune";
  progress: number;
  done: boolean;
  error: string | null;
  value: number | null;
}

export interface Earnings {
  miningSecs: number;
  netBtc: number;
  netValue: number | null;
  energyKwh: number | null;
  energySource: "measured" | "estimated" | "unavailable";
  energyCost: number | null;
  netProfit: number | null;
  complete: boolean;
}

/** `engine::Status`: the fields the phone shows. */
export interface Status {
  state: RunState;
  error: string | null;
  stats: { hashrate10s: number | null; hashrate60s: number | null; accepted: number; rejected: number; pool: string | null; pingMs: number | null } | null;
  sessionSecs: number;
  hardware: {
    cpuUsage: number;
    cpuTempC: number | null;
    powerW: number | null;
    gpus: { name: string; vendor: string; tempC: number | null; utilPercent: number | null; powerW: number | null; fanPercent: number | null; powerLimitW?: number | null; powerStockW?: number | null }[];
  };
  powerW: number | null;
  market: { btc: { eur: number; usd: number } | null };
  job: JobStatus | null;
  startBlocker: string | null;
  coin: Coin;
  autoCoin: boolean;
  projection: { hashrate: number; live: boolean; btcPerDay: number; valuePerDay: number | null; energyCostPerDay: number | null; netPerDay: number | null } | null;
  minedBtc: number | null;
  advice: { coin: Coin | null; btcPerDay: number | null; currentBtcPerDay: number | null };
  /** Mining is on but waiting for this. */
  held: "in_use" | "warm" | "unprofitable" | null;
  energyPrice: number | null;
  /** Same order as `hardware.gpus`. */
  gpus: { hashrate: number | null; expected: number | null }[];
  resumeInSecs: number | null;
}

export interface StatsReport {
  from: number;
  to: number;
  hash: { avg: number | null; max: number | null; accepted: number; rejected: number };
  earnings: Earnings;
  series: { ts: number; hashrate: number | null; userBtc: number; energyWh: number | null; tempC: number | null }[];
  sessions: { id: number; started: number; ended: number | null; endReason: string | null; miner: string; pool: string }[];
}

/** `asic::AsicStatus`: the fields the phone shows. */
export interface AsicStatus {
  model: string | null;
  firmware: string | null;
  hashrate: number | null;
  hashrateAvg: number | null;
  hardwareErrors: number;
  uptimeSecs: number | null;
  boards: { index: number; hashrate: number | null; tempC: number | null; chipTempC: number | null; chips: number | null }[];
  fansRpm: number[];
  pools: { index: number; url: string; user: string; status: string; active: boolean; accepted: number; rejected: number }[];
}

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
  mining: (ids: string | string[], action: "start" | "stop" | "restart") =>
    call("fleet_mining", { ids: Array.isArray(ids) ? ids : [ids], action }) as Promise<OpResult[]>,
  telemetry: (id: string) => call("fleet_query", { id, cmd: "telemetry", args: null }) as Promise<Telemetry>,
  history: (id: string, rangeSecs: number) => call("fleet_history", { id, rangeSecs }) as Promise<FleetHistory>,
  events: (sinceId = 0) => call("fleet_events", { sinceId, limit: 200 }) as Promise<FleetEvent[]>,
  /** This phone's Expo push token to every paired computer; null takes it back. */
  push: (token: string | null) => call("fleet_push", { token }) as Promise<OpResult[]>,
  /** An engine command on that computer (`REMOTE_ENGINE` in remote/server.rs). */
  engine: (id: string, cmd: string, args: unknown = null) => call("fleet_engine", { id, cmd, args }),
  config: (id: string) => call("fleet_config", { id }) as Promise<AppConfig>,
  setConfig: (id: string, config: AppConfig) => call("fleet_set_config", { id, config }),
  rename: (id: string, name: string) => call("fleet_rename", { id, name }),
  /** An ASIC's own electricity price (a computer's is in its config). */
  setPrice: (id: string, price: number | null) => call("fleet_set_price", { id, price }),
  asic: (id: string) => call("fleet_query", { id, cmd: "asic", args: null }) as Promise<AsicStatus>,
  /** All devices together when `id` is null. */
  fleetHistory: (rangeSecs: number) => call("fleet_history", { id: null, rangeSecs }) as Promise<FleetHistory>,
};

/** The desktop pages' engine commands on one computer (`REMOTE_ENGINE` in remote/server.rs). */
/** `hardware::GpuInfo` */
export interface GpuInfo {
  name: string;
  vendor: string | null;
  driver: string | null;
  vramMb: number | null;
  source: string;
}

/** `hardware::HardwareInfo`: what the computer is made of (detected once, cached there). */
export interface HardwareInfo {
  cpuBrand: string;
  physicalCores: number | null;
  logicalThreads: number;
  arch: string;
  ramTotalBytes: number;
  osName: string;
  osVersion: string;
  gpus: GpuInfo[];
  temperatureSupported: boolean;
  powerSupported: boolean;
  gpuMiningSupported: boolean;
}

export const pc = {
  hardware: (id: string) => fleet.engine(id, "detect_hardware") as Promise<HardwareInfo>,
  status: (id: string) => fleet.engine(id, "get_status") as Promise<Status>,
  coins: (id: string) => fleet.engine(id, "coin_options") as Promise<CoinOption[]>,
  start: (id: string) => fleet.engine(id, "start_mining"),
  stop: (id: string) => fleet.engine(id, "stop_mining"),
  pause: (id: string) => fleet.engine(id, "pause_mining"),
  resume: (id: string) => fleet.engine(id, "resume_mining"),
  stopFor: (id: string, minutes: number) => fleet.engine(id, "stop_for", { minutes }),
  tune: (id: string) => fleet.engine(id, "tune_power"),
  benchmark: (id: string) => fleet.engine(id, "run_benchmark"),
  cancelJob: (id: string) => fleet.engine(id, "cancel_job"),
  install: (id: string, kind: string) => fleet.engine(id, "install_miner", { kind }),
  stats: (id: string, rangeSecs: number, to?: number) => fleet.engine(id, "get_stats", { rangeSecs, to: to ?? null }) as Promise<StatsReport>,
  logs: (id: string) => fleet.engine(id, "get_logs") as Promise<string[]>,
  validateWallet: (id: string, address: string) => fleet.engine(id, "validate_wallet", { address }),
  testNotify: (id: string) => fleet.engine(id, "test_notify"),
};
