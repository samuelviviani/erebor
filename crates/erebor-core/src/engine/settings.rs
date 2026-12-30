//! Settings changes from the frontends, miner selection, CSV export and data deletion.

use super::*;

impl Engine {
    /// Apply settings from the GUI. Protected fields (miner binary, benchmark) can only
    /// change through their dedicated commands.
    pub fn update_config(&mut self, mut new: AppConfig) -> Result<(), String> {
        new.miner = self.config.miner.clone();
        new.srbminer = self.config.srbminer.clone();
        new.lolminer = self.config.lolminer.clone();
        new.defender_allowed = self.config.defender_allowed;
        new.benchmark = self.config.benchmark.clone();
        new.version = crate::config::CONFIG_VERSION;
        new.language = crate::config::LANGUAGE.into();
        new.wallet = new.wallet.trim().to_string();
        new.performance.settle(&self.config.performance);
        // A new payout identifier brings its pool along: Kryptex IDs only work on
        // Kryptex. A coin picked by hand that the new payout can't mine falls back to the
        // automatic choice instead of blocking the save.
        if wallet::is_kryptex_id(&new.wallet) && !pools::is_kryptex_host(&new.pool.host) {
            new.pool = crate::config::PoolConfig {
                worker: new.pool.worker.clone(),
                ..Default::default()
            };
        }
        if new.coin != AUTO_COIN
            && new
                .validate()
                .is_err_and(|e| super::PAYOUT_BLOCKERS.contains(&e.as_str()))
        {
            new.coin = AUTO_COIN.into();
        }
        new.validate()?;
        // Past costs follow the bill's currency: without a rate they would be wrong for good.
        let (old, cur) = (&self.config.energy.currency, &new.energy.currency);
        if old != cur
            && self.store.has_prices().unwrap_or(false)
            && !self
                .market
                .btc
                .as_ref()
                .is_some_and(|b| b.exchange(old, cur).is_some())
        {
            return Err("rates_unavailable".into());
        }
        let renamed = !new.pool.worker.is_empty();
        if renamed {
            crate::fleet::set_name(&self.data_dir, &new.pool.worker)?;
            new.pool.worker.clear();
        }
        if !new.mines_here() && (self.is_active() || self.held.is_some()) {
            self.stop("mining_off_here");
        }
        let relaunch = self.is_active()
            && new.demo_mode == self.config.demo_mode
            && (renamed
                || new.wallet != self.config.wallet
                || new.coin != self.config.coin
                || new.pool != self.config.pool
                || new.performance.launch() != self.config.performance.launch());
        if new.demo_mode != self.config.demo_mode {
            self.stop("mode_changed");
            self.persist_ledger();
            self.store = open_store(&self.data_dir, new.demo_mode)?;
            self.mined_loaded = false;
            // Simulated prices never value real mining, nor the reverse.
            self.market = Market::default();
            self.market_at = None;
            self.devfee = DevFeeManager::new(fee_percent(&new), false, load_ledger(&self.store));
        }
        // Hours just set: they count for what is already mining too.
        if new.schedule.enabled && new.schedule != self.config.schedule {
            self.started_by_schedule = true;
        }
        self.config = new;
        self.devfee.set_enabled(fee_enabled(&self.config));
        self.devfee.set_percent(fee_percent(&self.config));
        self.save_config()?;
        self.settle_currency();
        if relaunch {
            self.stop("config_changed");
            // The new coin's miner isn't installed yet: not an error. The caller installs
            // the verified build and mining starts again when it is in place.
            let missing = crate::coins::find(&self.config.coin).is_some_and(|c| {
                !self.config.demo_mode && self.config.miner_for(c.miner).path.is_none()
            });
            if missing {
                self.start_after_install = true;
            } else {
                self.start(false)?;
            }
        }
        Ok(())
    }

    /// Bring the prices stored with past samples to the bill's currency. Also after a mode
    /// change: demo and real data are separate, the settings are one.
    pub(super) fn settle_currency(&mut self) {
        let now = &self.config.energy.currency;
        let was = match self.store.kv_get("price_currency") {
            Ok(Some(c)) if c != *now => c,
            Ok(None) => {
                let _ = self.store.kv_set("price_currency", now);
                return;
            }
            _ => return,
        };
        let rate = match self.store.has_prices() {
            Ok(false) => Some(1.0),
            Ok(true) => self.market.btc.as_ref().and_then(|b| b.exchange(&was, now)),
            Err(_) => None,
        };
        if let Some(r) = rate {
            let _ = self.store.exchange_prices(r, now);
        }
    }

    pub fn select_miner(&mut self, path: &str) -> Result<(), String> {
        self.select_miner_kind(MinerKind::Xmrig, path)
    }

    pub fn select_miner_kind(&mut self, kind: MinerKind, path: &str) -> Result<(), String> {
        if self.is_active() {
            return Err("stop_mining_first".into());
        }
        let p = xmrig::validate_binary_path(path, kind.dir_prefix())?;
        let version = match kind {
            MinerKind::Xmrig => Some(xmrig::detect_version(&p)?),
            _ => None,
        };
        let sha = xmrig::sha256_file(&p)?;
        let current = self.config.miner_for(kind);
        // Re-selecting the binary Erebor installed keeps it verified.
        let verified = current.sha256.as_deref() == Some(sha.as_str()) && current.verified;
        *self.config.miner_for_mut(kind) = crate::config::MinerConfig {
            path: Some(p.to_string_lossy().into_owned()),
            version: version.or_else(|| verified.then(|| current.version.clone()).flatten()),
            sha256: Some(sha),
            verified,
        };
        self.save_config()
    }

    /// Samples of the last `range_secs` as CSV.
    pub fn export_csv(&self, range_secs: i64) -> Result<String, String> {
        let to = now_unix() + 1;
        let from = to - range_secs.clamp(60, 366 * 86_400);
        self.store.export_csv(from, to).map_err(|e| e.to_string())
    }

    /// Same CSV written to the user's Downloads folder (data folder as fallback).
    pub fn save_csv(&self, range_secs: i64) -> Result<String, String> {
        let csv = self.export_csv(range_secs)?;
        let home =
            std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
        let dir = home
            .map(|h| h.join("Downloads"))
            .filter(|d| d.is_dir())
            .unwrap_or_else(|| self.data_dir.clone());
        let name = format!(
            "erebor-{}.csv",
            chrono::Local::now().format("%Y-%m-%d-%H%M")
        );
        let path = dir.join(name);
        std::fs::write(&path, csv).map_err(|e| e.to_string())?;
        Ok(path.to_string_lossy().into_owned())
    }

    /// Stops mining and removes statistics, configuration and installed miners.
    pub fn delete_all_data(&mut self) -> Result<(), String> {
        self.stop("data_deleted");
        // Re-opening the production store closes the demo database if it was open.
        self.store = open_store(&self.data_dir, false)?;
        self.store.clear().map_err(|e| e.to_string())?;
        self.mined_loaded = false;
        for f in [
            "erebor-demo.db",
            "erebor-demo.db-wal",
            "erebor-demo.db-shm",
            "config.json",
        ] {
            let _ = std::fs::remove_file(self.data_dir.join(f));
        }
        let _ = std::fs::remove_dir_all(self.data_dir.join("miners"));
        self.config = AppConfig::default();
        self.devfee = DevFeeManager::new(devfee::DEFAULT_FEE_PERCENT, false, Ledger::default());
        self.alerts.clear();
        Ok(())
    }
}
