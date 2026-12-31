//! Orchestrates miner lifecycle, dev fee switching, sampling, safety rules and jobs.
//! The GUI calls into an `Arc<Mutex<Engine>>`; a background loop calls `tick()` every
//! `TICK` and a slower loop refreshes market data outside the lock.

use crate::coins::{self, BtcPrice, Coin, CoinMarket, Device};
use crate::config::{AppConfig, AUTO_COIN};
use crate::devfee::{self, DevFeeManager, DevFeeStatus, Ledger, Target};
use crate::earnings::{self, Earnings, EnergySource, Params};
use crate::energy;
use crate::hardware::{self, HardwareInfo, LiveHardware, Monitor};
use crate::miner::{
    DemoMiner, LaunchSpec, MinerAdapter, MinerInfo, MinerKind, MinerStats, PoolTarget,
};
use crate::notify;
use crate::pools::{self, NetworkStats, Price};
use crate::store::{HashStats, Sample, SeriesPoint, Session, Store};
use crate::wallet::AddressKind;
use crate::{install, now_unix, wallet, xmrig};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

mod coin_choice;
mod discover;
mod jobs;
mod lifecycle;
mod payouts;
mod settings;
mod sleep;
#[cfg(test)]
mod tests;
mod tick;
mod usage;
mod views;

pub use discover::{look, Assumptions, Card, CoinMonth, Discovery, Known};
pub use jobs::{repair_miners, spawn_benchmark, spawn_install, spawn_loops, spawn_updates};
pub use payouts::Payout;

const TICK: Duration = Duration::from_secs(2);
/// Blockers an own wallet for the coin removes (the others are about this PC).
const PAYOUT_BLOCKERS: [&str; 3] = [
    "wallet_missing",
    "kryptex_or_btc_required",
    "own_wallet_required",
];
/// How often the miners' new releases are looked for.
const MINER_RELEASES_EVERY: Duration = Duration::from_secs(6 * 3600);
/// A miner that never reaches a speed in this time doesn't work.
const NO_SPEED_AFTER: Duration = Duration::from_secs(600);
/// Larger gaps (sleep, suspended process) are not counted as mining time.
const MAX_TICK_GAP: f64 = 10.0;
const SAMPLE_SECS: f64 = 10.0;
const HOT_TICKS_TO_STOP: u32 = 3;
const MAX_AUTO_RESTARTS: u32 = 3;
/// How long samples keep their 10-second detail; then 15-minute averages, for good.
const DETAIL_DAYS: i64 = 90;
const BENCHMARK_SECS: u64 = 90;
/// Automatic choice: how often to re-check profitability, and the gain needed to switch, as
/// a share of what the current coin brings in. Not a ratio of the two nets: those can be
/// zero or negative.
const REEVAL_SECS: u64 = 1800;
const SWITCH_GAIN: f64 = 0.10;
/// A profitability change must hold this long before mining waits or resumes.
const ECON_STEADY: Duration = Duration::from_secs(180);
const IDLE_POLL: Duration = Duration::from_secs(5);
const OUTSIDE_POLL: Duration = Duration::from_secs(60);
/// How long after a run starts (or a limit is set) that check waits: the card's readings
/// lag a few seconds, and the limit just replaced would pass for one the driver refused.
const OUTSIDE_SETTLE: Duration = Duration::from_secs(15);

/// What outside Erebor slows its mining down: other miners on this computer ("name
/// (pid)"), a graphics card held below its stock power by someone else (limit, stock W),
/// and Erebor's own power limit the driver didn't apply (set, enforced W): only an
/// administrator may change it, and the miner runs as the user.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outside {
    pub other_miners: Vec<String>,
    pub gpu_power_capped: Option<(f64, f64)>,
    pub gpu_limit_ignored: Option<(f64, f64)>,
    /// How to fix an ignored limit here: "allow" (Linux: let Erebor set it, once) or
    /// "admin" (Windows: apply it through the UAC prompt).
    pub gpu_limit_fix: Option<&'static str>,
}
/// GPU hashrate under this share of normal, for this long, means a stuck card: restarted.
const DROP_SHARE: f64 = 0.7;
const DROP_STEADY: Duration = Duration::from_secs(300);
/// Under this share it is slow: never learned as normal, and said after `SLOW_STEADY`.
const SLOW_SHARE: f64 = 0.9;
const SLOW_STEADY: Duration = Duration::from_secs(1800);
/// Weight of each reading (one a tick) in the learned speed: a spike barely moves it.
const LEARN_RATE: f64 = 0.02;
/// A measured speed under this share of the GPU table's is doubted: it counts only once
/// the coin has been mined for `DOUBT_CHECK` and is still that slow.
const DOUBT_SHARE: f64 = 0.5;
const DOUBT_CHECK: Duration = Duration::from_secs(600);
/// No pool connection for this long: switch to the backup pool.
const FAILOVER_AFTER: Duration = Duration::from_secs(180);
const PRIMARY_RETRY: Duration = Duration::from_secs(900);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunState {
    Stopped,
    Running,
    Paused,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Info,
    Warning,
    Error,
}

/// UI notification. `code` is translated by the GUI; `detail` is shown as-is.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    pub id: u64,
    pub ts: i64,
    pub level: Level,
    pub code: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Market {
    pub network: Option<NetworkStats>,
    pub price: Option<Price>,
    /// Per-coin network/price data (all catalog coins with complete data).
    pub coins: Vec<CoinMarket>,
    pub btc: Option<BtcPrice>,
    pub updated: Option<i64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStatus {
    pub kind: &'static str,
    pub progress: f64,
    pub done: bool,
    pub error: Option<String>,
    /// Benchmark: current hashrate; install: bytes downloaded.
    pub value: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AntivirusInfo {
    /// Display names of the active antivirus products (Windows only, else empty).
    pub products: Vec<String>,
    pub miners_dir: String,
    /// The user already excluded the miners folder from Defender through Erebor.
    pub excluded: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub demo: bool,
    pub state: RunState,
    pub error: Option<String>,
    pub target: Target,
    pub miner: Option<MinerInfo>,
    pub stats: Option<MinerStats>,
    pub session_started: Option<i64>,
    pub session_secs: f64,
    pub devfee: DevFeeStatus,
    pub xmrig_donate_percent: f64,
    pub pool_fee_percent: Option<f64>,
    pub hardware: LiveHardware,
    pub power_source: EnergySource,
    pub power_w: Option<f64>,
    pub earnings_24h: Earnings,
    pub market: Market,
    pub job: Option<JobStatus>,
    pub alerts: Vec<Alert>,
    pub restart_in_secs: Option<u64>,
    /// Why mining cannot start right now (error code), if anything.
    pub start_blocker: Option<String>,
    /// Coin being mined (or that would be mined on start).
    pub coin: Coin,
    pub auto_coin: bool,
    /// Expected earnings at the current (or last measured) speed; `None` without data.
    pub projection: Option<Projection>,
    /// Coins mined so far for the user, per coin (estimate from the work done).
    pub mined: Vec<crate::store::CoinAmount>,
    /// `mined` valued in BTC at today's prices (what Kryptex/unMineable pay out);
    /// coins without a market price are left out.
    pub mined_btc: Option<f64>,
    /// The part of `mined_btc` the pools confirmed.
    pub mined_btc_confirmed: Option<f64>,
    pub advice: Advice,
    /// Mining is on but waiting: "in_use" (idle-only mode), "app" (a listed program
    /// runs) or "unprofitable".
    pub held: Option<&'static str>,
    /// What a kWh costs for mining right now (bands, market price).
    pub energy_price: Option<f64>,
    /// One entry per `hardware.gpus` card, same order.
    pub gpus: Vec<GpuRow>,
    /// Installed miners the antivirus took away (see `blocked_miners`).
    pub blocked: Vec<MinerKind>,
    /// Dynamic tariff: today's prices per kWh (market + surcharge), `(start, price)`.
    pub spot_prices: Vec<(i64, f64)>,
    pub spot_error: Option<String>,
    /// The program that makes mining wait (`held == "app"`).
    pub running_app: Option<String>,
    /// What outside Erebor slows this computer's mining down right now.
    pub outside: Outside,
    /// Speed as a percentage of normal, while the graphics card mines slower than that.
    pub slow_percent: Option<f64>,
    /// Seconds without keyboard/mouse input; `None` when the system does not say.
    pub idle_secs: Option<u64>,
    /// Stopped for a while: seconds until mining starts again by itself.
    pub resume_in_secs: Option<u64>,
    /// About to hibernate: seconds left, 0 while it is going off.
    pub hibernate_in_secs: Option<u64>,
    /// "Mine now": seconds until the rules (idle, only when it pays, hours) count again.
    pub rules_off_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuRow {
    /// This card's share of the miner's hashrate (H/s).
    pub hashrate: Option<f64>,
    /// Typical hashrate of this model on the current coin (public GPU table).
    pub expected: Option<f64>,
}

/// What earns the most BTC on this PC: which coin, and how to be paid.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Advice {
    /// GPU when a usable graphics card is present, otherwise CPU.
    pub device: Device,
    /// Most profitable coin measured on this PC; `None` until speeds are measured.
    pub coin: Option<Coin>,
    /// Cheapest way to be paid in BTC for that coin: "kryptex" or "bitcoin" (unMineable).
    pub payout: &'static str,
    pub btc_per_day: Option<f64>,
    /// BTC/day of the current setup (chosen coin and payout), when measured.
    pub current_btc_per_day: Option<f64>,
    /// What moving to it adds after electricity, as a percentage of what the current
    /// setup brings in.
    pub gain_percent: Option<f64>,
}

/// Forward-looking estimate per day (×30 for a month in the UI), after pool, miner and
/// Erebor fees. Energy cost only when both power and electricity price are known.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Projection {
    pub hashrate: f64,
    /// True when based on the live hashrate, false when on the last measurement.
    pub live: bool,
    pub btc_per_day: f64,
    pub value_per_day: Option<f64>,
    pub energy_cost_per_day: Option<f64>,
    pub net_per_day: Option<f64>,
}

/// One thing mining a coin takes. `code` names it for the UI ("gpu", "no_gpu",
/// "miner_missing", "wallet_missing", …).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Requirement {
    /// "hardware", "system", "miner" or "payout".
    pub kind: &'static str,
    /// "ok", "missing" (blocks mining) or "warn" (works, with a catch).
    pub status: &'static str,
    pub code: &'static str,
}

/// One entry of the coin picker.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoinOption {
    pub coin: Coin,
    /// Why it cannot be mined here, if so ("no_gpu", "kryptex_or_btc_required", …).
    pub blocker: Option<&'static str>,
    /// Why the main payout alone could not reach it (its own wallet aside), if so.
    pub main_payout_blocker: Option<&'static str>,
    /// Place in the automatic choice's order (0: what it mines), when it is a candidate
    /// and can be compared. Same order as the switches, so lists never guess it.
    pub auto_rank: Option<usize>,
    /// Everything mining it takes on this PC, met or not (hardware, system, miner, payout).
    pub requirements: Vec<Requirement>,
    pub miner_installed: bool,
    /// Measured on this PC while mining it.
    pub hashrate: Option<f64>,
    pub btc_per_day: Option<f64>,
    pub value_per_day: Option<f64>,
    /// `value_per_day` minus electricity: what the automatic choice compares. `None`
    /// without a price per kWh or any measured draw.
    pub net_per_day: Option<f64>,
    /// Measured speed (H/s) when it is far below what this graphics card usually does.
    pub doubtful_hashrate: Option<f64>,
}

/// One tick's live readings, as the charts draw them: the engine keeps the last
/// `READINGS` (5 minutes), so a window that was hidden, or a computer shown again,
/// draws them without a hole.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSample {
    /// Unix time in milliseconds.
    pub ts: i64,
    pub cpu: f32,
    pub cpu_temp: Option<f32>,
    pub cpu_power: Option<f64>,
    /// The whole machine's draw, as the status's `power_w` (else the processor's).
    pub power: Option<f64>,
    /// While mining (paused or stopped: none).
    pub hash: Option<f64>,
    pub gpus: Vec<GpuSample>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GpuSample {
    pub util: Option<f32>,
    pub temp: Option<f32>,
    pub power: Option<f64>,
    pub hash: Option<f64>,
}

/// Ticks of readings kept: 2 s each, 5 minutes.
pub const READINGS: usize = 150;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsReport {
    pub from: i64,
    pub to: i64,
    pub hash: HashStats,
    pub earnings: Earnings,
    pub series: Vec<SeriesPoint>,
    pub sessions: Vec<Session>,
}

pub type Factory =
    Box<dyn Fn(&AppConfig, &Coin, &Path, usize) -> Result<Box<dyn MinerAdapter>, String> + Send>;

pub fn default_factory() -> Factory {
    Box::new(
        |cfg: &AppConfig,
         coin: &Coin,
         data_dir: &Path,
         threads: usize|
         -> Result<Box<dyn MinerAdapter>, String> {
            if cfg.demo_mode {
                return Ok(Box::new(DemoMiner::new(threads)));
            }
            let mc = cfg.miner_for(coin.miner);
            let p = mc.path.as_deref().ok_or("miner_not_configured")?;
            if !Path::new(p).exists() {
                return Err("blocked_by_antivirus".into()); // quarantined after install
            }
            let path = xmrig::validate_binary_path(p, coin.miner.dir_prefix())?;
            if let Some(expected) = &mc.sha256 {
                if xmrig::sha256_file(&path)? != *expected {
                    return Err("miner_binary_changed".into());
                }
            }
            let run = data_dir.join("run");
            Ok(match coin.miner {
                MinerKind::Xmrig => Box::new(xmrig::XmrigMiner::new(path, run, mc.version.clone())),
                kind => Box::new(crate::srbminer::ExternalMiner::new(
                    kind,
                    path,
                    run,
                    mc.version.clone(),
                )),
            })
        },
    )
}

fn xmr() -> &'static Coin {
    coins::find("XMR").expect("XMR in catalog")
}

fn has_mining_gpu(hw: &HardwareInfo) -> bool {
    crate::hardware::mining_gpu(&hw.gpus)
}

#[derive(Default)]
struct Acc {
    secs: f64,
    hash_secs: f64,
    hash_known_secs: f64,
    power_j: f64,
    power_secs: f64,
    /// Some of it was not measured.
    power_guessed: bool,
    temp_sum: f64,
    temp_n: u32,
    accepted: u64,
    rejected: u64,
}

pub struct Engine {
    data_dir: PathBuf,
    config: AppConfig,
    store: Store,
    monitor: Monitor,
    factory: Factory,
    miner: Option<Box<dyn MinerAdapter>>,
    state: RunState,
    error: Option<String>,
    session: Option<(i64, i64, Instant)>,
    devfee: DevFeeManager,
    /// Pool worker for project time: "erebor" + a random id made once per install, so
    /// the project can count active installs without knowing whose they are.
    project_worker: String,
    last_tick: Option<Instant>,
    acc: Acc,
    acc_target: Target,
    last_shares: (u64, u64),
    stats: Option<MinerStats>,
    api_failures: u32,
    /// This run reached a speed.
    hashed: bool,
    live: LiveHardware,
    market: Market,
    /// The last attempt to fetch it.
    market_at: Option<Instant>,
    /// When somebody last looked at the payouts: their balances are read more often then.
    payouts_asked: Option<Instant>,
    hot_ticks: u32,
    restart_attempts: u32,
    restart_at: Option<Instant>,
    started_by_schedule: bool,
    schedule_suppressed: bool,
    alerts: VecDeque<Alert>,
    alert_seq: u64,
    job: Arc<Mutex<Option<JobStatus>>>,
    cancel_job: Arc<AtomicBool>,
    /// Coin of the current (or last) run.
    coin: &'static Coin,
    coin_since: Option<Instant>,
    last_eval: Option<Instant>,
    /// Normal hashrate of this PC per coin id (H/s), persisted in the store. Slowdowns are
    /// never learned (`slow_down`), so it stays a reference; the speed now is in `stats`.
    hashrates: HashMap<String, f64>,
    /// How each of them was measured, persisted too.
    measures: HashMap<String, Measure>,
    hashrates_saved: Option<Instant>,
    /// Expected hashrate of this PC's GPUs per coin id, from the GPU table (H/s).
    estimates: HashMap<String, f64>,
    /// What they draw at that speed (W), from the same table.
    estimated_watts: HashMap<String, f64>,
    gpu_names: Vec<String>,
    /// All-time coins mined for the user: read from the store once (and after it changes),
    /// then kept up to date sample by sample, so status reads never scan the history.
    mined: Vec<crate::store::CoinAmount>,
    mined_loaded: bool,
    /// Up to when the pool was asked for the work it measured (`Engine::measure_due`).
    measured_to: i64,
    /// The last `READINGS` ticks' live readings, oldest first (bounded).
    readings: std::collections::VecDeque<LiveSample>,
    has_gpu: bool,
    /// Miner updates already announced ("srbminer-3.9.0"), so the notice is not repeated.
    update_notified: std::collections::HashSet<String>,
    /// A pinned GPU miner build exists for this OS/CPU.
    gpu_platform: bool,
    /// Mining is on but waiting for a condition to clear (see `hold_reason`).
    held: Option<&'static str>,
    /// Debounced "mining loses money at the current price", and since when the raw
    /// reading disagrees with it.
    econ_bad: bool,
    econ_flip: Option<Instant>,
    /// Draw measured while mining each coin (W), for decisions while not mining.
    watts: HashMap<String, f64>,
    /// Market prices (€/kWh, without surcharge) and when they were fetched.
    spot: Vec<(i64, f64)>,
    spot_error: Option<String>,
    spot_at: Option<Instant>,
    /// A program from `performance.pause_apps` that is running, polled like idle time.
    running_app: Option<String>,
    apps_at: Option<Instant>,
    apps_source: fn(&[String]) -> Option<String>,
    /// Other miners and a capped graphics card (`check_outside`), polled once a minute;
    /// which of them was already said this run.
    outside: Outside,
    outside_at: Option<Instant>,
    outside_said: (bool, bool, bool),
    others_source: fn(Option<u32>) -> Vec<String>,
    /// The cards' power limit through the driver (`gpu_power::set`); whether this run set it.
    power_setter: fn(Option<u32>) -> Result<(), String>,
    driver_limit: bool,
    /// Whether setting it needs the user's permission first (`gpu_power::needs_allow`).
    power_needs_allow: fn(&[String]) -> bool,
    idle: Option<u64>,
    idle_at: Option<Instant>,
    /// Failover: mining on the coin's backup pool, since when, and since when the pool
    /// connection is missing.
    on_backup: bool,
    backup_since: Option<Instant>,
    offline_since: Option<Instant>,
    /// Power-limit search in progress (see `start_tune`).
    tune: Option<Tune>,
    /// Expected hashrate per GPU model and coin (bundled, refreshed with market data).
    gpu_table: coins::GpuTable,
    /// Last push per alert code (rate limit).
    pushed: HashMap<String, Instant>,
    /// A coin picked while mining needs a miner that isn't installed yet: mining starts
    /// again once `spawn_install` has put it in place.
    start_after_install: bool,
    /// An antivirus had taken a miner away at the last tick (alert once per episode).
    was_blocked: bool,
    /// "Stop for a while": when to start again, and whether the schedule had started it.
    resume_at: Option<(Instant, bool)>,
    /// "Mine now": until when the rules that make mining wait are ignored.
    rules_off_until: Option<Instant>,
    /// The GPU is mining slower than normal (`slow_down`), and the last restart it caused.
    slow: Option<Slow>,
    drop_restart_at: Option<Instant>,
    /// Seconds without input (replaced in tests).
    idle_source: fn() -> Option<u64>,
    sleep: sleep::Sleep,
    /// Exclusive lock on the data dir: one engine (app or node) per computer.
    _lock: std::fs::File,
}

/// Conditions a learned hashrate holds for.
#[derive(Debug, Clone, Default, Serialize, serde::Deserialize)]
struct Measure {
    /// Miner version, intensity and power limit; empty when learned by an older Erebor.
    setup: String,
    /// Far below the GPU table, but mined long enough to believe it.
    checked: bool,
}

/// A stretch of mining below `SLOW_SHARE` of normal: one restart at most, said once.
struct Slow {
    coin: &'static str,
    /// Speed now, percent of normal.
    percent: f64,
    since: Instant,
    /// Since when it is below `DROP_SHARE` too.
    stuck: Option<Instant>,
    restarted: bool,
    said: bool,
}

/// Efficiency search: stock power first, then lower limits, each measured on the real
/// miner; the limit with the best net result wins.
struct Tune {
    /// Limit before the search, restored if it is cancelled.
    original: Option<u32>,
    /// Limits still to try after the current one (filled after the stock step).
    queue: Vec<u32>,
    current: Option<u32>,
    step_started: Instant,
    hash_sum: f64,
    watt_sum: f64,
    n: u32,
    /// (limit, hashrate, watts) per finished step.
    results: Vec<(Option<u32>, f64, f64)>,
}

/// Lower limits tried, as a share of the stock draw.
const TUNE_SHARES: [f64; 4] = [0.9, 0.8, 0.7, 0.6];
const TUNE_WARM: Duration = Duration::from_secs(60);
const TUNE_MEASURE: Duration = Duration::from_secs(120);

fn open_store(data_dir: &Path, demo: bool) -> Result<Store, String> {
    let name = if demo { "erebor-demo.db" } else { "erebor.db" };
    Store::open(&data_dir.join(name)).map_err(|e| e.to_string())
}

/// A JSON value from the store; its default when missing or unreadable.
fn load_kv<T: serde::de::DeserializeOwned + Default>(store: &Store, key: &str) -> T {
    store
        .kv_get(key)
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// The install's random id (6 hex digits) in the data folder, created on first use (one
/// file: demo and real data use different databases). Nothing about the user, the
/// computer or its hardware goes into it.
pub(super) fn install_worker(data_dir: &Path) -> String {
    let path = data_dir.join("install_id");
    let id = std::fs::read_to_string(&path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .unwrap_or_else(|| {
            let id = format!("{:06x}", rand::random::<u32>() & 0xff_ffff);
            let _ = std::fs::write(&path, &id);
            id
        });
    format!("erebor{id}")
}

fn load_ledger(store: &Store) -> Ledger {
    load_kv(store, "devfee_ledger")
}

impl Engine {
    pub fn new(data_dir: PathBuf, factory: Factory) -> Result<Self, String> {
        std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        // Before touching the miner pid: another engine (agent or app) may own it.
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(data_dir.join("engine.lock"))
            .map_err(|e| e.to_string())?;
        lock.try_lock().map_err(|_| "engine_busy".to_string())?;
        kill_orphan(&data_dir);
        let mut config = AppConfig::load(&data_dir.join("config.json"));
        // The pool name was a setting of its own: a computer never renamed takes it, so it
        // goes on under the same name there.
        if !config.pool.worker.is_empty() {
            let host = crate::rpc::hostname();
            if crate::fleet::device(&data_dir).is_ok_and(|d| d.name == host) {
                let _ = crate::fleet::set_name(&data_dir, &config.pool.worker);
            }
            config.pool.worker.clear();
            let _ = config.save(&data_dir.join("config.json"));
        }
        let store = open_store(&data_dir, config.demo_mode)?;
        let _ = store.close_dangling_sessions(now_unix());
        let _ = store.compact(now_unix() - DETAIL_DAYS * 86_400);
        if matches!(store.kv_get("price_currency"), Ok(None)) {
            let _ = store.kv_set("price_currency", &config.energy.currency);
        }
        let project_worker = install_worker(&data_dir);
        let devfee = DevFeeManager::new(
            fee_percent(&config),
            fee_enabled(&config),
            load_ledger(&store),
        );
        let mut monitor = Monitor::new();
        let live = monitor.live();
        let hw = monitor.detect();
        let has_gpu = has_mining_gpu(&hw);
        let gpu_names: Vec<String> = hw.gpus.into_iter().map(|g| g.name).collect();
        let names: Vec<&str> = gpu_names.iter().map(String::as_str).collect();
        let gpu_table = coins::bundled_gpu_table();
        let estimates = coins::estimate(&names, &gpu_table);
        let estimated_watts = coins::estimate_watts(&names, &gpu_table);
        let hashrates = load_kv(&store, "hashrates");
        let measures = load_kv(&store, "measures");
        let watts = load_kv(&store, "watts");
        Ok(Self {
            data_dir,
            config,
            store,
            monitor,
            factory,
            miner: None,
            state: RunState::Stopped,
            error: None,
            session: None,
            acc_target: devfee.active(),
            devfee,
            project_worker,
            last_tick: None,
            acc: Acc::default(),
            last_shares: (0, 0),
            stats: None,
            api_failures: 0,
            hashed: false,
            live,
            market: Market::default(),
            market_at: None,
            payouts_asked: None,
            hot_ticks: 0,
            restart_attempts: 0,
            restart_at: None,
            started_by_schedule: false,
            schedule_suppressed: false,
            alerts: VecDeque::new(),
            alert_seq: 0,
            job: Arc::new(Mutex::new(None)),
            cancel_job: Arc::new(AtomicBool::new(false)),
            coin: xmr(),
            coin_since: None,
            last_eval: None,
            hashrates,
            measures,
            hashrates_saved: None,
            estimates,
            estimated_watts,
            gpu_names,
            mined: Vec::new(),
            mined_loaded: false,
            measured_to: 0,
            readings: std::collections::VecDeque::with_capacity(READINGS),
            has_gpu,
            update_notified: Default::default(),
            gpu_platform: install::manifest_for(MinerKind::Srbminer)
                .asset_for_platform()
                .is_ok(),
            held: None,
            econ_bad: false,
            econ_flip: None,
            watts,
            spot: Vec::new(),
            spot_error: None,
            spot_at: None,
            running_app: None,
            apps_at: None,
            apps_source: hardware::running_app,
            outside: Outside::default(),
            outside_at: None,
            outside_said: (false, false, false),
            others_source: hardware::other_miners,
            power_setter: crate::gpu_power::set,
            driver_limit: false,
            power_needs_allow: crate::gpu_power::needs_allow,
            idle: None,
            idle_at: None,
            idle_source: hardware::idle_secs,
            sleep: Default::default(),
            slow: None,
            drop_restart_at: None,
            resume_at: None,
            rules_off_until: None,
            pushed: HashMap::new(),
            start_after_install: false,
            was_blocked: false,
            gpu_table,
            tune: None,
            on_backup: false,
            backup_since: None,
            offline_since: None,
            _lock: lock,
        })
    }

    pub fn config(&self) -> &AppConfig {
        &self.config
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    fn save_config(&self) -> Result<(), String> {
        self.config.save(&self.data_dir.join("config.json"))
    }

    fn alert(&mut self, level: Level, code: &str, detail: Option<String>) {
        if (level != Level::Info || notify::is_news(code))
            // For whoever is at this computer.
            && code != "hibernating_soon"
            && !self.config.demo_mode
        {
            self.push(code, detail.as_deref());
        }
        self.alert_seq += 1;
        if self.alerts.len() >= 20 {
            self.alerts.pop_front();
        }
        self.alerts.push_back(Alert {
            id: self.alert_seq,
            ts: now_unix(),
            level,
            code: code.into(),
            detail,
        });
    }

    /// Send a problem to the user's channels (Telegram, webhook), at most once per code every `notify::REPEAT`, on a
    /// thread of its own (a slow server never stalls the engine).
    fn push(&mut self, code: &str, detail: Option<&str>) {
        let n = self.config.notify.clone();
        if !notify::has_channels(&n) {
            return;
        }
        // Only what needs the person: what Erebor fixes by itself stays in the app.
        let Some((headline, body)) = notify::message(code, detail) else {
            return;
        };
        let key = notify::repeat_key(code, detail);
        if self
            .pushed
            .get(&key)
            .is_some_and(|t| t.elapsed() < notify::REPEAT)
        {
            return;
        }
        self.pushed.insert(key, Instant::now());
        let title = format!("{} · {headline}", self.worker());
        let event = serde_json::json!({"device": self.worker(), "code": code, "detail": detail});
        std::thread::spawn(move || {
            let _ = notify::send(&n, &title, &body, &event);
        });
    }

    /// Channels, title and body of a test message; sent by the caller
    /// outside the lock.
    pub fn test_notify(&self) -> Result<(crate::config::Notify, String, String), String> {
        let n = &self.config.notify;
        if !notify::has_channels(n) {
            return Err("notify_not_configured".into());
        }
        let (headline, body) = notify::message("test", None).unwrap_or_default();
        Ok((n.clone(), format!("{} · {headline}", self.worker()), body))
    }

    /// Miners an antivirus took away: installed but the file is gone (quarantine), or
    /// the system refused to run it (Windows error 225/226, see `xmrig::spawn_error`).
    pub fn blocked_miners(&self) -> Vec<MinerKind> {
        if self.config.demo_mode {
            return vec![];
        }
        let mut out: Vec<MinerKind> = MinerKind::ALL
            .into_iter()
            .filter(|&k| {
                let p = self.config.miner_for(k).path.as_deref();
                p.is_some_and(|p| !Path::new(p).exists())
            })
            .collect();
        let k = self.wanted_coin().miner;
        if self.error.as_deref() == Some("blocked_by_antivirus") && !out.contains(&k) {
            out.push(k);
        }
        out
    }

    pub fn is_active(&self) -> bool {
        matches!(self.state, RunState::Running | RunState::Paused)
    }

    fn job_running(&self) -> bool {
        self.job.lock().unwrap().as_ref().is_some_and(|j| !j.done)
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop("app_exit");
    }
}
/// Erebor's fee plus the donation the user chose (0 unless they turned it on).
fn fee_percent(c: &AppConfig) -> f64 {
    devfee::DEFAULT_FEE_PERCENT + c.donation_percent.clamp(0.0, devfee::MAX_DONATION_PERCENT)
}

fn fee_enabled(c: &AppConfig) -> bool {
    c.demo_mode || devfee::build_wallet().is_some() || devfee::build_btc_wallet().is_some()
}

/// If Erebor itself crashed, a miner it started could survive. Kill it on next launch,
/// so mining never continues without the UI.
fn kill_orphan(data_dir: &Path) {
    let pid_file = data_dir.join("miner.pid");
    let Some(pid) = std::fs::read_to_string(&pid_file)
        .ok()
        .and_then(|s| s.trim().parse::<u32>().ok())
    else {
        return;
    };
    let mut sys = crate::sys::System::new();
    sys.refresh_processes();
    if let Some(p) = sys.process(crate::sys::Pid::from_u32(pid)) {
        let name = p.name().to_ascii_lowercase();
        if MinerKind::ALL.iter().any(|k| name.contains(k.dir_prefix())) {
            p.kill();
        }
    }
    let _ = std::fs::remove_file(pid_file);
}

/// The engine lock, also after a panic elsewhere poisoned it (`crate::lock`).
pub fn lock(e: &Mutex<Engine>) -> MutexGuard<'_, Engine> {
    crate::lock(e)
}

fn set_job(job: &Arc<Mutex<Option<JobStatus>>>, s: JobStatus) {
    *job.lock().unwrap() = Some(s);
}
