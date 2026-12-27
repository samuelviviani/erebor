//! The next payout: what each pool or account holds for the user and how far it is from
//! its minimum. A balance the pool reports is shown as such; elsewhere Erebor adds up what
//! this computer mined there and says it is an estimate. What a pool credits also becomes the worth of the work
//! it was for (`Engine::settle`).

use super::*;
use crate::payouts::{self, Api, Payment, Progress, Reading, Route};
use crate::store::{CREDITED, MEASURED};
use serde::Deserialize;

const BOOK: &str = "payouts";
/// How often a balance is read: rarely in the background (it also warns when a payout is
/// ready), sooner while somebody looks.
const READ_EVERY: i64 = 1800;
const READ_WATCHED: i64 = 180;
const RECENT_DAYS: f64 = 7.0;
/// A wallet or pool left behind stays listed while it may still hold something.
const PAST_DAYS: i64 = 90;
/// Longer than this between two looks, nobody knows who was mining to a shared wallet.
const BLIND_SECS: i64 = 4 * READ_EVERY;
/// The stretch of time the pool measures work over.
const MEASURE_SECS: i64 = 1800;
/// A total that fell is a payment on its way; still lower after this, it was taken back.
const FELL_SECS: i64 = 86_400;

/// Up to where the work for a destination has the worth the pool gave it.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(super) struct Settled {
    pub(super) at: i64,
    /// `Reading::earned` then.
    earned: f64,
    /// `Reading::work` summed over the looks since: this computer's part of what comes in.
    work: (f64, f64),
    /// The last look, and whether two were ever too far apart.
    pub(super) seen: i64,
    blind: bool,
    /// P2Pool: the last payment counted in `earned`.
    #[serde(default)]
    paid_to: i64,
    /// Since when the pool's total is lower than `earned`.
    fell: Option<i64>,
}

/// What is remembered about a destination, in the store (so demo and real never mix).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Entry {
    route: Route,
    #[serde(default)]
    reading: Option<Reading>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    tried: i64,
    /// Balances over the last days, an hour apart at least.
    #[serde(default)]
    history: Vec<(i64, f64)>,
    #[serde(default)]
    pub(super) settled: Option<Settled>,
    /// Whether the minimum was reached at the last look; `None` before the first one.
    #[serde(default)]
    reached: Option<bool>,
}

pub(super) type Book = std::collections::BTreeMap<String, Entry>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payout {
    #[serde(flatten)]
    pub route: Route,
    /// Where this computer's work is paid now; `false`: a wallet or pool used before.
    pub current: bool,
    pub simulated: bool,
    /// The pool's own figure. `None` where it publishes none, or before the first answer.
    pub balance: Option<f64>,
    pub unconfirmed: Option<f64>,
    /// When the pool said so.
    pub as_of: Option<i64>,
    /// The last attempt failed; `balance` is the last known one.
    pub error: Option<String>,
    /// Without a balance: what this computer mined there.
    pub estimate: Option<f64>,
    /// The same, known also next to a balance.
    pub mined: Option<f64>,
    /// Since when `mined` counts.
    pub mined_since: Option<i64>,
    /// Recent average coming in, in `currency`; electricity is never taken off.
    pub per_day: Option<f64>,
    /// `per_day` is the pool's (every miner of that wallet), not only this computer's.
    pub per_day_from_pool: bool,
    pub progress: Option<Progress>,
    /// One unit of `currency` in the settings' currency.
    pub price: Option<f64>,
    pub price_currency: String,
    pub payments: Vec<Payment>,
}

impl Engine {
    pub(super) fn book(&self) -> Book {
        load_kv(&self.store, BOOK)
    }

    pub(super) fn save_book(&self, b: &Book) {
        if let Ok(s) = serde_json::to_string(b) {
            let _ = self.store.kv_set(BOOK, &s);
        }
    }

    /// Where a coin mined here is paid.
    pub(super) fn route(&self, coin: &Coin) -> Option<Route> {
        match self.coin_wallet(coin) {
            Some(addr) => {
                let choice = self.config.coin_pools.get(coin.id).cloned();
                payouts::coin_route(
                    coin,
                    addr,
                    &choice.unwrap_or_default(),
                    self.on_backup && self.is_active() && self.coin.id == coin.id,
                )
            }
            None if self.payout_reaches(coin) => payouts::main_route(&self.config),
            None => None,
        }
    }

    fn payout_reaches(&self, coin: &Coin) -> bool {
        wallet::payout_blocker(coin, &self.config.wallet, false, self.config.demo_mode).is_none()
    }

    /// Every destination in the settings: a coin with its own wallet, and the main payout.
    fn routes(&self) -> Vec<Route> {
        let mut out: Vec<Route> = Vec::new();
        for r in coins::COINS.iter().filter_map(|c| self.route(c)) {
            if !out.iter().any(|o| o.key == r.key) {
                out.push(r);
            }
        }
        out
    }

    /// An amount of BTC-valued work, or of a coin, as the pool credits it.
    pub(super) fn credited(&self, r: &Route, (btc, coin): (f64, f64)) -> Option<f64> {
        match r.coin.as_deref().and_then(coins::find) {
            Some(c) => {
                let pool = self.coin_market(c.id).map_or(0.0, |m| m.pool_fee_percent);
                Some(coin * (1.0 - pool / 100.0) * (1.0 - c.miner_fee_percent / 100.0))
            }
            None if r.currency == "BTC" => Some(btc),
            None => {
                let price = *self.market.btc.as_ref()?.payouts.get(&r.currency)?;
                Some(btc / price)
            }
        }
    }

    fn mined_there(&self, r: &Route, from: i64, to: i64) -> (Option<f64>, Option<i64>) {
        match self.store.dest_totals(&r.key, from, to) {
            Ok((_, _, None)) => (Some(0.0), None),
            Ok((btc, coin, first)) => (self.credited(r, (btc, coin)), first),
            Err(_) => (None, None),
        }
    }

    fn payout_view(&self, e: &Entry, current: bool) -> Payout {
        let now = now_unix();
        let r = &e.route;
        let reading = e.reading.as_ref();
        let (mined, first) = self.mined_there(r, 0, i64::MAX);
        let estimate = reading
            .is_none()
            .then_some(mined)
            .flatten()
            .filter(|_| first.is_some());
        let pool_rate = payouts::daily_income(&e.history);
        let per_day = pool_rate.or_else(|| {
            let week = now - (RECENT_DAYS * 86_400.0) as i64;
            let (sum, first) = self.mined_there(r, week, i64::MAX);
            // At least a day: two hours of mining say little about tomorrow.
            let days = ((now - first?) as f64 / 86_400.0).clamp(1.0, RECENT_DAYS);
            sum.map(|s| s / days)
        });
        let threshold = reading.and_then(|r| r.threshold).or(r.threshold);
        let balance = reading.map(|r| r.balance);
        let unit_btc = match &r.coin {
            Some(id) => self.coin_market(id).map(|m| m.price_btc),
            None if r.currency == "BTC" => Some(1.0),
            None => self
                .market
                .btc
                .as_ref()
                .and_then(|b| b.payouts.get(&r.currency).copied()),
        };
        Payout {
            route: Route {
                threshold,
                ..r.clone()
            },
            current,
            simulated: self.config.demo_mode,
            balance,
            unconfirmed: reading.and_then(|r| r.unconfirmed).filter(|u| *u > 0.0),
            as_of: reading.map(|r| r.at),
            error: e.error.clone(),
            estimate,
            mined,
            mined_since: first,
            per_day,
            per_day_from_pool: pool_rate.is_some(),
            progress: balance
                .or(estimate)
                .and_then(|a| payouts::progress(a, threshold, per_day)),
            price: unit_btc.zip(self.btc_price()).map(|(u, b)| u * b),
            price_currency: self.config.energy.currency.clone(),
            payments: reading.map(|r| r.payments.clone()).unwrap_or_default(),
        }
    }

    fn entry(&self, book: &Book, r: Route) -> Entry {
        match book.get(&r.key) {
            Some(e) => Entry {
                route: r,
                ..e.clone()
            },
            None => Entry {
                route: r,
                reading: None,
                error: None,
                tried: 0,
                history: Vec::new(),
                settled: None,
                reached: None,
            },
        }
    }

    /// Every payout on its way, those in use first. Never waits for the network: balances
    /// are read by the "payouts" loop, sooner now that somebody asked.
    pub fn payouts(&mut self) -> Vec<Payout> {
        self.payouts_asked = Some(Instant::now());
        self.flush_sample();
        let book = self.book();
        let routes = self.routes();
        let past: Vec<&Entry> = book
            .values()
            .filter(|e| !routes.iter().any(|r| r.key == e.route.key))
            .collect();
        let mut out: Vec<Payout> = routes
            .iter()
            .filter(|r| r.api != Api::P2Pool) // paid block by block: no next payout to wait for
            .map(|r| self.payout_view(&self.entry(&book, r.clone()), true))
            .collect();
        let recent = now_unix() - PAST_DAYS * 86_400;
        out.extend(past.into_iter().map(|e| self.payout_view(e, false)).filter(
            |p| match p.balance {
                Some(b) => b > 0.0,
                None => {
                    p.estimate.is_some_and(|e| e > 0.0)
                        && self.mined_there(&p.route, recent, i64::MAX).1.is_some()
                }
            },
        ));
        out
    }

    /// Balances to read now. Demo mode reads none.
    pub(super) fn payouts_due(&self) -> Vec<Route> {
        if self.config.demo_mode {
            return Vec::new();
        }
        let watched = self
            .payouts_asked
            .is_some_and(|t| t.elapsed() < Duration::from_secs(60));
        let every = if watched { READ_WATCHED } else { READ_EVERY };
        let book = self.book();
        let left_behind = book
            .values()
            .filter(|e| e.reading.as_ref().is_some_and(|r| r.balance > 0.0))
            .map(|e| e.route.clone());
        let mut due = self.routes();
        for r in left_behind {
            if !due.iter().any(|d| d.key == r.key) {
                due.push(r);
            }
        }
        due.retain(|r| {
            r.api != Api::None
                && book
                    .get(&r.key)
                    .is_none_or(|e| (now_unix() - e.tried).abs() >= every)
        });
        due
    }

    /// What came in since the last time becomes the worth of the work done here meanwhile,
    /// instead of our calculation. On a shared wallet this computer gets its part of the
    /// hashrate the pool saw. Until something comes in, or while it can't be told whose it
    /// is, the calculation stays and says it is one.
    fn settle(&mut self, e: &mut Entry, r: &Reading) {
        let Some(earned) = r.earned else { return };
        self.flush_sample();
        let now = now_unix() + 1; // the sample just stored is in
        let start = Settled {
            at: now,
            earned,
            seen: now,
            paid_to: r.payments.first().map_or(0, |p| p.ts),
            ..Default::default()
        };
        let Some(s) = e.settled.as_mut() else {
            e.settled = Some(start);
            return;
        };
        s.blind |= now - s.seen > BLIND_SECS;
        s.seen = now;
        if let Some((own, all)) = r.work {
            s.work.0 += own;
            s.work.1 += all;
        }
        let came = earned - s.earned;
        // Sums of decimals: the last digits are noise.
        let noise = earned.abs() * 1e-9;
        if came <= noise {
            let fell = (came < -noise).then(|| s.fell.unwrap_or(now));
            s.fell = fell;
            if fell.is_some_and(|f| now - f > FELL_SECS) {
                e.settled = Some(start);
            }
            return;
        }
        s.fell = None;
        let (from, (own, all), blind) = (s.at, s.work, s.blind);
        if all <= 0.0 {
            return; // whose it is comes with a next look
        }
        let Some(calculated) = self.mined_there(&e.route, from, now).0 else {
            return;
        };
        if calculated <= 0.0 {
            return; // credited late: it goes to the next work, or it is another computer's
        }
        let part = own / all;
        // Not in the pool's list although it mined, or a shared wallet nobody watched.
        let unknown = part <= 0.0 || (blind && part < 0.999);
        if !unknown {
            let factor = came * part / calculated;
            if self
                .store
                .settle(&e.route.key, from, now, factor, CREDITED)
                .is_err()
            {
                return;
            }
            self.mined_loaded = false;
        }
        e.settled = Some(start);
    }

    /// A Kryptex account mining now, every half hour: its balance is private, but not the
    /// work the pool measured. Kryptex pays per share, so that is what it credits.
    pub(super) fn measure_due(&self) -> Option<(Route, &'static Coin)> {
        if self.config.demo_mode || self.state != RunState::Running {
            return None;
        }
        let r = self.route(self.coin)?;
        let account = r.provider == "kryptex" && r.coin.is_none();
        let since = (now_unix() - self.measured_to).abs();
        (account && since >= MEASURE_SECS).then_some((r, self.coin))
    }

    /// The pool's hashrate over the last half hour takes the place of the miner's own.
    pub(super) fn set_measured(&mut self, key: &str, res: Result<f64, String>) {
        self.flush_sample();
        let now = now_unix() + 1;
        // Rounds follow each other without a hole; after a stop, only what the pool covers.
        let from = match now - self.measured_to {
            d if d < MEASURE_SECS + 300 => self.measured_to,
            _ => now - MEASURE_SECS,
        };
        self.measured_to = now;
        let (Ok(pool), Ok((hashes, secs))) = (res, self.store.dest_work(key, from, now)) else {
            return;
        };
        // Started meanwhile: the pool's average says little yet.
        if secs < (now - from) as f64 * 0.9 {
            return;
        }
        let factor = pool / (hashes / secs);
        // Far off it isn't a measure of this computer (a name used twice, no shares yet).
        if (0.3..3.0).contains(&factor)
            && self.store.settle(key, from, now, factor, MEASURED).is_ok()
        {
            self.mined_loaded = false;
        }
    }

    /// An answer (or its lack) from a pool.
    pub(super) fn set_payout(&mut self, route: Route, res: Result<Reading, String>) {
        if self.config.demo_mode {
            return; // asked before demo mode was turned on
        }
        let mut book = self.book();
        let mut e = self.entry(&book, route);
        e.tried = now_unix();
        let mut sent = None;
        match res {
            Ok(mut r) => {
                let straight = e.route.api == Api::P2Pool;
                if straight {
                    // Only payments: they add up here. It names no workers, and the person
                    // was told to turn it on where one computer mines to the address.
                    let (had, to) = e
                        .settled
                        .as_ref()
                        .map_or((0.0, 0), |s| (s.earned, s.paid_to));
                    let new = r.payments.iter().filter(|p| p.ts > to);
                    r.earned = Some(had + new.map(|p| p.amount).sum::<f64>());
                    r.work = Some((1.0, 1.0));
                }
                self.settle(&mut e, &r);
                e.error = None;
                if let (Some(old), Some(new)) = (&e.reading, r.payments.first()) {
                    if old.payments.first().map_or(old.at, |p| p.ts) < new.ts && !straight {
                        sent = Some(new.amount);
                    }
                }
                if e.history.last().is_none_or(|l| r.at - l.0 >= 3600) {
                    e.history.push((r.at, r.balance));
                }
                let week = r.at - (RECENT_DAYS * 86_400.0) as i64;
                e.history.retain(|h| h.0 >= week);
                e.reading = Some(r);
            }
            Err(err) => e.error = Some(err),
        }
        if let Some(amount) = sent {
            let what = format!(
                "{} {} · {}",
                payouts::coin_amount(amount),
                e.route.currency,
                e.route.name
            );
            self.alert(Level::Info, "payout_sent", Some(what));
        }
        book.insert(e.route.key.clone(), e);
        self.save_book(&book);
    }

    /// Say it, once, when a minimum is reached: confirmed by the pool, or by our estimate.
    pub(super) fn check_payouts(&mut self) {
        if self.config.demo_mode {
            return;
        }
        let mut book = self.book();
        let mut news = Vec::new();
        let mut changed = false;
        for r in self.routes() {
            let mut e = self.entry(&book, r);
            let p = self.payout_view(&e, true);
            let Some(g) = p.progress else { continue };
            let reached = g.percent >= 100.0;
            if e.reached == Some(reached) {
                continue;
            }
            if reached && e.reached == Some(false) {
                let amount = p.balance.or(p.estimate).unwrap_or_default();
                let code = if p.balance.is_some() {
                    "payout_reached"
                } else {
                    "payout_reached_estimate"
                };
                news.push((
                    code,
                    format!(
                        "{} {} · {}",
                        payouts::coin_amount(amount),
                        p.route.currency,
                        p.route.name
                    ),
                ));
            }
            e.reached = Some(reached);
            book.insert(e.route.key.clone(), e);
            changed = true;
        }
        if changed {
            self.save_book(&book);
        }
        for (code, what) in news {
            self.alert(Level::Info, code, Some(what));
        }
    }
}
