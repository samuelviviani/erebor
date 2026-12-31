//! Background jobs that run without holding the engine lock: miner install and update,
//! benchmark, and the engine loops.

use super::*;

/// Miners Erebor installed that aren't the build `install::manifest_for` names:
/// update them in the background (or only announce it, when automatic updates are off).
/// The new build goes to its own folder; a miner at work restarts on it (`use_installed`).
/// Binaries the user picked by hand are never replaced.
pub(super) fn update_miners(engine: &Arc<Mutex<Engine>>) {
    for kind in MinerKind::ALL {
        let pinned = install::manifest_for(kind);
        let dir = {
            let mut e = lock(engine);
            // A job under way may be installing this very build.
            if !outdated(&e, kind) || e.job_running() {
                continue;
            }
            let key = format!("{}-{}", kind.dir_prefix(), pinned.version);
            // One refused here is replaced in any case: it doesn't mine.
            if !e.config.auto_update_miners && !e.start_after_install {
                if e.update_notified.insert(key) {
                    let what = format!("{} {}", kind.label(), pinned.version);
                    e.alert(Level::Info, "miner_update_available", Some(what));
                }
                continue;
            }
            e.data_dir.join("miners")
        };
        let res = install::install_pinned(kind, &dir, &|_, _| {});
        let mut e = lock(engine);
        match res {
            Ok(inst) => {
                let what = format!("{} {}", kind.label(), inst.version);
                match e.use_installed(kind, inst) {
                    Ok(()) => {
                        e.alert(Level::Info, "miner_updated", Some(what));
                        if e.coin.miner == kind && std::mem::take(&mut e.start_after_install) {
                            if let Err(err) = e.start(false) {
                                e.alert(Level::Error, "restart_failed", Some(err));
                            }
                        }
                    }
                    Err(err) => e.alert(Level::Warning, "miner_update_failed", Some(err)),
                }
            }
            Err(err) => {
                // Retried at the next market refresh; said once per version.
                let key = format!("failed-{}-{}", kind.dir_prefix(), pinned.version);
                if e.update_notified.insert(key) {
                    e.alert(Level::Warning, "miner_update_failed", Some(err));
                }
            }
        }
    }
}

/// Installed by Erebor, but not the build to use now.
fn outdated(e: &Engine, kind: MinerKind) -> bool {
    let pinned = install::manifest_for(kind);
    let m = e.config.miner_for(kind);
    m.verified
        && m.path.is_some()
        && m.version.as_deref() != Some(pinned.version.as_str())
        && !e.config.demo_mode
        && pinned.asset_for_platform().is_ok()
}

impl Engine {
    /// A release newer than the one built into Erebor doesn't work here: never again, and the
    /// built-in one is put back and started by `update_miners`. `false`: it wasn't one.
    pub(super) fn refuse_miner(&mut self) -> bool {
        let kind = self.coin.miner;
        let m = self.config.miner_for(kind);
        let Some(version) = m.version.clone().filter(|_| m.verified) else {
            return false;
        };
        if self.config.demo_mode || version == install::embedded(kind).version {
            return false;
        }
        crate::miner_releases::refuse(kind, &version, &self.data_dir.join("miners"));
        self.restart_attempts = 0;
        self.start_after_install = true;
        self.market_at = None; // `update_miners` runs with the next market refresh: now
        true
    }

    /// Mine with a build just installed: from now on, restarting a miner of that kind that
    /// is at work (one that never stops would otherwise never be updated).
    pub(super) fn use_installed(
        &mut self,
        kind: MinerKind,
        inst: install::Installed,
    ) -> Result<(), String> {
        *self.config.miner_for_mut(kind) = crate::config::MinerConfig {
            path: Some(inst.path.to_string_lossy().into_owned()),
            version: Some(inst.version),
            sha256: Some(inst.sha256),
            verified: true,
        };
        let saved = self.save_config();
        if self.state == RunState::Running && self.coin.miner == kind {
            self.restart_miner("miner_updated");
        }
        saved
    }
}

/// Update now every miner that is behind, whatever the automatic setting; also while mining.
pub fn spawn_updates(engine: Arc<Mutex<Engine>>) -> Result<(), String> {
    let kinds: Vec<MinerKind> = {
        let e = lock(&engine);
        MinerKind::ALL
            .into_iter()
            .filter(|&k| outdated(&e, k))
            .collect()
    };
    if kinds.is_empty() {
        return Ok(());
    }
    install_many(engine, kinds)
}

/// Download, verify and install the pinned release of `kind`.
pub fn spawn_install(engine: Arc<Mutex<Engine>>, kind: MinerKind) -> Result<(), String> {
    install_many(engine, vec![kind])
}

/// An antivirus took miners away. With consent, exclude the miners folder from Defender
/// first (UAC, waits without the engine lock); then download the same verified releases
/// again and resume mining. Miners the user picked by hand can't be fetched again: they
/// stay in `blocked` and the card says what to do.
pub fn repair_miners(engine: Arc<Mutex<Engine>>, allow_defender: bool) -> Result<(), String> {
    if allow_defender {
        Engine::allow_in_defender(&engine)?;
    }
    let kinds: Vec<MinerKind> = {
        let mut e = lock(&engine);
        let kinds: Vec<MinerKind> = e
            .blocked_miners()
            .into_iter()
            .filter(|&k| e.config.miner_for(k).verified)
            .collect();
        if kinds.is_empty() {
            return Err("nothing_to_repair".into());
        }
        e.restart_at = None;
        e.error = None;
        e.start_after_install = true;
        kinds
    };
    install_many(engine, kinds)
}

/// One job that installs `kinds` in turn; progress is per miner.
fn install_many(engine: Arc<Mutex<Engine>>, kinds: Vec<MinerKind>) -> Result<(), String> {
    let (job, miners_dir) = {
        let e = lock(&engine);
        if e.job_running() {
            return Err("job_running".into());
        }
        for &kind in &kinds {
            install::manifest_for(kind).asset_for_platform()?;
            // Only the file being run can't be written over: a newer build has its own folder.
            if e.is_active() && e.coin.miner == kind && !outdated(&e, kind) {
                return Err("stop_mining_first".into());
            }
        }
        e.cancel_job.store(false, Ordering::Relaxed);
        (e.job.clone(), e.data_dir.join("miners"))
    };
    let mk = |progress: f64, value: Option<f64>| JobStatus {
        kind: "install",
        progress,
        done: false,
        error: None,
        value,
    };
    set_job(&job, mk(0.0, None));
    std::thread::spawn(move || {
        let mut status = mk(1.0, None);
        status.done = true;
        for kind in kinds {
            let j = job.clone();
            let res = install::install_pinned(kind, &miners_dir, &move |got, total| {
                let p = total.map(|t| got as f64 / t.max(1) as f64).unwrap_or(0.0);
                set_job(&j, mk(p.min(0.99), Some(got as f64)));
            });
            let mut e = lock(&engine);
            match res {
                Ok(inst) => {
                    if let Err(err) = e.use_installed(kind, inst) {
                        status.error = Some(err);
                    }
                    e.alert(Level::Info, "miner_installed", None);
                }
                Err(err) => {
                    // Mining was stopped for this miner: say so, it won't start by itself
                    // (not when the person cancelled the download).
                    if std::mem::take(&mut e.start_after_install) && err != "cancelled" {
                        e.alert(Level::Error, "miner_install_failed", Some(err.clone()));
                    }
                    status.error = Some(err);
                    break;
                }
            }
        }
        let mut e = lock(&engine);
        if status.error.is_none() && std::mem::take(&mut e.start_after_install) {
            if let Err(err) = e.start(false) {
                e.alert(Level::Error, "restart_failed", Some(err));
            }
        }
        set_job(&job, status);
    });
    Ok(())
}

/// Offline benchmark with declared duration (BENCHMARK_SECS) and thread share.
pub fn spawn_benchmark(engine: Arc<Mutex<Engine>>) -> Result<(), String> {
    let (job, cancel, binary, threads, version) = {
        let e = lock(&engine);
        if e.job_running() {
            return Err("job_running".into());
        }
        if e.is_active() {
            return Err("stop_mining_first".into());
        }
        if e.config.demo_mode {
            return Err("not_in_demo".into());
        }
        let path = e.config.miner.path.clone().ok_or("miner_not_configured")?;
        let binary = xmrig::validate_binary_path(&path, "xmrig")?;
        e.cancel_job.store(false, Ordering::Relaxed);
        (
            e.job.clone(),
            e.cancel_job.clone(),
            binary,
            e.config.performance.limits().0,
            e.config.miner.version.clone(),
        )
    };
    let mk = |progress: f64, value: Option<f64>| JobStatus {
        kind: "benchmark",
        progress,
        done: false,
        error: None,
        value,
    };
    set_job(&job, mk(0.0, None));
    std::thread::spawn(move || {
        let j = job.clone();
        let res = xmrig::run_benchmark(
            &binary,
            threads,
            Duration::from_secs(BENCHMARK_SECS),
            &cancel,
            &move |p, h| set_job(&j, mk(p.min(0.99), h)),
        );
        let mut status = mk(1.0, None);
        status.done = true;
        match res {
            Ok(h) => {
                status.value = Some(h);
                let mut e = lock(&engine);
                // What the processor drew over the test's last minute, where it says so.
                let drawn: Vec<f64> = e
                    .readings
                    .iter()
                    .rev()
                    // A whole computer's figure comes once a minute: only the last is the test's.
                    .take(if e.live.power_whole { 1 } else { 30 })
                    .filter_map(|r| r.cpu_power)
                    .collect();
                if !drawn.is_empty() {
                    let w = drawn.iter().sum::<f64>() / drawn.len() as f64;
                    e.watts.entry(xmr().id.into()).or_insert(w);
                    e.save_hashrates();
                }
                e.config.benchmark = Some(crate::config::BenchmarkResult {
                    hashrate: h,
                    threads_percent: threads,
                    duration_secs: BENCHMARK_SECS as u32,
                    at: now_unix(),
                    miner_version: version,
                });
                let _ = e.save_config();
            }
            Err(err) => status.error = Some(err),
        }
        set_job(&job, status);
    });
    Ok(())
}

/// Background loops: engine tick every TICK, market data when due, balances, tariffs,
/// anonymous usage counts.
pub fn spawn_loops(engine: Arc<Mutex<Engine>>) {
    usage::spawn(engine.clone());
    let miners_dir = lock(&engine).data_dir.join("miners");
    crate::miner_releases::load(&miners_dir);
    let looked = Mutex::new(None::<Instant>);
    let e2 = engine.clone();
    every(TICK, "tick", move || lock(&e2).tick());
    // Fetched outside the engine lock: a slow server never stalls the UI.
    let e3 = engine.clone();
    every(Duration::from_secs(15), "prices", move || {
        let zone = lock(&e3).spot_due();
        if let Some(z) = zone {
            let r = energy::fetch_spot_prices(&z);
            lock(&e3).set_spot(r);
        }
    });
    let e4 = engine.clone();
    every(Duration::from_secs(10), "payouts", move || {
        let (due, worker) = {
            let e = lock(&e4);
            (e.payouts_due(), e.worker())
        };
        for r in due {
            let res = crate::payouts::fetch(&r, &worker);
            lock(&e4).set_payout(r, res);
        }
        let measure = lock(&e4).measure_due();
        if let Some((r, coin)) = measure {
            let res = crate::payouts::fetch_measured(coin, &r.address, &worker);
            lock(&e4).set_measured(&r.key, res);
        }
        lock(&e4).check_payouts();
    });
    every(Duration::from_secs(5), "market", move || {
        let (base, demo) = {
            let e = lock(&engine);
            if !e.market_due() {
                return;
            }
            (e.market_api_base(), e.config.demo_mode)
        };
        if demo {
            // Demo mode: fixed, clearly simulated market values; no network calls.
            lock(&engine).set_market(
                Ok(NetworkStats {
                    difficulty: 300e9,
                    block_reward: 0.6,
                    height: None,
                }),
                Ok(Price {
                    eur: 150.0,
                    usd: 160.0,
                    source: "demo",
                }),
                Ok((
                    vec![CoinMarket {
                        id: "XMR".into(),
                        coin_per_hash: 0.6 / 300e9,
                        price_btc: 0.0026,
                        pool_fee_percent: 1.0,
                    }],
                    BtcPrice::demo(),
                )),
            );
        } else {
            let n = pools::fetch_network_stats(base);
            let p = pools::fetch_price();
            let c = coins::fetch_markets();
            let t = coins::fetch_gpu_table();
            {
                let mut e = lock(&engine);
                if e.config.demo_mode {
                    return; // turned on meanwhile: real prices stay out of it
                }
                e.set_market(n, p, c);
                if let Some(t) = t {
                    e.set_gpu_table(&t);
                }
            }
            let mut at = crate::lock(&looked);
            if at.is_none_or(|t| t.elapsed() >= MINER_RELEASES_EVERY) {
                *at = Some(Instant::now());
                crate::miner_releases::look(&miners_dir);
            }
            update_miners(&engine);
        }
    });
}

/// Run `f` now and then every `period`, for good: a round that panics is logged and the
/// next one runs anyway (the tick is what stops an overheating or crashed miner).
pub(super) fn every(period: Duration, name: &'static str, f: impl Fn() + Send + 'static) {
    std::thread::spawn(move || loop {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(&f)).is_err() {
            eprintln!("engine {name} loop: a round panicked; carrying on");
        }
        std::thread::sleep(period);
    });
}
