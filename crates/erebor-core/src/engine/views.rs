//! Market data and the read-only views the frontends poll (status, stats, logs).

use super::*;

impl Engine {
    /// Network difficulty is global: use the current pool's API, else any pool that has one.
    pub(super) fn market_api_base(&self) -> &'static str {
        pools::find(&self.config.pool.id)
            .filter(|p| p.api == pools::PoolApi::NodejsPool)
            .or_else(|| {
                pools::CATALOG
                    .iter()
                    .find(|p| p.api == pools::PoolApi::NodejsPool)
            })
            .map(|p| p.api_base)
            .unwrap_or("")
    }

    pub(super) fn set_market(
        &mut self,
        network: Result<NetworkStats, String>,
        price: Result<Price, String>,
        coin_markets: Result<(Vec<CoinMarket>, Option<BtcPrice>), String>,
    ) {
        let mut errors = vec![];
        self.market_at = Some(Instant::now());
        match coin_markets {
            Ok((c, b)) => {
                if c.is_empty() {
                    errors.push("coins: no data".into());
                } else {
                    // The age of what is shown, not of the last attempt.
                    self.market.updated = Some(now_unix());
                    self.market.coins = c;
                }
                if b.is_none() {
                    errors.push("btc: no price".into());
                }
                self.market.btc = b.or(self.market.btc.take());
            }
            Err(e) => errors.push(format!("coins: {e}")),
        }
        match network {
            Ok(n) => self.market.network = Some(n),
            Err(e) => errors.push(format!("network: {e}")),
        }
        match price {
            Ok(p) => self.market.price = Some(p),
            Err(e) => errors.push(format!("price: {e}")),
        }
        self.market.error = (!errors.is_empty()).then(|| errors.join("; "));
        self.settle_currency();
    }

    /// Time to fetch market data: every 10 minutes, or a minute after an attempt that
    /// failed (the computer was offline).
    pub(super) fn market_due(&self) -> bool {
        let every = if self.market.error.is_some() { 60 } else { 600 };
        self.market_at
            .is_none_or(|t| t.elapsed() >= Duration::from_secs(every))
    }

    // ---------- views ----------

    pub fn status(&self) -> Status {
        let now = now_unix();
        let totals = self.store.totals(now - 86_400, now + 1).unwrap_or_default();
        let device = if self.is_active() {
            self.coin.device
        } else {
            self.wanted_coin().device
        };
        let power_w = self.power(device);
        let power_source = if power_w.is_some() {
            EnergySource::Measured
        } else {
            EnergySource::Unavailable
        };
        // Clone in its own statement: a guard inside the struct literal would
        // live until the end of it and deadlock with can_start() below.
        let job = self.job.lock().unwrap().clone();
        let mined = self.mined_net();
        let mined_btc = self.mined_btc(&mined);
        Status {
            demo: self.config.demo_mode,
            state: self.state,
            error: self.error.clone(),
            target: self.devfee.active(),
            miner: self.miner.as_ref().map(|m| m.info()),
            stats: self.stats.clone(),
            session_started: self.session.map(|(_, ts, _)| ts),
            session_secs: self
                .session
                .map(|(_, _, i)| i.elapsed().as_secs_f64())
                .unwrap_or(0.0),
            devfee: self.devfee.status(),
            xmrig_donate_percent: self.params().xmrig_donate_percent,
            pool_fee_percent: pools::find(&self.config.pool.id).map(|p| p.fee_percent),
            hardware: self.live.clone(),
            power_source,
            power_w,
            earnings_24h: earnings::summarize(&totals, &self.params()),
            market: self.market.clone(),
            job,
            alerts: self.alerts.iter().cloned().collect(),
            restart_in_secs: self
                .restart_at
                .map(|t| t.saturating_duration_since(Instant::now()).as_secs()),
            start_blocker: self.can_start().err(),
            coin: if self.is_active() {
                self.coin.clone()
            } else {
                self.wanted_coin().clone()
            },
            auto_coin: self.config.coin == AUTO_COIN,
            projection: self.projection(),
            mined,
            mined_btc: mined_btc.map(|m| m.0),
            mined_btc_confirmed: mined_btc.map(|m| m.1),
            advice: self.advice(),
            held: self.held,
            outside: self.outside.clone(),
            slow_percent: self
                .slow
                .as_ref()
                .filter(|_| self.is_active())
                .map(|s| s.percent),
            energy_price: self.energy_price(),
            gpus: self.gpu_rows(),
            blocked: self.blocked_miners(),
            spot_prices: self.spot_prices(),
            spot_error: self
                .config
                .energy
                .dynamic
                .enabled
                .then(|| self.spot_error.clone())
                .flatten(),
            running_app: self.running_app.clone(),
            idle_secs: self.idle,
            hibernate_in_secs: self.hibernate_in_secs(),
            resume_in_secs: self
                .resume_at
                .map(|(t, _)| t.saturating_duration_since(Instant::now()).as_secs()),
            rules_off_secs: self
                .rules_off_until
                .map(|t| t.saturating_duration_since(Instant::now()).as_secs()),
        }
    }

    /// Statistics for the `range_secs` before `to` (default: now), e.g. a calendar month.
    pub fn stats_report(&self, range_secs: i64, to: Option<i64>) -> Result<StatsReport, String> {
        let to = to.unwrap_or_else(|| now_unix() + 1);
        let from = to - range_secs.clamp(60, 366 * 86_400);
        let e = |e: rusqlite::Error| e.to_string();
        let totals = self.store.totals(from, to).map_err(e)?;
        Ok(StatsReport {
            from,
            to,
            hash: self.store.hash_stats(from, to).map_err(e)?,
            earnings: earnings::summarize(&totals, &self.params()),
            series: self.store.series(from, to, (to - from) / 60).map_err(e)?,
            sessions: self.store.sessions(50).map_err(e)?,
        })
    }

    pub fn gpu_names(&self) -> &[String] {
        &self.gpu_names
    }

    pub fn logs(&self) -> Vec<String> {
        self.miner.as_ref().map(|m| m.logs()).unwrap_or_default()
    }

    /// What the miner printed in a session: live for the one under way, else as kept.
    pub fn session_log(&self, id: i64) -> Result<Vec<String>, String> {
        if self.session.as_ref().is_some_and(|s| s.0 == id) {
            return Ok(self.logs());
        }
        self.store.session_log(id).map_err(|e| e.to_string())
    }

    /// Let Erebor set the graphics cards' power limit (`gpu_power`), after the user's
    /// consent in the UI: Linux once for good, Windows now (until a restart). Called
    /// without the engine lock held: it waits for the password window.
    pub fn allow_gpu_power(engine: &Arc<Mutex<Engine>>) -> Result<(), String> {
        let w = lock(engine).config.performance.gpu_power_limit_w;
        if cfg!(windows) {
            crate::gpu_power::set_elevated(w.ok_or("no_power_limit")?)?;
        } else {
            crate::gpu_power::allow("pkexec")?;
        }
        let mut e = lock(engine);
        if e.is_active() && e.coin.device == Device::Gpu && !cfg!(windows) {
            e.apply_driver_limit();
        }
        e.recheck_outside();
        Ok(())
    }

    /// Exclude the miners folder from Windows Defender, after the user's consent in the UI.
    /// Called without the engine lock held: it waits for the UAC prompt.
    pub fn allow_in_defender(engine: &Arc<Mutex<Engine>>) -> Result<(), String> {
        let dir = engine.lock().unwrap().data_dir.join("miners");
        install::allow_in_defender(&dir)?;
        let mut e = engine.lock().unwrap();
        e.config.defender_allowed = true;
        e.save_config()
    }

    /// What the antivirus card needs; `products` is filled by the caller outside the lock
    /// (`install::antivirus_products`).
    pub fn antivirus_info(&self) -> AntivirusInfo {
        AntivirusInfo {
            products: vec![],
            miners_dir: self.data_dir.join("miners").to_string_lossy().into_owned(),
            excluded: self.config.defender_allowed,
        }
    }

    pub fn detect_hardware(&mut self) -> HardwareInfo {
        self.monitor.detect()
    }

    pub fn detect_hardware_with(&mut self, gpus: Vec<crate::hardware::GpuInfo>) -> HardwareInfo {
        self.monitor.detect_with(gpus)
    }

    /// The last 5 minutes of live readings (`LiveSample`), oldest first, and this engine's
    /// clock (ms) to line them up with the viewer's.
    pub fn readings(&self) -> serde_json::Value {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64);
        serde_json::json!({"now": now, "readings": self.readings})
    }

    /// This tick's readings, kept for the charts (the oldest dropped past `READINGS`).
    pub(super) fn keep_reading(&mut self) {
        let device = if self.is_active() {
            self.coin.device
        } else {
            self.wanted_coin().device
        };
        let h = &self.live;
        let gpu_rows = self.gpu_rows();
        let r = LiveSample {
            ts: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_millis() as i64),
            cpu: h.cpu_usage,
            cpu_temp: h.cpu_temp_c,
            cpu_power: h.power_w,
            power: self.power(device).or(h.power_w),
            hash: (self.state == RunState::Running)
                .then(|| self.stats.as_ref().and_then(|s| s.hashrate_10s))
                .flatten(),
            gpus: h
                .gpus
                .iter()
                .enumerate()
                .map(|(i, g)| GpuSample {
                    util: g.util_percent,
                    temp: g.temp_c,
                    power: g.power_w,
                    hash: gpu_rows.get(i).and_then(|r| r.hashrate),
                })
                .collect(),
        };
        if self.readings.len() >= READINGS {
            self.readings.pop_front();
        }
        self.readings.push_back(r);
    }

    pub fn market(&self) -> &Market {
        &self.market
    }

    pub fn cancel_job(&self) {
        self.cancel_job.store(true, Ordering::Relaxed);
    }
}
