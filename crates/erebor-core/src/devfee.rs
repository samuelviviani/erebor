//! Erebor's fee: 1% of *effective* mining time is mined for the project, never anything
//! from the user's balance. It is stated and accepted on the download page
//! (samuelviviani.com/erebor/fees).
//!
//! - Only effective mining time counts (running, not paused, hashrate reported).
//! - Never at launch: the first `GRACE_SECS` of mining after a start are the user's.
//! - One block of `BLOCK_SECS` when it is owed (15 minutes every ~25 hours at 1%).
//! - The ledger is persisted: restarts neither reset nor double-charge the fee, and a
//!   block cut short by closing the app finishes after the next grace period.
//! - The app and the CLI say when a block is running, with its countdown.
//! - Disabled when the build has no project wallet.

use serde::{Deserialize, Serialize};

/// Fee declared to users, in percent of effective mining time.
pub const DEFAULT_FEE_PERCENT: f64 = 1.0;
/// Optional extra share the user may give on top of the fee (Settings, off by default).
pub const MAX_DONATION_PERCENT: f64 = 3.0;

/// Erebor's referral code on unMineable, added to the user's unMineable login
/// (`BTC:address.worker#code`): per unMineable the user's pool fee drops from 1% to 0.75%
/// and the project gets 0.25% of that mining, paid by unMineable. Never added to the
/// project's own login. Disclosed in the app and on the website's fees page.
pub const UNMINEABLE_REFERRAL: &str = "v3ni-3jdo";

/// Kryptex Pool sign-up link with Erebor's referral: Kryptex pays the project 20% of its
/// own pool fee for accounts created this way; the miner pays nothing extra.
pub const KRYPTEX_SIGNUP_URL: &str = "https://pool.kryptex.com/?ref=e17d6146";

/// Project block (seconds): 15 minutes, owed after ~1,500 minutes of mining at 1%. Few,
/// long blocks waste less time on pool reconnections.
const BLOCK_SECS: f64 = 900.0;

/// Mining after each launch that is always the user's: Erebor never starts on the fee.
const GRACE_SECS: f64 = 900.0;

/// Project wallet, set at build time (`EREBOR_DEV_FEE_WALLET`, a Kryptex ID or a Monero
/// address). No address is hard-coded.
pub fn build_wallet() -> Option<&'static str> {
    option_env!("EREBOR_DEV_FEE_WALLET")
        .map(str::trim)
        .filter(|w| crate::wallet::validate_payout(w).is_ok())
}

/// Project Bitcoin address (`EREBOR_DEV_FEE_BTC`), used when the user is paid in BTC
/// through unMineable: project time then goes to this address on the same pool.
pub fn build_btc_wallet() -> Option<&'static str> {
    option_env!("EREBOR_DEV_FEE_BTC")
        .map(str::trim)
        .filter(|w| crate::wallet::validate_bitcoin_address(w).is_ok())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    #[default]
    User,
    Project,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Ledger {
    pub user_secs: f64,
    pub project_secs: f64,
    /// A project block was cut short (app closed): it finishes after the next grace.
    pub unfinished: bool,
}

#[derive(Debug, Clone)]
pub struct DevFeeManager {
    rate: f64,
    enabled: bool,
    ledger: Ledger,
    active: Target,
    /// The user's mining since this launch, for the grace period.
    run_secs: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevFeeStatus {
    pub enabled: bool,
    pub percent: f64,
    pub wallet_configured: bool,
    pub active: Target,
    pub user_secs: f64,
    pub project_secs: f64,
    /// Measured share of effective time mined for the project (percent).
    pub effective_percent: f64,
    /// Mining seconds left in the running project block (`None` outside one).
    pub remaining_secs: Option<f64>,
}

impl DevFeeManager {
    pub fn new(percent: f64, enabled: bool, ledger: Ledger) -> Self {
        let mut m = Self {
            rate: (percent / 100.0).clamp(0.0, 0.05),
            enabled,
            ledger,
            active: Target::User,
            run_secs: 0.0,
        };
        // Saved under a higher share (an update lowered it): ahead by more than a block
        // only happens then. Start over, as `set_percent` does, instead of waiting for
        // the old surplus to run out.
        if m.owed() < -BLOCK_SECS {
            m.ledger = Ledger::default();
        }
        // Never at launch: `active` stays User until the grace period is mined.
        m
    }

    fn owed(&self) -> f64 {
        self.rate * (self.ledger.user_secs + self.ledger.project_secs) - self.ledger.project_secs
    }

    fn desired(&self, current: Target) -> Target {
        if !self.enabled || self.rate == 0.0 {
            return Target::User;
        }
        let owed = self.owed();
        match current {
            Target::User if self.run_secs < GRACE_SECS => Target::User,
            Target::User if owed >= BLOCK_SECS || (self.ledger.unfinished && owed > 0.0) => {
                Target::Project
            }
            Target::Project if owed <= 0.0 => Target::User,
            t => t,
        }
    }

    /// Account `effective_secs` of real mining for the active target and return the
    /// target that should be active from now on. Pass 0 while paused/idle/warming up.
    /// Time mined while the fee is off (e.g. a build without project wallet) is not
    /// counted: enabling the fee later must not charge it retroactively.
    pub fn tick(&mut self, effective_secs: f64) -> Target {
        if self.enabled && effective_secs > 0.0 && effective_secs.is_finite() {
            match self.active {
                Target::User => {
                    self.ledger.user_secs += effective_secs;
                    self.run_secs += effective_secs;
                }
                Target::Project => self.ledger.project_secs += effective_secs,
            }
        }
        self.set_active(self.desired(self.active));
        self.active
    }

    /// Switch, keeping `unfinished` true for as long as a block is open.
    fn set_active(&mut self, t: Target) {
        if t != self.active {
            self.ledger.unfinished = t == Target::Project;
        }
        self.active = t;
    }

    pub fn active(&self) -> Target {
        self.active
    }

    pub fn ledger(&self) -> Ledger {
        self.ledger
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        // Off mid-block: back to the user, the rest of the block stays owed.
        let unfinished = self.ledger.unfinished;
        self.set_active(self.desired(self.active));
        self.ledger.unfinished |= unfinished && self.owed() > 0.0;
    }

    /// Change the share (fee + donation). The ledger restarts so a higher share is
    /// never charged on past time; at most one unfinished block is dropped.
    pub fn set_percent(&mut self, percent: f64) {
        let rate = (percent / 100.0).clamp(0.0, 0.05);
        if rate != self.rate {
            self.rate = rate;
            self.ledger = Ledger::default();
            self.active = Target::User;
        }
    }

    pub fn status(&self) -> DevFeeStatus {
        let total = self.ledger.user_secs + self.ledger.project_secs;
        DevFeeStatus {
            enabled: self.enabled,
            percent: self.rate * 100.0,
            wallet_configured: build_wallet().is_some(),
            active: self.active,
            user_secs: self.ledger.user_secs,
            project_secs: self.ledger.project_secs,
            effective_percent: if total > 0.0 {
                self.ledger.project_secs / total * 100.0
            } else {
                0.0
            },
            // Each project second lowers what is owed by (1 - rate).
            remaining_secs: (self.active == Target::Project)
                .then(|| (self.owed() / (1.0 - self.rate)).max(0.0)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raising_the_share_is_not_retroactive() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        run(&mut m, 3000, 1.0);
        m.set_percent(DEFAULT_FEE_PERCENT + MAX_DONATION_PERCENT);
        // Past time is not billed again at the new rate.
        assert_eq!(m.active(), Target::User);
        assert_eq!(m.ledger(), Ledger::default());
        run(&mut m, 1_000_000, 1.0);
        let s = m.status();
        assert!(
            (s.effective_percent - (DEFAULT_FEE_PERCENT + MAX_DONATION_PERCENT)).abs() < 0.2,
            "{}",
            s.effective_percent
        );
    }

    fn run(m: &mut DevFeeManager, ticks: u32, step: f64) -> u32 {
        let mut switches = 0;
        let mut last = m.active();
        for _ in 0..ticks {
            let t = m.tick(step);
            if t != last {
                switches += 1;
                last = t;
            }
        }
        switches
    }

    #[test]
    fn converges_to_declared_rate() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        run(&mut m, 1_000_000, 2.0); // ~555 hours of 2s ticks
        let s = m.status();
        assert!(
            (s.effective_percent - DEFAULT_FEE_PERCENT).abs() < 0.06,
            "{}",
            s.effective_percent
        );
    }

    #[test]
    fn fifteen_minutes_after_about_25_hours() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        let mut t = 0.0;
        while m.tick(1.0) == Target::User {
            t += 1.0;
            assert!(t < 100_000.0);
        }
        // owed reaches BLOCK_SECS (900 s at 1%) when total ≈ 90000 s = 25 h.
        assert!((89_990.0..=90_010.0).contains(&t), "{t}");
        // The block lasts about 15 minutes, counted down by the status.
        let start = m.status().remaining_secs.unwrap();
        assert!((BLOCK_SECS..=BLOCK_SECS + 12.0).contains(&start), "{start}");
        let mut d = 0.0;
        while m.tick(1.0) == Target::Project {
            d += 1.0;
        }
        assert!((start - 2.0..=start + 2.0).contains(&d), "{d}");
        assert_eq!(m.status().remaining_secs, None);
    }

    #[test]
    fn few_switches() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        let switches = run(&mut m, 360_000, 1.0); // 100 hours
                                                  // ~4 project blocks -> ~8 switches, never constant flapping.
        assert!(switches <= 10, "{switches}");
    }

    #[test]
    fn time_with_fee_off_is_not_charged_later() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, false, Ledger::default());
        run(&mut m, 70_000, 1.0); // ~19 hours mined by a build without the fee
        m.set_enabled(true);
        assert_eq!(m.tick(1.0), Target::User);
        assert_eq!(m.ledger().user_secs, 1.0);
    }

    #[test]
    fn no_accrual_when_idle_or_paused() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        for _ in 0..100_000 {
            m.tick(0.0);
        }
        assert_eq!(m.ledger(), Ledger::default());
        assert_eq!(m.active(), Target::User);
        m.tick(f64::NAN);
        m.tick(-5.0);
        assert_eq!(m.ledger(), Ledger::default());
    }

    #[test]
    fn disabled_never_mines_for_project() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, false, Ledger::default());
        for _ in 0..100_000 {
            assert_eq!(m.tick(1.0), Target::User);
        }
        assert_eq!(m.ledger().project_secs, 0.0);
    }

    #[test]
    fn restart_restores_debt_without_double_charging() {
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        for _ in 0..89_000 {
            m.tick(1.0);
        }
        let saved = m.ledger();
        // Simulated restart: a new manager from the persisted ledger.
        let mut m2 = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, saved);
        assert_eq!(m2.active(), Target::User);
        let mut user = 0.0;
        while m2.tick(1.0) == Target::User {
            user += 1.0;
        }
        // Only the remaining ~1000 s are needed before the first block, not 25 h again.
        assert!((990.0..1_100.0).contains(&user), "{user}");
        // Closed in the middle of a block: the next launch starts for the user, then the
        // rest of the block runs after the grace period (no free pass, no extra).
        for _ in 0..300 {
            m2.tick(1.0);
        }
        let mid = m2.ledger();
        assert!(mid.unfinished);
        let mut m3 = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, mid);
        assert_eq!(m3.active(), Target::User);
        let mut grace = 0.0;
        while m3.tick(1.0) == Target::User {
            grace += 1.0;
        }
        assert!(
            (GRACE_SECS - 1.0..=GRACE_SECS + 1.0).contains(&grace),
            "{grace}"
        );
        let rest = m3.status().remaining_secs.unwrap();
        assert!((590.0..=620.0).contains(&rest), "{rest}");
    }

    #[test]
    fn a_ledger_saved_at_a_higher_share_starts_over() {
        // 100 hours at the old 2%: 2 hours went to the project.
        let old = Ledger {
            user_secs: 352_800.0,
            project_secs: 7_200.0,
            ..Ledger::default()
        };
        let m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, old);
        assert_eq!(m.ledger(), Ledger::default());
        // Restarting right after a block at the same share keeps the ledger.
        let mut m = DevFeeManager::new(DEFAULT_FEE_PERCENT, true, Ledger::default());
        while m.tick(1.0) == Target::User {}
        while m.tick(1.0) == Target::Project {}
        let saved = m.ledger();
        assert_eq!(
            DevFeeManager::new(DEFAULT_FEE_PERCENT, true, saved).ledger(),
            saved
        );
    }

    #[test]
    fn rate_is_capped() {
        let m = DevFeeManager::new(50.0, true, Ledger::default());
        assert_eq!(m.status().percent, 5.0);
    }

    #[test]
    fn disabling_switches_back_immediately() {
        let mut m = DevFeeManager::new(
            DEFAULT_FEE_PERCENT,
            true,
            Ledger {
                user_secs: 100_000.0,
                ..Ledger::default()
            },
        );
        // A block is owed, yet a launch never starts on it.
        assert_eq!(m.active(), Target::User);
        run(&mut m, GRACE_SECS as u32, 1.0);
        assert_eq!(m.active(), Target::Project);
        m.set_enabled(false);
        assert_eq!(m.active(), Target::User);
        // The rest of the block stays owed for when the fee is on again.
        assert!(m.ledger().unfinished);
    }
}
