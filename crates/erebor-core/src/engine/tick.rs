//! The periodic work `tick()` does every `TICK`: sampling, dev fee, safety rules,
//! holds (idle, price) and the schedule.

use super::*;

impl Engine {
    pub fn tick(&mut self) {
        let now = Instant::now();
        let dt = self
            .last_tick
            .map(|t| now.duration_since(t).as_secs_f64())
            .unwrap_or(0.0);
        let dt = if dt > MAX_TICK_GAP { 0.0 } else { dt };
        if self.miner.is_some() {
            self.last_tick = Some(now);
        }
        self.live = self.monitor.live();
        self.refresh_mined();
        self.keep_reading();
        self.sleep_tick();

        if let Some(at) = self.restart_at {
            if now >= at {
                self.restart_at = None;
                if let Err(e) = self.start(false) {
                    self.error = Some(e.clone());
                    self.alert(Level::Error, "restart_failed", Some(e));
                } else {
                    self.alert(Level::Info, "miner_restarted", None);
                }
            }
        }
        if self.resume_at.is_some_and(|(t, _)| now >= t) {
            let (_, by_schedule) = self.resume_at.take().unwrap();
            if let Err(e) = self.start(by_schedule) {
                self.alert(Level::Error, "restart_failed", Some(e));
            }
        }
        if self.rules_off_until.is_some_and(|t| now >= t) {
            self.rules_off_until = None;
            // The hours count again too: outside them, the schedule stops it.
            self.started_by_schedule = self.config.schedule.enabled;
        }
        self.apply_schedule();
        self.apply_holds();
        let blocked = !self.blocked_miners().is_empty();
        if blocked && !self.was_blocked {
            self.alert(Level::Error, "blocked_by_antivirus", None);
        }
        self.was_blocked = blocked;

        let Some(miner) = self.miner.as_mut() else {
            return;
        };
        if let Some(reason) = miner.take_exit() {
            self.on_crash(reason);
            return;
        }
        match miner.stats() {
            Ok(s) => {
                self.api_failures = 0;
                self.stats = Some(s);
            }
            Err(e) => {
                self.api_failures += 1;
                if self.api_failures >= 3 {
                    self.stats = None;
                }
                if self.api_failures == 15 {
                    self.alert(Level::Warning, "miner_api_unreachable", Some(e));
                }
            }
        }

        let hashing = self.state == RunState::Running
            && self
                .stats
                .as_ref()
                .is_some_and(|s| !s.paused && s.current_hashrate().is_some_and(|h| h > 0.0));
        self.hashed |= hashing;
        let ran = self.session.map_or(Duration::ZERO, |s| s.2.elapsed());
        let online = self.offline_since.is_none();
        if !self.hashed && online && self.state == RunState::Running && ran >= NO_SPEED_AFTER {
            // Runs, but its speed can't be read or it doesn't mine: a new release may have
            // changed. Erebor's own version is left alone, waiting as it always did.
            if self.refuse_miner() {
                self.end_session("miner_updated");
                self.state = RunState::Error;
                self.error = Some("no_hashrate".into());
                return;
            }
        }
        let eff = if hashing { dt } else { 0.0 };
        self.accumulate(eff);

        let prev = self.devfee.active();
        let next = self.devfee.tick(eff);
        if next != prev {
            self.switch_target(next);
        }

        if let Some((_, _, started)) = self.session {
            if started.elapsed() > Duration::from_secs(600) {
                self.restart_attempts = 0;
            }
        }
        self.check_temperature();
        self.check_outside();
        self.check_pool_failover();
        self.tune_tick();
        self.learn_hashrate();
        self.auto_switch();
        self.refresh_mined();
    }

    /// `mined` as the pool credits it: after its fee and the miner's.
    pub(super) fn mined_net(&self) -> Vec<crate::store::CoinAmount> {
        let mut out = self.mined.clone();
        for m in &mut out {
            let pool = self
                .coin_market(&m.coin)
                .map_or(0.0, |c| c.pool_fee_percent);
            let miner = coins::find(&m.coin).map_or(0.0, |c| c.miner_fee_percent);
            let net = (1.0 - pool / 100.0) * (1.0 - miner / 100.0);
            m.amount *= net;
            m.confirmed *= net;
        }
        out
    }

    /// Coins at today's prices: all of them, and the part the pools confirmed.
    pub(super) fn mined_btc(&self, mined: &[crate::store::CoinAmount]) -> Option<(f64, f64)> {
        let mut total = None;
        for m in mined {
            if let Some(c) = self.coin_market(&m.coin) {
                let t = total.get_or_insert((0.0, 0.0));
                t.0 += m.amount * c.price_btc;
                t.1 += m.confirmed * c.price_btc;
            }
        }
        total
    }

    pub(super) fn refresh_mined(&mut self) {
        if self.mined_loaded {
            return;
        }
        match self.store.coin_totals(0, now_unix() + 1) {
            Ok(m) => {
                self.mined = m;
                self.mined_loaded = true;
            }
            Err(_) => self.mined.clear(),
        }
    }

    /// Add a stored sample to `mined`, as `Store::coin_totals` would count it.
    fn add_mined(&mut self, s: &Sample) {
        let (Some(h), Some(per_hash)) = (s.hashrate, s.xmr_per_hash) else {
            return;
        };
        if s.target != Target::User || h <= 0.0 {
            return;
        }
        match self.mined.iter_mut().find(|m| m.coin == s.coin) {
            Some(m) => {
                m.amount += h * s.secs * per_hash;
                m.secs += s.secs;
            }
            None => self.mined.push(crate::store::CoinAmount {
                coin: s.coin.clone(),
                amount: h * s.secs * per_hash,
                confirmed: 0.0,
                secs: s.secs,
            }),
        }
        self.mined.sort_by(|a, b| b.secs.total_cmp(&a.secs));
    }

    fn switch_target(&mut self, next: Target) {
        self.flush_sample();
        self.acc_target = next;
        let pool = self.pool_target(next);
        let res = match self.miner.as_mut() {
            Some(m) => m.switch_pool(&pool),
            None => return,
        };
        // No alert: the status itself says "Dev fee session" with a countdown (app, CLI, TUI).
        if let Err(e) = res {
            // Restart the miner on the right target. Only XMRig switches pool live: for
            // the others this restart is the normal way, not something to report.
            if e != "hot_switch_unsupported" {
                self.alert(Level::Warning, "switch_failed_restarting", Some(e));
            }
            let by_schedule = self.started_by_schedule;
            self.end_session("devfee_switch");
            self.state = RunState::Stopped;
            if let Err(e) = self.start(by_schedule) {
                self.state = RunState::Error;
                self.error = Some(e);
            }
        }
    }

    fn accumulate(&mut self, eff: f64) {
        let Some(s) = &self.stats else { return };
        let (a, r) = (s.accepted, s.rejected);
        let delta = |cur: u64, last: u64| if cur >= last { cur - last } else { cur };
        self.acc.accepted += delta(a, self.last_shares.0);
        self.acc.rejected += delta(r, self.last_shares.1);
        self.last_shares = (a, r);
        if eff <= 0.0 {
            return;
        }
        self.acc.secs += eff;
        if let Some(h) = s.current_hashrate() {
            self.acc.hash_secs += h * eff;
            self.acc.hash_known_secs += eff;
        }
        if let Some((w, measured)) = self.paid_watts(self.coin, self.power(self.coin.device)) {
            self.acc.power_j += w * eff;
            self.acc.power_secs += eff;
            self.acc.power_guessed |= !measured;
        }
        if let Some(t) = self.mining_temp(self.coin.device) {
            self.acc.temp_sum += t as f64;
            self.acc.temp_n += 1;
        }
        if self.acc.secs >= SAMPLE_SECS {
            self.flush_sample();
        }
    }

    pub(super) fn flush_sample(&mut self) {
        let a = std::mem::take(&mut self.acc);
        if a.secs <= 0.0 {
            return;
        }
        let sample = Sample {
            ts: now_unix(),
            secs: a.secs,
            hashrate: (a.hash_known_secs > 0.0).then(|| a.hash_secs / a.hash_known_secs),
            target: self.acc_target,
            accepted: a.accepted,
            rejected: a.rejected,
            // Coin-per-hash of the coin being mined (column name kept from v1).
            xmr_per_hash: if self.coin.id == "XMR" {
                self.market.network.as_ref().and_then(|n| n.xmr_per_hash())
            } else {
                self.coin_market(self.coin.id).map(|m| m.coin_per_hash)
            },
            // Only what covers the whole window; what wasn't all measured says so.
            power_w: (a.power_secs >= a.secs * 0.99).then(|| a.power_j / a.power_secs),
            power_measured: !a.power_guessed,
            temp_c: (a.temp_n > 0).then(|| a.temp_sum / a.temp_n as f64),
            coin: self.coin.id.into(),
            btc_per_hash: self
                .coin_market(self.coin.id)
                .map(|m| m.btc_per_hash(self.coin)),
            price_kwh: self.energy_price(),
            dest: (self.acc_target == Target::User)
                .then(|| self.route(self.coin))
                .flatten()
                .and_then(|r| self.store.dest_id(&r.key).ok()),
        };
        // The dev-fee ledger is saved with the sample, in the same commit.
        let saved = match serde_json::to_string(&self.devfee.ledger()) {
            Ok(l) => self
                .store
                .insert_sample_and_kv(&sample, "devfee_ledger", &l),
            Err(_) => self.store.insert_sample(&sample),
        };
        match saved {
            Ok(()) if self.mined_loaded => self.add_mined(&sample),
            Ok(()) => {}
            Err(e) => {
                self.alert(Level::Warning, "storage_error", Some(e.to_string()));
                self.persist_ledger();
            }
        }
    }

    pub(super) fn persist_ledger(&self) {
        if let Ok(s) = serde_json::to_string(&self.devfee.ledger()) {
            let _ = self.store.kv_set("devfee_ledger", &s);
        }
    }

    /// Things outside Erebor that slow its mining down, checked once a minute while it
    /// mines: another miner on this computer (they share the hardware and both slow down),
    /// and a graphics card held below its stock power by a limit Erebor didn't set (its own
    /// efficiency search and power limit are left alone). Shown while they last; each said
    /// once a run, as a warning that also reaches Telegram and the webhook: remote agents have no screen.
    pub(super) fn check_outside(&mut self) {
        if !self.is_active() {
            self.outside = Outside::default();
            return;
        }
        if self.outside_at.is_some_and(|t| t.elapsed() < OUTSIDE_POLL) {
            return;
        }
        self.outside_at = Some(Instant::now());
        let ours = self.miner.as_ref().and_then(|m| m.pid());
        let others = (self.others_source)(ours);
        let gpu = self.coin.device == Device::Gpu && self.tune.is_none();
        let set = self.config.performance.gpu_power_limit_w.map(f64::from);
        // Erebor's own limit isn't what the driver enforces: refused (only an administrator
        // may set one), or replaced by another limit set outside Erebor (a boot script).
        let mut ignored = set.filter(|_| gpu).and_then(|w| {
            self.live.gpus.iter().find_map(|g| {
                g.power_limit_w
                    .filter(|l| (l - w).abs() > 5.0)
                    .map(|l| (w, l))
            })
        });
        // Allowed since this run started (`erebor gpu allow`): set it now.
        if ignored.is_some() && !self.driver_limit {
            self.apply_driver_limit();
            ignored = ignored.filter(|_| !self.driver_limit);
        }
        let capped = (gpu && set.is_none())
            .then(|| {
                self.live
                    .gpus
                    .iter()
                    .find_map(|g| match (g.power_limit_w, g.power_stock_w) {
                        (Some(l), Some(s)) if l < s * 0.95 => Some((l, s)),
                        _ => None,
                    })
            })
            .flatten();
        if !others.is_empty() && !self.outside_said.0 {
            self.outside_said.0 = true;
            self.alert(Level::Warning, "other_miner", Some(others.join(", ")));
        }
        if let Some((l, s)) = capped.filter(|_| !self.outside_said.1) {
            self.outside_said.1 = true;
            self.alert(
                Level::Warning,
                "gpu_power_capped",
                Some(format!("{l:.0} W / {s:.0} W")),
            );
        }
        if let Some((w, l)) = ignored.filter(|_| !self.outside_said.2) {
            self.outside_said.2 = true;
            self.alert(
                Level::Warning,
                "gpu_limit_ignored",
                Some(format!("{w:.0} W / {l:.0} W")),
            );
        }
        let gpu_limit_fix = ignored.and(if cfg!(target_os = "linux") {
            (self.power_needs_allow)(&self.gpu_names).then_some("allow")
        } else if cfg!(windows) {
            Some("admin")
        } else {
            None
        });
        self.outside = Outside {
            other_miners: others,
            gpu_power_capped: capped,
            gpu_limit_ignored: ignored,
            gpu_limit_fix,
        };
    }

    /// Forget what slowed mining down and look again once the readings have settled.
    pub(super) fn recheck_outside(&mut self) {
        self.outside = Outside::default();
        self.outside_at = Instant::now().checked_sub(OUTSIDE_POLL - OUTSIDE_SETTLE);
    }

    fn check_temperature(&mut self) {
        let Some(t) = self.live.max_temp_c() else {
            self.hot_ticks = 0;
            return;
        };
        if t < self.config.safety.max_temp_c {
            self.hot_ticks = 0;
            return;
        }
        self.hot_ticks += 1;
        if self.hot_ticks == 1 {
            self.alert(
                Level::Warning,
                "temperature_high",
                Some(format!("{t:.0} °C")),
            );
        }
        if self.config.safety.stop_on_overheat && self.hot_ticks >= HOT_TICKS_TO_STOP {
            self.stop("overheat");
            self.alert(Level::Error, "stopped_overheat", Some(format!("{t:.0} °C")));
        }
    }

    pub(super) fn params(&self) -> Params {
        let price =
            self.market
                .price
                .as_ref()
                .and_then(|p| match self.config.energy.currency.as_str() {
                    "EUR" => Some(p.eur),
                    "USD" => Some(p.usd),
                    c => Some(p.eur * self.market.btc.as_ref()?.exchange("EUR", c)?),
                });
        Params {
            xmrig_donate_percent: self
                .miner
                .as_ref()
                .map(|m| m.info().builtin_donation_percent)
                .unwrap_or(if self.config.demo_mode {
                    0.0
                } else {
                    xmrig::XMRIG_DONATE_LEVEL as f64
                }),
            pool_fee_percent: if self.coin.own_endpoint() || wallet::via_unmineable(self.payout()) {
                self.coin_market(self.coin.id).map(|m| m.pool_fee_percent)
            } else {
                pools::find(&self.config.pool.id).map(|p| p.fee_percent)
            },
            price,
            btc_price: self.btc_price(),
            price_per_kwh: self.config.energy.price_per_kwh,
        }
    }

    /// Measured draw of the hardware doing the mining: the GPUs (summed) for GPU
    /// coins, the CPU package for CPU coins. Never a user guess.
    pub(super) fn power(&self, device: Device) -> Option<f64> {
        match device {
            Device::Gpu => self
                .mining_gpus()
                .filter_map(|g| g.power_w)
                .fold(None, |a, w| Some(a.unwrap_or(0.0) + w)),
            Device::Cpu => self.live.power_w,
        }
    }

    /// Cards the miner keeps busy: an idle one (the processor's own graphics, a display
    /// card) is not mining, and its heat or draw is not the miner's. All of them when no
    /// card reports its load.
    // ponytail: load ≥ 50% as "mining"; map the miner's device ids if a busy idle card fools it.
    fn mining_gpus(&self) -> impl Iterator<Item = &crate::hardware::GpuLive> {
        let busy = |g: &&crate::hardware::GpuLive| g.util_percent.is_some_and(|u| u >= 50.0);
        let any = self.live.gpus.iter().any(|g| busy(&g));
        self.live.gpus.iter().filter(move |g| !any || busy(g))
    }

    /// Temperature of the part that mines: the hottest busy card for a GPU coin, else the
    /// CPU. Stored with each sample, so the history never shows an idle part's reading.
    pub(super) fn mining_temp(&self, device: Device) -> Option<f32> {
        match device {
            Device::Gpu => self.mining_gpus().filter_map(|g| g.temp_c).reduce(f32::max),
            Device::Cpu => self.live.cpu_temp_c,
        }
    }

    /// What a kWh costs right now: the market price, else the user's band (or base) price.
    pub(super) fn energy_price(&self) -> Option<f64> {
        use chrono::{Datelike, Local, Timelike};
        let now = Local::now();
        self.spot_price().or_else(|| {
            energy::grid_price(
                &self.config.energy,
                now.weekday().num_days_from_monday() as usize,
                (now.hour() * 60 + now.minute()) as u16,
            )
        })
    }

    /// Dynamic tariff price per kWh now (market + surcharge, never below 0), when set up
    /// and known for this hour; otherwise the bands and base price apply.
    pub(super) fn spot_price(&self) -> Option<f64> {
        energy::spot_at(&self.spot_prices(), now_unix())
    }

    /// The day's dynamic prices in the bill's currency, surcharge included. The market
    /// quotes euros: without an exchange rate there are none, and the bands apply.
    pub(super) fn spot_prices(&self) -> Vec<(i64, f64)> {
        let e = &self.config.energy;
        let rate = match (e.currency.as_str(), &self.market.btc) {
            ("EUR", _) => Some(1.0),
            (c, Some(b)) => b.exchange("EUR", c),
            _ => None,
        };
        let Some(rate) = rate.filter(|_| e.dynamic.enabled) else {
            return Vec::new();
        };
        let paid = |p: f64| (p * rate + e.dynamic.surcharge).max(0.0);
        self.spot.iter().map(|(t, p)| (*t, paid(*p))).collect()
    }

    /// Prices to fetch now (zone), when the dynamic tariff is on and the last fetch is
    /// older than an hour (or failed more than 10 minutes ago).
    pub(super) fn spot_due(&self) -> Option<String> {
        let d = &self.config.energy.dynamic;
        let every = if self.spot_error.is_some() { 600 } else { 3600 };
        (d.enabled
            && !self.config.demo_mode
            && self.spot_at.is_none_or(|t| t.elapsed().as_secs() >= every))
        .then(|| d.zone.clone())
    }

    pub fn set_spot(&mut self, r: Result<Vec<(i64, f64)>, String>) {
        self.spot_at = Some(Instant::now());
        match r {
            Ok(p) if !p.is_empty() => {
                self.spot = p;
                self.spot_error = None;
            }
            Ok(_) => self.spot_error = Some("no_prices".into()),
            Err(e) => self.spot_error = Some(e),
        }
    }

    /// Would mining the coin lose money at today's price? `None`: not enough data,
    /// and nothing changes on a guess.
    fn unprofitable_now(&self) -> Option<bool> {
        let e = &self.config.energy;
        if !e.stop_if_unprofitable {
            return Some(false);
        }
        let mining = self.is_active();
        let coin = if mining {
            self.coin
        } else {
            self.wanted_coin()
        };
        let h = self
            .hashrate(coin.id)
            .or_else(|| self.stats.as_ref().and_then(|s| s.hashrate_60s))
            .filter(|h| *h > 0.0)?;
        let live = mining.then(|| self.power(coin.device)).flatten();
        let w = self.paid_watts(coin, live)?.0;
        let mut params = self.params();
        params.price_per_kwh = Some(self.energy_price()?);
        let fee = self.devfee.status().percent;
        let profit = if coin.id == "XMR" {
            let ph = self
                .market
                .network
                .as_ref()
                .and_then(|n| n.xmr_per_hash())?;
            earnings::daily_profit(h, ph, &params, fee, w)
        } else {
            let ph = self.coin_market(coin.id).map(|m| m.btc_per_hash(coin))?;
            earnings::daily_profit_btc(h, ph, &params, fee, w)
        }?;
        Some(profit < e.min_profit_per_day)
    }

    /// Refresh the inputs of the hold decision: idle time and profitability, debounced
    /// unless `fresh` (a start decides on the current reading).
    pub(super) fn update_holds(&mut self, fresh: bool) {
        if self.config.performance.idle_minutes.is_some() {
            if fresh || self.idle_at.is_none_or(|t| t.elapsed() >= IDLE_POLL) {
                self.idle_at = Some(Instant::now());
                self.idle = (self.idle_source)();
            }
        } else {
            self.idle = None;
        }
        let apps = &self.config.performance.pause_apps;
        if apps.is_empty() {
            self.running_app = None;
        } else if fresh || self.apps_at.is_none_or(|t| t.elapsed() >= IDLE_POLL) {
            self.apps_at = Some(Instant::now());
            self.running_app = (self.apps_source)(apps);
        }
        match self.unprofitable_now() {
            Some(bad) if bad != self.econ_bad => {
                let since = *self.econ_flip.get_or_insert_with(Instant::now);
                // Prices and estimates move: act on a steady change.
                if fresh
                    || !self.config.energy.stop_if_unprofitable
                    || since.elapsed() >= ECON_STEADY
                {
                    self.econ_bad = bad;
                    self.econ_flip = None;
                }
            }
            _ => self.econ_flip = None,
        }
    }

    /// Why mining should wait right now, if anything.
    pub(super) fn hold_reason(&self) -> Option<&'static str> {
        if self.rules_off_until.is_some() {
            return None;
        }
        let in_use = self
            .config
            .performance
            .idle_minutes
            .zip(self.idle)
            .is_some_and(|(m, idle)| idle < u64::from(m) * 60);
        if in_use {
            Some("in_use")
        } else if self.running_app.is_some() {
            Some("app")
        } else if self.econ_bad {
            Some("unprofitable")
        } else {
            None
        }
    }

    /// Put mining on hold when a reason appears, resume it when every reason clears.
    pub(super) fn apply_holds(&mut self) {
        if !self.is_active() && self.held.is_none() {
            return;
        }
        self.update_holds(false);
        match (self.held, self.hold_reason()) {
            (None, Some(r)) if self.state == RunState::Running => {
                self.end_session(r);
                self.state = RunState::Stopped;
                self.held = Some(r);
                let code = match r {
                    "in_use" => "held_in_use",
                    "app" => "held_app",
                    _ => "held_unprofitable",
                };
                let detail = (r == "app").then(|| self.running_app.clone()).flatten();
                self.alert(Level::Info, code, detail);
            }
            (Some(_), Some(r)) => self.held = Some(r),
            (Some(_), None) => {
                self.held = None;
                match self.start(self.started_by_schedule) {
                    Ok(()) => self.alert(Level::Info, "mining_resumed", None),
                    Err(e) => {
                        self.state = RunState::Error;
                        self.error = Some(e.clone());
                        self.alert(Level::Error, "restart_failed", Some(e));
                    }
                }
            }
            _ => {}
        }
    }

    fn apply_schedule(&mut self) {
        if !self.config.schedule.enabled {
            return;
        }
        if self.config.schedule.is_active_now() {
            if self.state == RunState::Stopped
                && self.held.is_none()
                && !self.schedule_suppressed
                && self.sleep.sent.is_none()
                && self.sleep.woke.is_none()
                && self.restart_at.is_none()
                && self.can_start().is_ok()
            {
                if let Err(e) = self.start(true) {
                    self.alert(Level::Error, "schedule_start_failed", Some(e));
                    self.schedule_suppressed = true;
                }
            }
        } else {
            self.schedule_suppressed = false;
            if (self.is_active() || self.held.is_some()) && self.started_by_schedule {
                self.stop("schedule");
            }
        }
    }
}
