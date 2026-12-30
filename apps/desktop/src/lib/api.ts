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

export type MinerKind = "xmrig" | "srbminer" | "lolminer";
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
  /** Kryptex endpoint. */
  host: string;
  port: number;
  minerFeePercent: number;
  unmineableHost: string;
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
  /** After electricity: what the automatic choice compares. Absent from older agents. */
  netPerDay?: number | null;
  /** Measured speed when it is far below what this card usually does. */
  doubtfulHashrate?: number | null;
}

/** What a coin is worth per day here: after electricity when it is known. */
export const dayValue = (o: CoinOption) => o.netPerDay ?? o.valuePerDay;

export interface AppConfig {
  version: number;
  onboardingCompleted: boolean;
  demoMode: boolean;
  /** "en": the only one. An agent from before may still say another. */
  language: string;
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
    currency: string;
    /** Prices from the user's bill by time of day; the first match wins. */
    bands: PriceBand[];
    /** Day-ahead market price for a zone plus a surcharge (set from the CLI). */
    dynamic: { enabled: boolean; zone: string; surcharge: number };
    /** Watts of the rest of a computer that stays on only to mine. Older agents: missing. */
    otherWatts?: number;
    stopIfUnprofitable: boolean;
    minProfitPerDay: number;
  };
  schedule: {
    enabled: boolean;
    startMinute: number;
    endMinute: number;
    days: boolean[];
    /** Outside these hours it hibernates. Older agents: missing. */
    hibernate?: boolean;
  };
  benchmark: {
    hashrate: number;
    threadsPercent: number;
    durationSecs: number;
    at: number;
    minerVersion: string | null;
  } | null;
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
  /** macOS: only in the menu bar, also with the window open. Older agents: missing. */
  hideFromDock?: boolean;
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
  /** P2Pool: read what the address was paid from p2pool.observer. */
  observer?: boolean;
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

export interface Notify {
  telegramToken: string;
  telegramChat: string;
  /** POSTed a JSON message per problem (or digest). */
  webhook: string;
  /** System notifications from the desktop app. */
  desktop: boolean;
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
  /** The part of `netBtc` the pool confirmed; missing on an Erebor from before it. */
  confirmedBtc?: number;
  /** The part whose work the pool measured (Kryptex accounts: their balance is private). */
  measuredBtc?: number;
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
  /** One BTC in each currency; `payouts`: BTC a coin unMineable pays in is worth. Older
   *  agents only know the first two. */
  btc: {
    eur: number;
    usd: number;
    rates?: Record<string, number>;
    payouts?: Record<string, number>;
  } | null;
  updated: number | null;
  error: string | null;
}

export interface LiveHardware {
  cpuUsage: number;
  memUsedBytes: number;
  memTotalBytes: number;
  cpuTempC: number | null;
  powerW: number | null;
  /** `powerW` is the whole computer's (MacBooks). */
  powerWhole?: boolean;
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
  mined: { coin: string; amount: number; confirmed?: number; secs: number }[];
  /** `mined` valued in BTC at today's prices (what Kryptex/unMineable pay out). */
  minedBtc: number | null;
  minedBtcConfirmed?: number | null;
  advice: Advice;
  /** Mining is on but waiting for this. */
  held: "in_use" | "app" | "unprofitable" | null;
  /** Absent from older agents. */
  outside?: Outside;
  /** Speed as a percentage of normal, while the card mines slower than that. */
  slowPercent?: number | null;
  /** What a kWh costs for mining right now. */
  energyPrice: number | null;
  /** Watts exported by the meter (negative = importing). */
  /** Same order as `hardware.gpus`. */
  gpus: { hashrate: number | null; expected: number | null }[];
  idleSecs: number | null;
  /** Stopped for a while: seconds until it starts again by itself. */
  resumeInSecs: number | null;
  /** "Mine now": seconds until the rules count again. Absent from older agents. */
  rulesOffSecs?: number | null;
  /** About to hibernate: seconds left, 0 while it goes off. Absent from older agents. */
  hibernateInSecs?: number | null;
  /** Installed miners an antivirus took away (quarantined or refused to run). */
  blocked: MinerKind[];
}

/** `blocker`: why it can't hibernate, as an error code. */
export interface HibernateInfo {
  blocker: string | null;
  /** Linux without a swap for it: suspends to memory instead. */
  suspends: boolean;
  /** On a network cable: another computer can wake it. */
  wired: boolean;
  /** The system says when somebody uses it. */
  seesUse: boolean;
}

export interface AntivirusInfo {
  /** Active antivirus products (Windows Security Center); empty elsewhere. */
  products: string[];
  minersDir: string;
  /** The miners folder is already excluded from Defender through Erebor. */
  excluded: boolean;
}

/** What earns the most BTC on this PC: coin (once measured) and how to be paid. */
export interface Advice {
  device: "cpu" | "gpu";
  coin: Coin | null;
  payout: "kryptex" | "bitcoin";
  btcPerDay: number | null;
  currentBtcPerDay: number | null;
  /** What moving to it adds, electricity included (%). Absent from older agents. */
  gainPercent?: number | null;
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

/** `recognise_wallet`: main payout (`payout` set) or the coins the address fits. */
export interface Recognised {
  wallet: string;
  payout: "kryptex" | "bitcoin" | "converted" | null;
  coins: string[];
}

/** `engine/discover.rs`: the person's own figures. */
export interface Assumptions {
  pricePerKwh?: number | null;
  /** The price field is empty: don't fall back on the settings'. */
  noPrice?: boolean;
  currency?: string;
  hoursPerDay?: number;
  otherWatts?: number;
}
export type Known = "measured" | "estimated" | "simulated";
/** 30 days of one coin, in the currency asked for. `null`: nobody knows it. */
export interface CoinMonth {
  coin: Coin;
  hashrate: number;
  speed: Known;
  watts: number | null;
  draw: Known | null;
  btc: number;
  grossBtc: number;
  value: number | null;
  energyCost: number | null;
  net: number | null;
  breakEven: number | null;
  poolFeePercent: number;
  minerFeePercent: number;
  ereborFeePercent: number;
}
export interface Discovery {
  demo: boolean;
  device: "cpu" | "gpu";
  cards: { name: string; counted: boolean }[];
  currency: string;
  pricePerKwh: number | null;
  hoursPerDay: number;
  otherWatts: number;
  /** The measured draw is the whole computer's. */
  wholeComputer?: boolean;
  monthDays: number;
  /** Best first. */
  coins: CoinMonth[];
  missing:
    | "loading"
    | "offline"
    | "unknown_gpu"
    | "unsupported_gpu"
    | "not_measured"
    | "unsupported"
    | null;
  marketUpdated: number | null;
  marketStale: boolean;
}

/** `engine/payouts.rs`: one place earnings pile up before they are paid. */
export interface Payout {
  /** The same from every computer paid there. */
  key: string;
  provider: string;
  name: string;
  currency: string;
  address: string;
  coin: string | null;
  threshold: number | null;
  /** Paid when asked for, not by itself. */
  manual: boolean;
  url: string | null;
  /** "none": the pool publishes no balance. */
  api: unknown;
  current: boolean;
  simulated: boolean;
  /** The pool's own figure. */
  balance: number | null;
  unconfirmed: number | null;
  asOf: number | null;
  error: string | null;
  /** Erebor's own count, never the pool's. */
  estimate: number | null;
  mined: number | null;
  minedSince: number | null;
  perDay: number | null;
  perDayFromPool: boolean;
  progress: { percent: number; remaining: number; etaDays: number | null } | null;
  /** One unit in `priceCurrency`. */
  price: number | null;
  priceCurrency: string;
  payments: { ts: number; amount: number; tx: string | null }[];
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

/** Computer the pages are showing: `null` = this one, else a device id (`fleet_engine`). */
let target: string | null = null;

/** An engine command for one computer, whichever is shown: this one ("local") or another. */
function engineOf<T>(id: string, cmd: string, args?: Record<string, unknown>): Promise<T> {
  return id === "local"
    ? call<T>(cmd, args)
    : call<T>("fleet_engine", { id, cmd, args: args ?? null });
}

/** What the pages about every computer read and change, by device id. */
export const on = {
  status: (id: string) => engineOf<Status>(id, "get_status"),
  config: (id: string) => engineOf<AppConfig>(id, "get_config"),
  updateConfig: (id: string, config: AppConfig) =>
    engineOf<AppConfig>(id, "update_config", { config }),
  coinOptions: (id: string) => engineOf<CoinOption[]>(id, "coin_options"),
  /** What the miner printed in one of its sessions; empty when it was not kept. */
  sessionLog: (id: string, session: number) =>
    engineOf<string[]>(id, "session_log", { id: session }),
  /** Statistics for the `rangeSecs` before `to`; its series has 60 buckets from the start. */
  stats: (id: string, rangeSecs: number, to?: number) =>
    engineOf<StatsReport>(id, "get_stats", { rangeSecs, to: to ?? null }),
  payouts: (id: string) => engineOf<Payout[]>(id, "payouts"),
  tunePower: async (id: string) => {
    if (id === "local") await own.ensureGpuPower();
    await engineOf<void>(id, "tune_power");
  },
};
export const setTarget = (id: string | null) => {
  target = id;
};

/** An engine command for the selected computer. Every `api` call goes through here. */
function engine<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return engineOf<T>(target ?? "local", cmd, args);
}

/** This computer's own config, whatever is selected (language and theme live there). */
export const own = {
  getConfig: () => call<AppConfig>("get_config"),
  updateConfig: (config: AppConfig) => call<AppConfig>("update_config", { config }),
  testNotify: () => call<void>("test_notify"),
  /** Settings, history and miners of this computer; the paired ones stay. */
  deleteAllData: () => call<AppConfig>("delete_all_data"),
  /** Before this app updates itself: its mining resumes in the new version. */
  prepareUpdate: () => call<void>("prepare_update"),
  /** Let Erebor set the GPU power limit (Linux: password window once; Windows: UAC now). */
  allowGpuPower: () => call<void>("allow_gpu_power"),
  /** The password window right when a power limit needs it; nothing if already allowed. */
  ensureGpuPower: async () => {
    if (await call<boolean>("gpu_power_needs_allow")) await call<void>("allow_gpu_power");
  },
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
  recogniseWallet: (address: string) => engine<Recognised>("recognise_wallet", { address }),
  coinOptions: () => engine<CoinOption[]>("coin_options"),
  /** Forget a coin's measured speed: it is measured again the next time it is mined. */
  remeasureCoin: (coin: string) => engine<void>("remeasure_coin", { coin }),
  validateCoinWallet: (coin: string, address: string) =>
    engine<void>("validate_coin_wallet", { coin, address }),
  poolCatalog: () => engine<PoolInfo[]>("pool_catalog"),
  checkPool: (host: string, port: number) => engine<number>("check_pool", { host, port }),
  detectHardware: () => engine<HardwareInfo>("detect_hardware"),
  installMiner: (kind: MinerKind = "xmrig") => engine<void>("install_miner", { kind }),
  /** Every miner that is behind, now: also while mining (it restarts on the new build). */
  updateMiners: () => engine<void>("update_miners"),
  allowInDefender: () => engine<AppConfig>("allow_in_defender"),
  antivirusInfo: () => engine<AntivirusInfo>("antivirus_info"),
  /** Exclude the miners folder from Defender (optional, UAC), download the blocked
   *  miners again and resume mining. */
  repairMiners: (allowDefender: boolean) => engine<void>("repair_miners", { allowDefender }),
  selectMiner: (path: string, kind: MinerKind = "xmrig") =>
    engine<AppConfig>("select_miner", { path, kind }),
  /** What this computer can earn a month; what is left out comes from its settings. */
  discover: (a: Assumptions = {}) => engine<Discovery>("discover", { ...a }),
  runBenchmark: () => engine<void>("run_benchmark"),
  cancelJob: () => engine<void>("cancel_job"),
  startMining: () => engine<void>("start_mining"),
  stopMining: () => engine<void>("stop_mining"),
  getStatus: () => engine<Status>("get_status"),
  /** The engine's last 5 minutes of live readings (oldest first) and its clock (ms). */
  readings: () => engine<{ now: number; readings: Omit<Sample, "gap">[] }>("readings"),
  /** Statistics for the `rangeSecs` before `to` (unix seconds; default now). */
  getStats: (rangeSecs: number, to?: number) =>
    engine<StatsReport>("get_stats", { rangeSecs, to: to ?? null }),
  /** Before an app update restarts Erebor: mining resumes in the new version. */
  prepareUpdate: () => engine<void>("prepare_update"),
  mineNow: (minutes: number) => engine<void>("mine_now", { minutes }),
  stopFor: (minutes: number) => engine<void>("stop_for", { minutes }),
  hibernateInfo: () => engine<HibernateInfo>("hibernate_info"),
  hibernateNow: () => engine<void>("hibernate_now"),
  cancelHibernate: () => engine<void>("cancel_hibernate"),
  /** Asks for an administrator, once. On the computer itself only. */
  allowHibernate: () => call<void>("allow_hibernate"),
  testNotify: () => engine<void>("test_notify"),
  tunePower: async () => {
    if (target == null) await own.ensureGpuPower();
    await engine<void>("tune_power");
  },
  coinPools: () => engine<Record<string, CoinPool[]>>("coin_pools"),
  /** Writes the CSV to Downloads and returns its path. */
  saveCsv: (rangeSecs: number) => engine<string>("save_csv", { rangeSecs }),
};

// ---------- devices managed from here (crates/erebor-core/src/controller.rs) ----------

export type DeviceKind = "local_pc" | "remote_pc" | "server";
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
  remove: Capability;
  rename: Capability;
  /** Wake-on-LAN. */
  wake?: Capability;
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
  /** Price per kWh behind `costDay`, from its own Energy settings. */
  energyPrice: number | null;
  /** Temperature it is warned at and its other alert thresholds: each device's own. */
  maxTempC: number | null;
  alerts: Alerts | null;
  currency: string;
  accepted: number;
  rejected: number;
  lastSeen: number | null;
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

export interface FleetList {
  overview: FleetOverview;
  /** Devices that count towards the licence, and how many are free. */
  licence: { devices: number; free: number };
  devices: DeviceRow[];
  /** This installation's certificate fingerprint (short form). */
  identity: string;
}

export interface OpResult {
  id: string;
  name: string;
  state: "completed" | "failed";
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
}

export interface FleetSettings {
  currency: string;
  /** 0: kept for good. */
  retentionDays: number;
  discovery: boolean;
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

export const fleet = {
  pairThisComputer: () => call<{ code: string; expiresAt: number }>("desktop_pair"),
  list: () => call<FleetList>("fleet_list"),
  /** `address` empty: the code alone finds the computer, from any network. */
  addAgent: (address: string, code: string, kind?: DeviceKind) =>
    call<unknown>("fleet_add_agent", { address, code, kind }),
  remove: (id: string) => call<void>("fleet_remove", { id }),
  rename: (id: string, name: string) => call<void>("fleet_rename", { id, name }),
  wake: (id: string) => call<void>("fleet_wake", { id }),
  /** Look again at once for the computers that do not answer. */
  refresh: () => call<void>("fleet_refresh"),
  mining: (ids: string[], action: "start" | "stop" | "restart") =>
    call<OpResult[]>("fleet_mining", { ids, action }),
  config: (id: string) => call<AppConfig>("fleet_config", { id }),
  setConfig: (id: string, config: AppConfig) => call<unknown>("fleet_set_config", { id, config }),
  query: <T>(
    id: string,
    cmd: "logs" | "coins" | "stats" | "miners" | "telemetry" | "audit",
    args?: unknown,
  ) => call<T>("fleet_query", { id, cmd, args }),
  history: (id: string | null, rangeSecs: number) =>
    call<FleetHistory>("fleet_history", { id, rangeSecs }),
  events: (sinceId = 0, limit = 200) => call<FleetEvent[]>("fleet_events", { sinceId, limit }),
  settings: () => call<FleetSettings>("fleet_settings"),
  setSettings: (settings: FleetSettings) => call<FleetSettings>("fleet_set_settings", { settings }),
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
