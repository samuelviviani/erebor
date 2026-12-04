// Typed wrappers over Tauri commands. Types mirror the serde structs in
// crates/erebor-core (camelCase). Keep both sides in sync.
import { invoke } from "@tauri-apps/api/core";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Sample } from "./store";

export type Preset = "eco" | "balanced" | "performance" | "custom";
export type RunState = "stopped" | "running" | "paused" | "error";
export type Target = "user" | "project";
export type EnergySource = "measured" | "estimated" | "unavailable";

export type MinerKind = "xmrig" | "srbminer" | "lolminer" | "cpuminer";
export interface MinerConfig {
  path: string | null;
  version: string | null;
  sha256: string | null;
  verified: boolean;
}

export interface Coin {
  id: string;
  name: string;
  algo: string;
  device: "cpu" | "gpu";
  miner: MinerKind;
  /** Kryptex endpoint; `null`: not on Kryptex (own wallet, or unMineable). */
  host: string | null;
  port: number;
  minerFeePercent: number;
  unmineableHost: string | null;
  /** Mined by ASICs (SHA-256d, Scrypt): a PC earns almost nothing. */
  asic: boolean;
}

/** One thing mining a coin takes on this PC, met or not. */
export interface Requirement {
  kind: "hardware" | "system" | "miner" | "payout";
  /** "missing" blocks mining; "warn" works with a catch. */
  status: "ok" | "missing" | "warn";
  code: string;
}

export interface CoinOption {
  coin: Coin;
  blocker: string | null;
  /** Why the main payout alone could not reach it (its own wallet aside). */
  mainPayoutBlocker: string | null;
  /** Place in the automatic choice's order (0: what it mines), from the engine. */
  autoRank: number | null;
  requirements: Requirement[];
  minerInstalled: boolean;
  hashrate: number | null;
  btcPerDay: number | null;
  valuePerDay: number | null;
}

export interface AppConfig {
  version: number;
  onboardingCompleted: boolean;
  demoMode: boolean;
  language: "it" | "en";
  theme: "dark" | "light" | "system";
  coin: string;
  wallet: string;
  pool: {
    id: string;
    host: string;
    port: number;
    tls: boolean;
    worker: string;
  };
  miner: MinerConfig;
  srbminer: MinerConfig;
  lolminer: MinerConfig;
  cpuminer: MinerConfig;
  /** Own wallet per coin id ("PRL" → "prl1p…"), overriding the main payout for that coin. */
  coinWallets: Record<string, string>;
  /** Pool for each coin with an own wallet (missing: Kryptex). */
  coinPools: Record<string, CoinPoolChoice>;
  /** Coins the automatic choice must not use. */
  autoExclude: string[];
  performance: {
    preset: Preset;
    customThreadsPercent: number;
    /** Graphics card mode, apart from the processor's (performance = full load). */
    gpuPreset: Preset;
    customGpuPercent: number;
    /** Mine only after this many minutes without input; null = always. */
    idleMinutes: number | null;
    /** Watts per GPU while mining (needs admin rights); null = untouched. */
    gpuPowerLimitW: number | null;
  };
  safety: { maxTempC: number; stopOnOverheat: boolean; autoRestart: boolean };
  energy: {
    pricePerKwh: number | null;
    currency: "EUR" | "USD";
    /** Prices from the user's bill by time of day; the first match wins. */
    bands: PriceBand[];
    /** January = 0. */
    heatingMonths: boolean[];
    heatingCreditPercent: number;
    solar: Solar;
    /** Day-ahead market price for a zone plus a surcharge (set from the CLI). */
    dynamic: { enabled: boolean; zone: string; surcharge: number };
    stopIfUnprofitable: boolean;
    minProfitPerDay: number;
  };
  schedule: {
    enabled: boolean;
    startMinute: number;
    endMinute: number;
    days: boolean[];
  };
  benchmark: {
    hashrate: number;
    threadsPercent: number;
    durationSecs: number;
    at: number;
    minerVersion: string | null;
  } | null;
  checkUpdates: boolean;
  autoUpdateMiners: boolean;
  startOnLaunch: boolean;
  defenderAllowed: boolean;
  notify: Notify;
  /** When the computer managing this one warns about it. */
  alerts: Alerts;
  /** Extra share of mining time given to Erebor on top of the fee (0 = off). */
  donationPercent: number;
  /** Main screen: this computer's mining or every managed device; "" until chosen. */
  defaultView: "" | "mining" | "devices";
  /** This computer mines (null: older config, see `minesHere`). */
  mineHere: boolean | null;
}

export interface CoinPoolChoice {
  /** Catalog pool id or "custom"; "" = Kryptex. */
  pool: string;
  region: string;
  host: string;
  port: number;
  tls: boolean;
  /** Catalog pool used while the main one is unreachable; "" = none. */
  backup: string;
}

/** One pool a coin can be mined on with an own wallet (verified catalog). */
export interface CoinPool {
  pool: string;
  name: string;
  /** [region, host]: "eu" | "us" | "asia" | "local". */
  hosts: [string, string][];
  port: number;
  feePercent: number | null;
  scheme: string;
  minPayout: number | null;
  login: "dot" | "slash" | "passWorker" | "workerOnly";
  balanceUrl: string | null;
  needsAddress: boolean;
}

export interface PriceBand {
  startMinute: number;
  endMinute: number;
  days: boolean[];
  price: number;
}

export interface Solar {
  enabled: boolean;
  url: string;
  token: string;
  field: string;
  exportPositive: boolean;
  feedInPrice: number;
}

export interface Notify {
  telegramToken: string;
  telegramChat: string;
  /** POSTed a JSON message per problem (or digest). */
  webhook: string;
  /** System notifications from the desktop app. */
  desktop: boolean;
  /** No notification between `quietStart` and `quietEnd` (minutes from midnight). */
  quiet: boolean;
  quietStart: number;
  quietEnd: number;
  monthlySummary: boolean;
}

export interface AppInfo {
  version: string;
  platform: string;
  devFeePercent: number;
  devFeeWalletConfigured: boolean;
  maxDonationPercent: number;
  /** Erebor's unMineable referral code, added to unMineable payouts. */
  unmineableReferral: string;
  kryptexSignupUrl: string;
  xmrigPinnedVersion: string;
  xmrigPinnedAvailable: boolean;
  xmrigDonatePercent: number;
  srbminerPinnedVersion: string;
  srbminerPinnedAvailable: boolean;
  lolminerPinnedVersion: string;
  lolminerPinnedAvailable: boolean;
  cpuminerPinnedVersion: string;
  cpuminerPinnedAvailable: boolean;
  repoUrl: string | null;
  hostname: string;
}

export interface MinerStats {
  hashrate10s: number | null;
  hashrate60s: number | null;
  hashrate15m: number | null;
  hashrateMax: number | null;
  accepted: number;
  rejected: number;
  pool: string | null;
  connected: boolean;
  tls: boolean | null;
  pingMs: number | null;
  algo: string | null;
  version: string | null;
  paused: boolean;
  threads: number | null;
}

export interface MinerInfo {
  id: string;
  name: string;
  version: string | null;
  algorithms: string[];
  supportsPause: boolean;
  builtinDonationPercent: number;
}

export interface Earnings {
  grossXmr: number;
  xmrigDonationXmr: number;
  poolFeeXmr: number | null;
  netXmr: number;
  ereborFeeSecs: number;
  ereborFeeXmr: number;
  miningSecs: number;
  price: number | null;
  netBtc: number;
  netValue: number | null;
  energyKwh: number | null;
  energySource: EnergySource;
  energyCost: number | null;
  netProfit: number | null;
  complete: boolean;
}

export interface DevFeeStatus {
  enabled: boolean;
  percent: number;
  walletConfigured: boolean;
  active: Target;
  userSecs: number;
  projectSecs: number;
  effectivePercent: number;
  /** Mining seconds left in the running dev fee session; null outside one. */
  remainingSecs: number | null;
}

export interface Alert {
  id: number;
  ts: number;
  level: "info" | "warning" | "error";
  code: string;
  detail: string | null;
}

export interface JobStatus {
  kind: "install" | "benchmark" | "tune";
  progress: number;
  done: boolean;
  error: string | null;
  value: number | null;
}

export interface Market {
  network: {
    difficulty: number;
    blockReward: number;
    height: number | null;
  } | null;
  price: { eur: number; usd: number; source: string } | null;
  btc: { eur: number; usd: number } | null;
  updated: number | null;
  error: string | null;
}

export interface LiveHardware {
  cpuUsage: number;
  memUsedBytes: number;
  memTotalBytes: number;
  cpuTempC: number | null;
  powerW: number | null;
  gpus: GpuLive[];
}

export interface GpuLive {
  name: string;
  vendor: string;
  tempC: number | null;
  utilPercent: number | null;
  powerW: number | null;
  fanPercent: number | null;
  memUsedMb: number | null;
  memTotalMb: number | null;
  /** Power limit the driver enforces and the card's stock one (NVIDIA; older agents: absent). */
  powerLimitW?: number | null;
  powerStockW?: number | null;
}

/**
 * What outside Erebor slows mining down: other miners here ("name (pid)"), a card held
 * below stock power ([limit, stock] W), Erebor's limit the driver refused ([set, enforced] W).
 */
export interface Outside {
  otherMiners: string[];
  gpuPowerCapped: [number, number] | null;
  /** Absent from older agents. */
  gpuLimitIgnored?: [number, number] | null;
  /** How to fix it on that computer: "allow" (Linux, once) or "admin" (Windows, UAC now). */
  gpuLimitFix?: "allow" | "admin" | null;
}

export interface Status {
  demo: boolean;
  state: RunState;
  error: string | null;
  target: Target;
  miner: MinerInfo | null;
  stats: MinerStats | null;
  sessionStarted: number | null;
  sessionSecs: number;
  devfee: DevFeeStatus;
  xmrigDonatePercent: number;
  poolFeePercent: number | null;
  hardware: LiveHardware;
  powerSource: EnergySource;
  powerW: number | null;
  earnings24h: Earnings;
  market: Market;
  job: JobStatus | null;
  alerts: Alert[];
  restartInSecs: number | null;
  startBlocker: string | null;
  coin: Coin;
  autoCoin: boolean;
  projection: Projection | null;
  mined: { coin: string; amount: number; secs: number }[];
  /** `mined` valued in BTC at today's prices (what Kryptex/unMineable pay out). */
  minedBtc: number | null;
  advice: Advice;
  /** Mining is on but waiting for this. */
  held: "in_use" | "unprofitable" | null;
  /** Absent from older agents. */
  outside?: Outside;
  /** What a kWh costs for mining right now. */
  energyPrice: number | null;
  /** Watts exported by the meter (negative = importing). */
  solarExportW: number | null;
  solarError: string | null;
  /** Same order as `hardware.gpus`. */
  gpus: { hashrate: number | null; expected: number | null }[];
  idleSecs: number | null;
  /** Stopped for a while: seconds until it starts again by itself. */
  resumeInSecs: number | null;
}

/** What earns the most BTC on this PC: coin (once measured) and how to be paid. */
export interface Advice {
  device: "cpu" | "gpu";
  coin: Coin | null;
  payout: "kryptex" | "bitcoin";
  btcPerDay: number | null;
  currentBtcPerDay: number | null;
}

export interface Projection {
  hashrate: number;
  live: boolean;
  btcPerDay: number;
  valuePerDay: number | null;
  energyCostPerDay: number | null;
  netPerDay: number | null;
}

export interface GpuInfo {
  name: string;
  vendor: string | null;
  driver: string | null;
  vramMb: number | null;
  source: string;
}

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

export interface PoolInfo {
  id: string;
  name: string;
  host: string;
  port: number;
  tls: boolean;
  feePercent: number;
  website: string;
  apiBase: string;
}

export interface PoolAccount {
  unpaidXmr: number | null;
  paidXmr: number | null;
  poolHashrate: number | null;
  validShares: number | null;
  invalidShares: number | null;
  payments: { ts: number; amountXmr: number; txHash: string | null }[];
}

export interface SeriesPoint {
  ts: number;
  hashrate: number | null;
  userXmr: number;
  userBtc: number;
  energyWh: number | null;
  tempC: number | null;
}

export interface StatsReport {
  from: number;
  to: number;
  hash: {
    avg: number | null;
    max: number | null;
    accepted: number;
    rejected: number;
  };
  earnings: Earnings;
  series: SeriesPoint[];
  sessions: {
    id: number;
    started: number;
    ended: number | null;
    endReason: string | null;
    miner: string;
    pool: string;
  }[];
}

export type WalletError =
  | {
      code: "empty" | "invalid_characters" | "invalid_length";
    }
  | {
      code: "invalid_encoding" | "unknown_prefix" | "bad_checksum" | "kryptex_only";
    }
  | { code: "wrong_network"; network: string };

export interface AddressInfo {
  network: "mainnet" | "testnet" | "stagenet";
  kind: "standard" | "integrated" | "subaddress" | "kryptex" | "bitcoin" | "converted";
}

/** `recognise_wallet`: main payout (`payout` set) or the coins the address fits. */
export interface Recognised {
  wallet: string;
  payout: "kryptex" | "bitcoin" | "converted" | null;
  coins: string[];
}

/** Inside the Erebor app (Tauri) rather than a plain browser (tests, dev preview). */
export const inApp = () => "__TAURI_INTERNALS__" in window;

/** Open a link in the system browser (a new tab in the browser-only dev UI). */
export function openExternal(url: string) {
  if (inApp()) openUrl(url).catch(() => {});
  else window.open(url, "_blank", "noopener");
}

/** One engine command (own engine, or the `erebor` agent running on this computer). */
function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>("call", { cmd, args });
}

/**
 * Whose device controller the Devices pages use: this computer's (`null`), or the always-on
 * one of a paired computer (a farm's control box), by its device id. Kept on this computer.
 */
let controller: string | null = (() => {
  try {
    return localStorage.getItem("erebor.controller");
  } catch {
    return null;
  }
})();
export const controllerId = () => controller;
export const setController = (id: string | null) => {
  controller = id;
  try {
    if (id == null) localStorage.removeItem("erebor.controller");
    else localStorage.setItem("erebor.controller", id);
  } catch {
    // Private storage off: the choice lasts until the app closes.
  }
};

/** A `fleet_*` command for the controller in use. */
function devices<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return controller == null
    ? call<T>(cmd, args)
    : call<T>("fleet_controller", { id: controller, cmd, args: args ?? null });
}

/** Computer the pages are showing: `null` = this one, else a device id (`fleet_engine`). */
let target: string | null = null;

/** One computer's status whatever is shown: this one (null) or another by id. */
export const statusOf = (id: string | null) =>
  id == null
    ? call<Status>("get_status")
    : devices<Status>("fleet_engine", { id, cmd: "get_status", args: null });
export const setTarget = (id: string | null) => {
  target = id;
};

/** An engine command for the selected computer. Every `api` call goes through here. */
function engine<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return target == null
    ? call<T>(cmd, args)
    : devices<T>("fleet_engine", { id: target, cmd, args: args ?? null });
}

/** This computer's own config, whatever is selected (language and theme live there). */
export const own = {
  getConfig: () => call<AppConfig>("get_config"),
  updateConfig: (config: AppConfig) => call<AppConfig>("update_config", { config }),
  testNotify: () => call<void>("test_notify"),
  /** Before this app updates itself: its mining resumes in the new version. */
  prepareUpdate: () => call<void>("prepare_update"),
  /** Let Erebor set the GPU power limit (Linux: password window once; Windows: UAC now). */
  allowGpuPower: () => call<void>("allow_gpu_power"),
};

/** This app only: start at login. */
export const local = {
  loginItem: () => invoke<boolean>("login_item"),
  setLoginItem: (enabled: boolean) => invoke<void>("set_login_item", { enabled }),
};

/** Launch hand-off (main.rs `launch_ready`): this window is ready to be shown. */
export const launchReady = () => invoke<void>("launch_ready").catch(() => {});

/** The macOS menu bar panel (src-tauri/src/panel.rs): size, hide, open a page, quit. */
export const trayPanel = (
  action: "fit" | "hide" | "open" | "quit",
  args: { height?: number; page?: string; id?: string } = {},
) => invoke<void>("panel", { action, ...args }).catch(() => {});

export const api = {
  appInfo: () => engine<AppInfo>("app_info"),
  getConfig: () => engine<AppConfig>("get_config"),
  updateConfig: (config: AppConfig) => engine<AppConfig>("update_config", { config }),
  validateWallet: (address: string) => engine<AddressInfo>("validate_wallet", { address }),
  recogniseWallet: (address: string) => engine<Recognised>("recognise_wallet", { address }),
  coinOptions: () => engine<CoinOption[]>("coin_options"),
  validateCoinWallet: (coin: string, address: string) =>
    engine<void>("validate_coin_wallet", { coin, address }),
  poolCatalog: () => engine<PoolInfo[]>("pool_catalog"),
  checkPool: (host: string, port: number) => engine<number>("check_pool", { host, port }),
  poolAccount: () => engine<PoolAccount>("pool_account"),
  detectHardware: () => engine<HardwareInfo>("detect_hardware"),
  installMiner: (kind: MinerKind = "xmrig") => engine<void>("install_miner", { kind }),
  allowInDefender: () => engine<AppConfig>("allow_in_defender"),
  selectMiner: (path: string, kind: MinerKind = "xmrig") =>
    engine<AppConfig>("select_miner", { path, kind }),
  runBenchmark: () => engine<void>("run_benchmark"),
  cancelJob: () => engine<void>("cancel_job"),
  startMining: () => engine<void>("start_mining"),
  stopMining: () => engine<void>("stop_mining"),
  resumeMining: () => engine<void>("resume_mining"),
  getStatus: () => engine<Status>("get_status"),
  getLogs: () => engine<string[]>("get_logs"),
  /** The engine's last 5 minutes of live readings (oldest first) and its clock (ms). */
  readings: () => engine<{ now: number; readings: Omit<Sample, "gap">[] }>("readings"),
  /** Statistics for the `rangeSecs` before `to` (unix seconds; default now). */
  getStats: (rangeSecs: number, to?: number) =>
    engine<StatsReport>("get_stats", { rangeSecs, to: to ?? null }),
  exportConfig: () => engine<string>("export_config"),
  /** Before an app update restarts Erebor: mining resumes in the new version. */
  prepareUpdate: () => engine<void>("prepare_update"),
  stopFor: (minutes: number) => engine<void>("stop_for", { minutes }),
  testNotify: () => engine<void>("test_notify"),
  tunePower: () => engine<void>("tune_power"),
  coinPools: () => engine<Record<string, CoinPool[]>>("coin_pools"),
  /** Writes the CSV to Downloads and returns its path. */
  saveCsv: (rangeSecs: number) => engine<string>("save_csv", { rangeSecs }),
  deleteAllData: () => engine<AppConfig>("delete_all_data"),
  dataDir: () => engine<string>("data_dir"),
};

// ---------- devices managed from here (crates/erebor-core/src/controller.rs) ----------

export type DeviceKind = "local_pc" | "remote_pc" | "server" | "gpu_rig" | "cpu_rig" | "asic";
export type Conn = "online" | "offline" | "connecting" | "unreachable" | "unauthorized";
export type MiningState = "idle" | "starting" | "mining" | "stopping" | "error" | "maintenance";

/** Whether an action works on a device; `reason` is an error code when it doesn't. */
export interface Capability {
  supported: boolean;
  reason: string | null;
}

export interface DeviceActions {
  start: Capability;
  stop: Capability;
  restart: Capability;
  configure: Capability;
  setPool: Capability;
  remove: Capability;
  rename: Capability;
}

export interface DeviceRow {
  id: string;
  kind: DeviceKind;
  name: string;
  address: string;
  group: number | null;
  groupName: string | null;
  tags: string[];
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
  /** Price per kWh behind `costDay` and where it is set: a computer only has its own
   * (Energy settings); an ASIC's is set on it, its group or for all of them. */
  energyPrice: number | null;
  priceFrom: "computer" | "device" | "group" | "fleet" | null;
  /** Temperature it is warned at and its other alert thresholds: each device's own. */
  maxTempC: number | null;
  alerts: Alerts | null;
  currency: string;
  accepted: number;
  rejected: number;
  lastSeen: number | null;
  gateway: string | null;
  actions: DeviceActions;
  /** What needs looking at, judged by the engine with the alerts' rules; null: fine. */
  issue: DeviceIssue | null;
}

/** `value`: the reading behind it (°C for "hot", % for "rejected", money a day for "loss"). */
export interface DeviceIssue {
  level: "err" | "warn";
  code: "offline" | "conn" | "mining_error" | "hot" | "error" | "rejected" | "loss";
  value: number | null;
}

export interface FleetOverview {
  total: number;
  online: number;
  offline: number;
  mining: number;
  simulated: number;
  powerW: number;
  powerMeasuredW: number;
  powerDevices: number;
  /** Summed per algorithm only: hashrates of different algorithms never add up. */
  hashrate: { algo: string; hashrate: number; devices: number }[];
  money: {
    currency: string;
    revenueDay: number | null;
    costDay: number | null;
    netDay: number | null;
  }[];
}

export interface DeviceGroup {
  id: number;
  name: string;
  energyPrice: number | null;
}

export interface FleetList {
  overview: FleetOverview;
  /** Devices that count towards the licence, and how many are free. */
  licence: { devices: number; free: number };
  devices: DeviceRow[];
  groups: DeviceGroup[];
  /** This installation's certificate fingerprint (short form). */
  identity: string;
}

export interface AsicPoolSpec {
  url: string;
  user: string;
  password: string;
}

export interface MiningProfile {
  id: number;
  name: string;
  /** Partial configuration merged into each computer's. */
  config: Record<string, unknown>;
  asic: AsicPoolSpec | null;
  algo: string | null;
  start: boolean;
}

export interface OpResult {
  id: string;
  name: string;
  state: "completed" | "failed" | "skipped" | "rolled_back";
  error: string | null;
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

/** When a device raises an alert, against its own recent average (`config::Alerts`). */
export interface Alerts {
  hashrateDropPercent: number;
  powerRisePercent: number;
  rejectedPercent: number;
  cooldownMinutes: number;
  /** ASICs only: a computer is warned at `safety.maxTempC`. */
  maxTempC?: number | null;
}

export interface FleetSettings {
  currency: string;
  energyPrice: number | null;
  retentionDays: number;
  discovery: boolean;
  /** Sleep (or slow) the ASICs while a kWh costs more than `above`. */
  curtail: { enabled: boolean; above: number; lowPower: boolean };
}

export interface FleetHistory {
  bucketSecs: number;
  points: {
    ts: number;
    powerW: number | null;
    tempMax: number | null;
    revenueDay: number | null;
    costDay: number | null;
  }[];
  hashrate: Record<string, { ts: number; hashrate: number }[]>;
}

export interface AsicPool {
  index: number;
  url: string;
  user: string;
  status: string;
  active: boolean;
  priority: number;
  accepted: number;
  rejected: number;
}

export interface AsicStatus {
  id: string;
  host: string;
  port: number;
  name: string;
  vendor: "antminer" | "whatsminer" | "cgminer";
  model: string | null;
  firmware: string | null;
  apiVersion: string | null;
  simulated: boolean;
  online: boolean;
  error: string | null;
  algo: string | null;
  hashrate: number | null;
  hashrateAvg: number | null;
  accepted: number;
  rejected: number;
  hardwareErrors: number;
  uptimeSecs: number | null;
  boards: {
    index: number;
    hashrate: number | null;
    tempC: number | null;
    chipTempC: number | null;
    chips: number | null;
  }[];
  fansRpm: number[];
  tempMaxC: number | null;
  powerW: number | null;
  pools: AsicPool[];
}

/** This computer's own controller, whichever one the Devices pages use. */
export const ownFleet = {
  list: () => call<FleetList>("fleet_list"),
};

export const fleet = {
  /** `qrSvg`: the code as a QR for Erebor Mobile (`erebor://pair?code=…`). */
  pairThisComputer: () =>
    call<{ code: string; expiresAt: number; qrSvg?: string | null }>("desktop_pair"),
  list: () => devices<FleetList>("fleet_list"),
  /** `address` empty: the code alone finds the computer, from any network. */
  addAgent: (address: string, code: string, kind?: DeviceKind) =>
    devices<unknown>("fleet_add_agent", { address, code, kind }),
  addAsic: (host: string, port: number | null, name: string | null, via: string | null) =>
    devices<unknown>("fleet_add_asic", { host, port, name, via }),
  /** ASICs on the network of `via` (a paired computer) or of this one, each already read. */
  scan: (via: string | null, cidr: string | null = null) =>
    devices<AsicStatus[]>("fleet_scan", { cidr, via }),
  remove: (id: string) => devices<void>("fleet_remove", { id }),
  rename: (id: string, name: string) => devices<void>("fleet_rename", { id, name }),
  setKind: (id: string, kind: DeviceKind) => devices<void>("fleet_set_kind", { id, kind }),
  setPrice: (id: string, price: number | null) => devices<void>("fleet_set_price", { id, price }),
  /** An ASIC's alert thresholds (a computer's are in its config). */
  setAlerts: (id: string, alerts: Alerts) => devices<void>("fleet_set_alerts", { id, alerts }),
  /** ASIC-only actions (Antminer web interface, WhatsMiner API 2), a result per device. */
  asicAction: (
    ids: string[],
    action: { action: "powerMode"; low: boolean } | { action: "locate"; on: boolean },
  ) => devices<OpResult[]>("fleet_asic_action", { ids, action }),
  /** The farm's ASIC logins: which users are set (never the passwords), or new ones. */
  asicLogin: (set?: {
    antminer?: { user: string; password: string };
    whatsminer?: { user: string; password: string };
  }) =>
    devices<{ antminer: string | null; whatsminer: string | null }>("fleet_asic_login", set ?? {}),
  mining: (ids: string[], action: "start" | "stop" | "restart") =>
    devices<OpResult[]>("fleet_mining", { ids, action }),
  /** An unsaved profile (change pool, wallet…), checked and applied the same way. */
  applyPatch: (ids: string[], profile: Omit<MiningProfile, "id">) =>
    devices<OpResult[]>("fleet_apply", { ids, profile: { id: 0, ...profile } }),
  assignGroup: (ids: string[], group: number | null) =>
    devices<number>("fleet_assign_group", { ids, group }),
  tag: (ids: string[], tags: string[], remove = false) =>
    devices<void>("fleet_tag", { ids, tags, remove }),
  saveGroup: (group: DeviceGroup) => devices<DeviceGroup>("fleet_save_group", { group }),
  deleteGroup: (id: number) => devices<void>("fleet_delete_group", { id }),
  profiles: () => devices<MiningProfile[]>("fleet_profiles"),
  saveProfile: (profile: MiningProfile) =>
    devices<MiningProfile>("fleet_save_profile", { profile }),
  deleteProfile: (id: number) => devices<void>("fleet_delete_profile", { id }),
  config: (id: string) => devices<AppConfig>("fleet_config", { id }),
  setConfig: (id: string, config: AppConfig) =>
    devices<unknown>("fleet_set_config", { id, config }),
  query: <T>(
    id: string,
    cmd: "logs" | "coins" | "stats" | "miners" | "telemetry" | "asic" | "audit",
    args?: unknown,
  ) => devices<T>("fleet_query", { id, cmd, args }),
  history: (id: string | null, rangeSecs: number) =>
    devices<FleetHistory>("fleet_history", { id, rangeSecs }),
  events: (sinceId = 0, limit = 200) => devices<FleetEvent[]>("fleet_events", { sinceId, limit }),
  settings: () => devices<FleetSettings>("fleet_settings"),
  setSettings: (settings: FleetSettings) =>
    devices<FleetSettings>("fleet_set_settings", { settings }),
  exportAll: (secrets = false) => devices<unknown>("fleet_export", { secrets }),
  importAll: (data: unknown) => devices<{ added: number }>("fleet_import", { data }),
  /** Machines from a CSV (`address,name,group,tags,price,via`), one result per row. */
  importCsv: (csv: string) =>
    devices<{ added: number; skipped: { line: number; address: string; error: string }[] }>(
      "fleet_import_csv",
      { csv },
    ),
};

/** A system notification from the window (test button, updater); asks permission once. */
export async function systemNotify(title: string, body: string) {
  if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted")
    throw "notify_denied";
  sendNotification({ title, body });
}

/** Normalise any thrown command error into a string code/message. */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "code" in e) return String((e as { code: string }).code);
  return e instanceof Error ? e.message : String(e);
}
