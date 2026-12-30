//! Persistent user configuration (JSON file in the app data dir).

use crate::wallet;
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const CONFIG_VERSION: u32 = 4;
/// The one language of the app. The field stays: paired computers and apps up to 1.0.2
/// expect it.
pub const LANGUAGE: &str = "en";

/// `coin` value meaning "let Erebor choose the most profitable coin for this PC".
pub const AUTO_COIN: &str = "AUTO";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Preset {
    Eco,
    #[default]
    Balanced,
    Performance,
    Custom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PoolConfig {
    /// Catalog id ("kryptex", "supportxmr") or "custom".
    pub id: String,
    pub host: String,
    pub port: u16,
    pub tls: bool,
    /// Not a setting of its own any more: the computer's name is used. One that arrives here
    /// (an older app or config, `config set pool.worker`) renames the computer and is cleared.
    pub worker: String,
}

impl Default for PoolConfig {
    fn default() -> Self {
        let p = &crate::pools::CATALOG[0];
        Self {
            id: p.id.into(),
            host: p.host.into(),
            port: p.port,
            tls: p.tls,
            worker: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct MinerConfig {
    /// Absolute path of the miner binary.
    pub path: Option<String>,
    pub version: Option<String>,
    /// SHA-256 of the binary recorded at install/selection time.
    pub sha256: Option<String>,
    /// True when installed by Erebor from the pinned, hash-verified manifest.
    pub verified: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Performance {
    pub preset: Preset,
    /// Used only with Preset::Custom (1..=100).
    pub custom_threads_percent: u8,
    /// Mine only after this many minutes without keyboard or mouse input; any input
    /// makes mining wait at once. `None`: mine whether or not the PC is in use.
    pub idle_minutes: Option<u16>,
    /// Program names (e.g. `eldenring.exe`, `Premiere Pro`): mining waits while one runs.
    pub pause_apps: Vec<String>,
    /// Power limit for each NVIDIA GPU while mining (W), passed to the miner. It needs
    /// administrator rights; the driver keeps it within the card's own range.
    pub gpu_power_limit_w: Option<u32>,
    /// Graphics card mode, apart from the processor's: people who work on the PC lower it.
    /// Performance (full load) by default, as before this setting existed.
    pub gpu_preset: Preset,
    /// Used only with `gpu_preset` Custom (5..=100).
    pub custom_gpu_percent: u8,
}

impl Default for Performance {
    fn default() -> Self {
        Self {
            preset: Preset::Balanced,
            custom_threads_percent: 50,
            idle_minutes: None,
            pause_apps: Vec::new(),
            gpu_power_limit_w: None,
            gpu_preset: Preset::Performance,
            custom_gpu_percent: 100,
        }
    }
}

impl Performance {
    /// XMRig `cpu.max-threads-hint` (percent of threads) and process priority (0 idle .. 5 highest).
    pub fn limits(&self) -> (u8, u8) {
        match self.preset {
            Preset::Eco => (25, 0),
            Preset::Balanced => (50, 1),
            Preset::Performance => (100, 2),
            // Priority as the preset with that share: Custom at 100% is Performance, so
            // picking Custom from a preset changes nothing until the share moves.
            Preset::Custom => {
                let p = self.custom_threads_percent.clamp(1, 100);
                (
                    p,
                    if p <= 25 {
                        0
                    } else if p >= 100 {
                        2
                    } else {
                        1
                    },
                )
            }
        }
    }

    /// What the miner is launched with: a change here restarts a running one; others
    /// (the preset's name alone, idle and app holds) don't.
    pub fn launch(&self) -> ((u8, u8), u8, Option<u32>) {
        (self.limits(), self.gpu_percent(), self.gpu_power_limit_w)
    }

    /// One level for the processor and the graphics card, whichever mines (`erebor power`,
    /// `E` in the console). Max is full stock power: no limit left to cap it.
    pub fn set_level(&mut self, level: Preset) {
        self.preset = level;
        self.gpu_preset = level;
        if level == Preset::Performance {
            self.gpu_power_limit_w = None;
        }
    }

    /// Max on the graphics card is its stock power: a power limit still set (typed in,
    /// or left by the efficiency search) is dropped when a change moves the card to Max
    /// without touching the limit, so the driver goes back to the card's default limit
    /// (never above it: Erebor has no overclocking). One rule for every interface: the
    /// engine applies it to each saved config (app, tray, CLI, fleet profiles, agents).
    pub fn settle(&mut self, before: &Performance) {
        if self.gpu_preset == Preset::Performance
            && before.gpu_preset != Preset::Performance
            && self.gpu_power_limit_w == before.gpu_power_limit_w
        {
            self.gpu_power_limit_w = None;
        }
    }

    /// Share of the graphics card to use, percent (100: the miner's own full load).
    pub fn gpu_percent(&self) -> u8 {
        match self.gpu_preset {
            Preset::Eco => 25,
            Preset::Balanced => 50,
            Preset::Performance => 100,
            Preset::Custom => self.custom_gpu_percent.clamp(5, 100),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Safety {
    pub max_temp_c: f32,
    pub stop_on_overheat: bool,
    /// Restart the miner after a crash (max 3 attempts).
    pub auto_restart: bool,
}

impl Default for Safety {
    fn default() -> Self {
        Self {
            max_temp_c: 85.0,
            stop_on_overheat: true,
            auto_restart: false,
        }
    }
}

/// When the computer managing a device warns about it: each computer has its own
/// in its config, compared with its recent average.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Alerts {
    pub hashrate_drop_percent: f64,
    pub power_rise_percent: f64,
    pub rejected_percent: f64,
    /// The same alert on the same device waits this long before repeating.
    pub cooldown_minutes: i64,
}

impl Default for Alerts {
    fn default() -> Self {
        Self {
            hashrate_drop_percent: 30.0,
            power_rise_percent: 50.0,
            rejected_percent: 5.0,
            cooldown_minutes: 360,
        }
    }
}

impl Alerts {
    pub fn validate(&self) -> Result<(), String> {
        let ok = (5.0..=95.0).contains(&self.hashrate_drop_percent)
            && (5.0..=500.0).contains(&self.power_rise_percent)
            && (1.0..=50.0).contains(&self.rejected_percent)
            && (0..=1440).contains(&self.cooldown_minutes);
        ok.then_some(()).ok_or_else(|| "invalid_alerts".into())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Energy {
    /// Electricity price per kWh in `currency`.
    pub price_per_kwh: Option<f64>,
    pub currency: String,
    /// Watts paid for besides the part that mines: the rest of a computer that stays on
    /// only to mine. When nothing here says what the mining part draws, all of it.
    pub other_watts: f64,
    /// Prices by time of day from the user's own bill. The first band that covers the
    /// current time wins; outside every band `price_per_kwh` applies.
    pub bands: Vec<PriceBand>,
    /// Hourly (or 15-minute) market prices, for people on a dynamic tariff.
    pub dynamic: DynamicPrice,
    /// Mining waits while it loses money at the current price and resumes when it pays.
    pub stop_if_unprofitable: bool,
    /// Minimum estimated net profit per day (currency) below which mining waits.
    pub min_profit_per_day: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PriceBand {
    /// Minutes from local midnight; start > end crosses midnight, start == end is all day.
    pub start_minute: u16,
    pub end_minute: u16,
    /// Monday = index 0.
    pub days: [bool; 7],
    pub price: f64,
}

impl Default for PriceBand {
    fn default() -> Self {
        Self {
            start_minute: 0,
            end_minute: 0,
            days: [true; 7],
            price: 0.0,
        }
    }
}

/// Day-ahead market price of a bidding zone (Energy-Charts) plus what the supplier adds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DynamicPrice {
    pub enabled: bool,
    /// One of `energy::PRICE_ZONES`.
    pub zone: String,
    /// Added to the market price per kWh: grid fees, taxes and the supplier's margin.
    pub surcharge: f64,
}

impl Default for DynamicPrice {
    fn default() -> Self {
        Self {
            enabled: false,
            zone: "DE-LU".into(),
            surcharge: 0.15,
        }
    }
}

impl Default for Energy {
    fn default() -> Self {
        Self {
            price_per_kwh: None,
            currency: "EUR".into(),
            other_watts: 0.0,
            bands: Vec::new(),
            dynamic: DynamicPrice::default(),
            stop_if_unprofitable: false,
            min_profit_per_day: 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Schedule {
    pub enabled: bool,
    /// Minutes from local midnight. start > end means the window crosses midnight.
    pub start_minute: u16,
    pub end_minute: u16,
    /// Monday = index 0.
    pub days: [bool; 7],
    /// Outside these hours the computer hibernates, and wakes when they start.
    pub hibernate: bool,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            enabled: false,
            start_minute: 22 * 60,
            end_minute: 7 * 60,
            days: [true; 7],
            hibernate: false,
        }
    }
}

impl Schedule {
    fn covers(&self, t: &impl chrono::Datelike, minute: u32) -> bool {
        self.is_active(t.weekday().num_days_from_monday() as usize, minute as u16)
    }

    pub fn is_active_now(&self) -> bool {
        use chrono::Timelike;
        let now = chrono::Local::now();
        self.covers(&now, now.hour() * 60 + now.minute())
    }

    /// "Wed 22:00": when they next start.
    pub fn next_start_text(&self) -> Option<String> {
        let now = chrono::Local::now();
        let at = now + chrono::Duration::seconds(self.next_start(now)? as i64);
        Some(at.format("%a %H:%M").to_string())
    }

    /// Seconds until these hours next start; `None` when they never do (no day, or always).
    /// Minute by minute on the local clock, so a change to summer time is counted.
    pub fn next_start<Z: chrono::TimeZone>(&self, now: chrono::DateTime<Z>) -> Option<u64> {
        use chrono::Timelike;
        let on = |t: &chrono::DateTime<Z>| self.covers(t, t.hour() * 60 + t.minute());
        let mut was = on(&now);
        for m in 1..=8 * 24 * 60i64 {
            let is = on(&(now.clone() + chrono::Duration::minutes(m)));
            if is && !was {
                return Some((m * 60 - i64::from(now.second())) as u64);
            }
            was = is;
        }
        None
    }

    /// `weekday` Monday = 0, `minute` minutes since local midnight.
    pub fn is_active(&self, weekday: usize, minute: u16) -> bool {
        in_window(
            &self.days,
            self.start_minute,
            self.end_minute,
            weekday,
            minute,
        )
    }
}

impl PriceBand {
    pub fn covers(&self, weekday: usize, minute: u16) -> bool {
        in_window(
            &self.days,
            self.start_minute,
            self.end_minute,
            weekday,
            minute,
        )
    }
}

/// Weekly time window. `weekday` Monday = 0, `minute` minutes since local midnight.
fn in_window(days: &[bool; 7], start: u16, end: u16, weekday: usize, minute: u16) -> bool {
    if start == end {
        return days[weekday % 7];
    }
    if start < end {
        days[weekday % 7] && minute >= start && minute < end
    } else if minute >= start {
        days[weekday % 7]
    } else if minute < end {
        // Early-morning part belongs to the window that started the previous day.
        days[(weekday + 6) % 7]
    } else {
        false
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkResult {
    pub hashrate: f64,
    pub threads_percent: u8,
    pub duration_secs: u32,
    pub at: i64,
    pub miner_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppConfig {
    pub version: u32,
    pub onboarding_completed: bool,
    pub demo_mode: bool,
    pub language: String,
    pub theme: String,
    /// "AUTO" or a coin id from `coins::COINS` ("PRL", "XMR", …).
    pub coin: String,
    pub wallet: String,
    pub pool: PoolConfig,
    /// XMRig (CPU).
    pub miner: MinerConfig,
    /// SRBMiner-MULTI (GPU).
    pub srbminer: MinerConfig,
    /// lolMiner (GPU coins SRBMiner does not mine).
    pub lolminer: MinerConfig,
    /// Optional own wallet per coin id ("PRL" → "prl1p…"). When set, that coin is mined
    /// on Kryptex straight to this address (paid in the coin itself), whatever the main
    /// payout is.
    pub coin_wallets: std::collections::BTreeMap<String, String>,
    /// Pool for each coin with an own wallet (missing: the first listed, Kryptex if there).
    pub coin_pools: std::collections::BTreeMap<String, CoinPoolChoice>,
    /// Coins the automatic choice must not use, whatever they pay.
    pub auto_exclude: std::collections::BTreeSet<String>,
    pub performance: Performance,
    pub safety: Safety,
    pub energy: Energy,
    pub schedule: Schedule,
    pub benchmark: Option<BenchmarkResult>,
    /// Update the miners Erebor installed as soon as a newer verified build is pinned.
    /// Off: a notification says an update is available, the user installs it.
    pub auto_update_miners: bool,
    /// Start mining as soon as Erebor (app or agent) starts.
    pub start_on_launch: bool,
    /// Windows: the user agreed to exclude the miners folder from Defender.
    pub defender_allowed: bool,
    pub notify: Notify,
    /// When the computer managing this one warns about it.
    pub alerts: Alerts,
    /// Extra share of mining time given to the project on top of the fee (0 to
    /// `devfee::MAX_DONATION_PERCENT`). Off by default, only the user turns it on.
    pub donation_percent: f64,
    /// The app's main screen: "mining" (this computer) or "devices" (every device managed
    /// from here). Empty until chosen at first start. Both stay usable either way.
    pub default_view: String,
    /// Whether this computer mines, or only manages the others (e.g. a laptop). `None`
    /// in configs from before this setting: see `mines_here`.
    pub mine_here: Option<bool>,
    /// macOS: the app lives in the menu bar only, also with its window open.
    pub hide_from_dock: bool,
}

/// Where a coin with an own wallet is mined.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct CoinPoolChoice {
    /// A pool of `pools::coin_pools` ("2miners", …) or "custom"; empty means Kryptex.
    pub pool: String,
    /// "eu", "us" or "asia" where the pool has regional servers.
    pub region: String,
    /// Custom stratum only.
    pub host: String,
    pub port: u16,
    pub tls: bool,
    /// Catalog pool used while the main one is unreachable; empty: none.
    pub backup: String,
    /// P2Pool only: read what the address was paid from p2pool.observer. Somebody else's
    /// site, so only when asked for.
    pub observer: bool,
}

/// Where problems are pushed: system notifications, a Telegram
/// bot, a webhook (both empty: off).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Notify {
    pub telegram_token: String,
    pub telegram_chat: String,
    /// POSTed a JSON message per problem (or digest), e.g. Home Assistant, Slack, ntfy.
    pub webhook: String,
    /// System notifications from the desktop app.
    pub desktop: bool,
    /// On the 1st of the month: what last month mined, cost and left.
    pub monthly_summary: bool,
}

impl Default for Notify {
    fn default() -> Self {
        Self {
            telegram_token: String::new(),
            telegram_chat: String::new(),
            webhook: String::new(),
            desktop: true,
            monthly_summary: true,
        }
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            version: CONFIG_VERSION,
            onboarding_completed: false,
            demo_mode: false,
            language: LANGUAGE.into(),
            theme: "dark".into(),
            coin: AUTO_COIN.into(),
            wallet: String::new(),
            pool: PoolConfig::default(),
            miner: MinerConfig::default(),
            srbminer: MinerConfig::default(),
            lolminer: MinerConfig::default(),
            coin_wallets: Default::default(),
            coin_pools: Default::default(),
            auto_exclude: Default::default(),
            performance: Performance::default(),
            safety: Safety::default(),
            energy: Energy::default(),
            schedule: Schedule::default(),
            benchmark: None,
            start_on_launch: false,
            defender_allowed: false,
            auto_update_miners: true,
            notify: Notify::default(),
            alerts: Alerts::default(),
            donation_percent: 0.0,
            default_view: String::new(),
            mine_here: None,
            hide_from_dock: false,
        }
    }
}

pub fn valid_host(h: &str) -> bool {
    !h.is_empty()
        && h.len() <= 253
        && !h.starts_with('-')
        && !h.starts_with('.')
        && h.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// Worker name of the project's own mining on the pool: reserved, so the owner of that account
/// can tell it apart from the PCs that mine for themselves.
pub const PROJECT_WORKER: &str = "EREBOR";

/// A computer's name as pools take it: letters and digits only (what Kryptex accepts).
pub fn worker_name(name: &str) -> String {
    let w: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(32)
        .collect();
    if w.is_empty() || w.eq_ignore_ascii_case(PROJECT_WORKER) {
        "PC".into()
    } else {
        w
    }
}

pub fn valid_worker(w: &str) -> bool {
    w.len() <= 32
        && w.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

impl AppConfig {
    /// This computer mines unless the user said so, or (older configs) the app was set up
    /// only to manage other devices and mining here never was.
    pub fn mines_here(&self) -> bool {
        self.mine_here
            .unwrap_or(!(self.default_view == "devices" && !self.onboarding_completed))
    }

    /// Validate everything that ends up in a process argument, a file or a network request.
    pub fn validate(&self) -> Result<(), String> {
        if !(0.0..=crate::devfee::MAX_DONATION_PERCENT).contains(&self.donation_percent) {
            return Err("donationPercent: invalid value".into());
        }
        if !matches!(self.default_view.as_str(), "" | "mining" | "devices") {
            return Err("defaultView: invalid value".into());
        }
        if !self.wallet.is_empty() {
            wallet::validate_payout(&self.wallet).map_err(|e| format!("wallet: {e:?}"))?;
            if wallet::is_kryptex_id(&self.wallet)
                && !crate::pools::is_kryptex_host(&self.pool.host)
            {
                return Err("kryptex_pool_required".into());
            }
        }
        if !valid_host(&self.pool.host) {
            return Err("pool.host: invalid hostname".into());
        }
        if self.pool.port == 0 {
            return Err("pool.port: invalid".into());
        }
        if self.pool.worker.eq_ignore_ascii_case(PROJECT_WORKER) {
            return Err("worker_reserved".into());
        }
        if !valid_worker(&self.pool.worker) {
            return Err("pool.worker: only letters, digits, '_' and '-' (max 32)".into());
        }
        self.alerts.validate()?;
        if !(40.0..=100.0).contains(&self.safety.max_temp_c) {
            return Err("safety.maxTempC: must be between 40 and 100".into());
        }
        if self
            .performance
            .idle_minutes
            .is_some_and(|m| !(1..=240).contains(&m))
        {
            return Err("performance.idleMinutes: 1..240".into());
        }
        if self
            .performance
            .gpu_power_limit_w
            .is_some_and(|w| !(30..=1000).contains(&w))
        {
            return Err("performance.gpuPowerLimitW: 30..1000".into());
        }
        if !(1..=100).contains(&self.performance.custom_threads_percent) {
            return Err("performance.customThreadsPercent: 1..100".into());
        }
        let price_ok = |v: f64| v.is_finite() && (0.0..=100_000.0).contains(&v);
        if self.energy.price_per_kwh.is_some_and(|v| !price_ok(v)) {
            return Err("energy.pricePerKwh: invalid value".into());
        }
        for b in &self.energy.bands {
            if !price_ok(b.price) || b.start_minute >= 1440 || b.end_minute >= 1440 {
                return Err("energy.bands: invalid band".into());
            }
        }
        let n = &self.notify;
        if !n
            .telegram_token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == ':' || c == '_' || c == '-')
            || n.telegram_token.len() > 100
        {
            return Err("notify.telegramToken: invalid".into());
        }
        if !n
            .telegram_chat
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '@')
            || n.telegram_chat.len() > 64
        {
            return Err("notify.telegramChat: invalid".into());
        }
        if !n.webhook.is_empty()
            && (!(n.webhook.starts_with("https://") || n.webhook.starts_with("http://"))
                || n.webhook.len() > 2048
                || n.webhook
                    .chars()
                    .any(|c| c.is_whitespace() || c.is_control()))
        {
            return Err("notify.webhook: invalid".into());
        }
        let dy = &self.energy.dynamic;
        if !crate::energy::PRICE_ZONES.contains(&dy.zone.as_str()) {
            return Err("energy.dynamic.zone: unknown".into());
        }
        if !price_ok(dy.surcharge) {
            return Err("energy.dynamic.surcharge: invalid value".into());
        }
        let apps = &self.performance.pause_apps;
        if apps.len() > 30
            || apps
                .iter()
                .any(|a| a.trim().is_empty() || a.len() > 64 || a.contains(['/', '\\']))
        {
            return Err("performance.pauseApps: up to 30 program names, no paths".into());
        }
        if !self.energy.min_profit_per_day.is_finite() {
            return Err("energy.minProfitPerDay: invalid".into());
        }
        if !(0.0..=2000.0).contains(&self.energy.other_watts) {
            return Err("energy.otherWatts: 0..2000".into());
        }
        if !crate::coins::CURRENCIES.contains(&self.energy.currency.as_str()) {
            return Err("energy.currency: unknown".into());
        }
        if self.schedule.start_minute >= 1440 || self.schedule.end_minute >= 1440 {
            return Err("schedule: minutes must be < 1440".into());
        }
        for (id, addr) in &self.coin_wallets {
            crate::coins::find(id).ok_or("coin_wallets: unknown coin")?;
            wallet::validate_coin_address(id, addr)
                .map_err(|e| format!("coin_wallets.{id}: {e:?}"))?;
        }
        for (id, choice) in &self.coin_pools {
            let coin = crate::coins::find(id).ok_or("coin_pools: unknown coin")?;
            let known = crate::pools::coin_pools(coin);
            let listed = |p: &str| p.is_empty() || known.iter().any(|k| k.pool == p);
            if choice.pool == "custom" {
                if !valid_host(&choice.host) || choice.port == 0 {
                    return Err(format!("coin_pools.{id}: invalid custom pool"));
                }
            } else if !listed(&choice.pool) {
                return Err(format!("coin_pools.{id}: unknown pool"));
            }
            if !listed(&choice.backup)
                || (!choice.backup.is_empty() && choice.backup == choice.pool)
            {
                return Err(format!("coin_pools.{id}: invalid backup pool"));
            }
        }
        if self.coin != AUTO_COIN {
            let c = crate::coins::find(&self.coin).ok_or("coin: unknown")?;
            // The engine's rule (Engine::can_start): a coin saved here can also be started.
            // A missing payout is not an invalid setting, only one still to make.
            let own = self.coin_wallets.contains_key(&self.coin);
            match wallet::payout_blocker(c, &self.wallet, own, self.demo_mode) {
                None | Some("wallet_missing") => {}
                Some(b) => return Err(b.into()),
            }
        }
        Ok(())
    }

    pub fn miner_for(&self, kind: crate::miner::MinerKind) -> &MinerConfig {
        match kind {
            crate::miner::MinerKind::Xmrig => &self.miner,
            crate::miner::MinerKind::Srbminer => &self.srbminer,
            crate::miner::MinerKind::Lolminer => &self.lolminer,
        }
    }

    pub fn miner_for_mut(&mut self, kind: crate::miner::MinerKind) -> &mut MinerConfig {
        match kind {
            crate::miner::MinerKind::Xmrig => &mut self.miner,
            crate::miner::MinerKind::Srbminer => &mut self.srbminer,
            crate::miner::MinerKind::Lolminer => &mut self.lolminer,
        }
    }

    pub fn load(path: &Path) -> Self {
        let mut c: Self = match std::fs::read(path) {
            Ok(data) => serde_json::from_slice(&data).unwrap_or_else(|_| {
                // The next save would replace it, wallets included: keep what was there.
                let _ = std::fs::rename(path, path.with_extension("json.broken"));
                Self::default()
            }),
            Err(_) => Self::default(),
        };
        c.language = LANGUAGE.into(); // Italian until 1.0.2
                                      // v1 always mined XMR without asking: move it to automatic choice.
        if c.version < 2 && c.coin == "XMR" {
            c.coin = AUTO_COIN.into();
        }
        // v2's "QTC" went to Kryptex's and 2Miners' QTC pools, which mine Quantus: those
        // routes are Quantus now; "QTC" is Qubitcoin (qhash, HeroMiners).
        if c.version < 3 {
            let quantus = c
                .coin_pools
                .get("QTC")
                .is_none_or(|p| p.pool.is_empty() || p.pool == "2miners");
            if quantus {
                if let Some(w) = c.coin_wallets.remove("QTC") {
                    c.coin_wallets.insert("QUANTUS".into(), w);
                }
                if let Some(mut p) = c.coin_pools.remove("QTC") {
                    p.backup.clear(); // HeroMiners' QTC is the other coin
                    c.coin_pools.insert("QUANTUS".into(), p);
                }
                if c.coin == "QTC" {
                    c.coin = "QUANTUS".into();
                }
                if c.auto_exclude.remove("QTC") {
                    c.auto_exclude.insert("QUANTUS".into());
                }
            }
        }
        // Up to v3 a lasting problem of a device was told every half hour.
        if c.version < 4 && c.alerts.cooldown_minutes == 30 {
            c.alerts.cooldown_minutes = 360;
        }
        c.version = CONFIG_VERSION;
        // A coin dropped from the catalog (no way to carry Erebor's share): back to the
        // automatic choice, and its wallet and pool go.
        if c.coin != AUTO_COIN && crate::coins::find(&c.coin).is_none() {
            c.coin = AUTO_COIN.into();
        }
        c.coin_wallets
            .retain(|id, _| crate::coins::find(id).is_some());
        c.coin_pools
            .retain(|id, _| crate::coins::find(id).is_some());
        c.auto_exclude.retain(|id| crate::coins::find(id).is_some());
        // The old default name was the project's own: use this PC's name instead.
        if c.pool.worker.eq_ignore_ascii_case(PROJECT_WORKER) {
            c.pool.worker.clear();
        }
        c
    }

    /// Atomic write: temp file + rename.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let tmp = path.with_extension("json.tmp");
        let data = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        // Owner-only: it holds the Telegram bot token and the webhook.
        let _ = std::fs::remove_file(&tmp);
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
        std::io::Write::write_all(&mut o.open(&tmp).map_err(|e| e.to_string())?, &data)
            .map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v2_qtc_on_kryptex_becomes_quantus_but_herominers_stays_qubitcoin() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let mut c = AppConfig {
            version: 2,
            coin: "QTC".into(),
            ..Default::default()
        };
        c.coin_wallets.insert("QTC".into(), "addr".into());
        c.auto_exclude.insert("QTC".into());
        c.save(&p).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&p).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600, "config.json holds tokens: owner only");
        }
        let m = AppConfig::load(&p);
        assert_eq!((m.coin.as_str(), m.version), ("QUANTUS", CONFIG_VERSION));
        assert!(m.coin_wallets.contains_key("QUANTUS") && !m.coin_wallets.contains_key("QTC"));
        assert!(m.auto_exclude.contains("QUANTUS"));

        // Qubitcoin left the catalog (no project share): a saved choice goes back to auto.
        c.version = CONFIG_VERSION;
        c.save(&p).unwrap();
        let m = AppConfig::load(&p);
        assert_eq!(m.coin, AUTO_COIN);
        assert!(m.coin_wallets.is_empty() && m.auto_exclude.is_empty());
    }

    #[test]
    fn roundtrip_and_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        assert_eq!(AppConfig::load(&p), AppConfig::default());
        // An unreadable file is put aside, never overwritten.
        std::fs::write(&p, "{\"wallet\": \"mine").unwrap();
        assert_eq!(AppConfig::load(&p), AppConfig::default());
        let kept = std::fs::read_to_string(dir.path().join("config.json.broken")).unwrap();
        assert!(kept.contains("mine") && !p.exists());
        let mut c = AppConfig {
            onboarding_completed: true,
            ..Default::default()
        };
        c.energy.price_per_kwh = Some(0.25);
        c.save(&p).unwrap();
        assert_eq!(AppConfig::load(&p), c);
    }

    #[test]
    fn partial_json_fills_defaults() {
        let c: AppConfig = serde_json::from_str(r#"{"language":"en"}"#).unwrap();
        assert_eq!(c.language, "en");
        assert_eq!(c.pool, PoolConfig::default());
    }

    #[test]
    fn a_saved_coin_that_was_dropped_falls_back_to_automatic() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("config.json");
        std::fs::write(
            &p,
            r#"{"coin":"RVN","coinWallets":{"RVN":"Rabc","XMR":"48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD"},"autoExclude":["KAS","PRL"],
                "cpuminer":{"path":"/x"},
                "energy":{"pricePerKwh":0.25,"heatingCreditPercent":50,"plug":{"enabled":true}}}"#,
        )
        .unwrap();
        let c = AppConfig::load(&p);
        assert_eq!(c.coin, AUTO_COIN);
        assert_eq!(c.coin_wallets.keys().collect::<Vec<_>>(), ["XMR"]);
        assert_eq!(c.auto_exclude.iter().collect::<Vec<_>>(), ["PRL"]);
        // The removed options are ignored, the rest is kept.
        assert_eq!(c.energy.price_per_kwh, Some(0.25));
        assert!(c.validate().is_ok());
    }

    #[test]
    fn rejects_injection_attempts() {
        let mut c = AppConfig::default();
        c.pool.host = "pool.example.com; rm -rf /".into();
        assert!(c.validate().is_err());
        let mut c = AppConfig::default();
        c.pool.worker = "w\" --malicious".into();
        assert!(c.validate().is_err());
        let c = AppConfig {
            wallet: "not-a-wallet".into(),
            ..Default::default()
        };
        assert!(c.validate().is_err());
        assert!(AppConfig::default().validate().is_ok());
    }

    #[test]
    fn presets_map_to_real_limits() {
        let mut p = Performance::default();
        assert_eq!(p.limits().0, 50);
        p.preset = Preset::Custom;
        p.custom_threads_percent = 0;
        assert_eq!(p.limits().0, 1);
        // Custom from a preset at the same share launches the miner the same way.
        for (preset, share) in [
            (Preset::Eco, 25),
            (Preset::Balanced, 50),
            (Preset::Performance, 100),
        ] {
            let from = Performance {
                preset,
                gpu_preset: preset,
                ..Performance::default()
            };
            let to = Performance {
                preset: Preset::Custom,
                custom_threads_percent: share,
                gpu_preset: Preset::Custom,
                custom_gpu_percent: share,
                ..Performance::default()
            };
            assert_eq!(from.launch(), to.launch(), "{share}");
        }
    }

    #[test]
    fn schedule_windows() {
        let s = Schedule::default(); // 22:00 -> 07:00 every day
        assert!(s.is_active(0, 23 * 60));
        assert!(s.is_active(0, 6 * 60));
        assert!(!s.is_active(0, 12 * 60));
        let mut s = Schedule {
            start_minute: 9 * 60,
            end_minute: 17 * 60,
            ..Default::default()
        };
        s.days = [true, false, false, false, false, false, false];
        assert!(s.is_active(0, 10 * 60));
        assert!(!s.is_active(1, 10 * 60));
        // Overnight window started Monday is still active Tuesday 03:00 even if Tuesday is off.
        let n = Schedule {
            days: [true, false, false, false, false, false, false],
            ..Default::default()
        };
        assert!(n.is_active(1, 3 * 60));
        assert!(!n.is_active(1, 23 * 60));
    }

    #[test]
    fn next_start_of_the_hours() {
        use chrono::TimeZone;
        // Wednesday 2026-12-30.
        let at = |h, m, s| chrono::Utc.with_ymd_and_hms(2026, 12, 30, h, m, s).unwrap();
        let mut s = Schedule::default(); // 22:00 -> 07:00 every day
        assert_eq!(s.next_start(at(21, 0, 30)), Some(3570));
        // Inside them: the ones of the day after.
        assert_eq!(s.next_start(at(23, 0, 0)), Some(23 * 3600));
        s.days = [true, false, false, false, false, false, false];
        assert_eq!(s.next_start(at(22, 0, 0)), Some(5 * 86_400));
        s.days = [false; 7];
        assert_eq!(s.next_start(at(12, 0, 0)), None);
        // The whole day, every day: they never start.
        s.days = [true; 7];
        s.end_minute = s.start_minute;
        assert_eq!(s.next_start(at(12, 0, 0)), None);
    }
}
