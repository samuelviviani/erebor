use super::*;
use super::{jobs::every, jobs::update_miners, lifecycle::login};
use std::sync::atomic::AtomicU32;

#[derive(Default)]
struct Shared {
    starts: AtomicU32,
    stops: AtomicU32,
    switches: Mutex<Vec<String>>,
    coins: Mutex<Vec<String>>,
    crash: AtomicBool,
    fail_switch: AtomicBool,
    /// Like SRBMiner and lolMiner: no live pool switch at all.
    no_hot_switch: AtomicBool,
}

struct MockMiner {
    s: Arc<Shared>,
    running: bool,
}

impl MinerAdapter for MockMiner {
    fn info(&self) -> MinerInfo {
        MinerInfo {
            id: "mock",
            name: "Mock",
            version: Some("1".into()),
            algorithms: vec!["rx/0"],
            supports_pause: true,
            supports_hot_switch: true,
            supports_benchmark: false,
            builtin_donation_percent: 1.0,
        }
    }
    fn start(&mut self, _: &LaunchSpec) -> Result<(), String> {
        self.s.starts.fetch_add(1, Ordering::SeqCst);
        self.running = true;
        Ok(())
    }
    fn stop(&mut self) {
        if self.running {
            self.s.stops.fetch_add(1, Ordering::SeqCst);
        }
        self.running = false;
    }
    fn set_paused(&mut self, _: bool) -> Result<(), String> {
        Ok(())
    }
    fn switch_pool(&mut self, p: &PoolTarget) -> Result<(), String> {
        self.s.switches.lock().unwrap().push(p.user.clone());
        if self.s.no_hot_switch.load(Ordering::SeqCst) {
            return Err("hot_switch_unsupported".into());
        }
        if self.s.fail_switch.load(Ordering::SeqCst) {
            return Err("api down".into());
        }
        Ok(())
    }
    fn stats(&mut self) -> Result<MinerStats, String> {
        Ok(MinerStats {
            hashrate_10s: Some(1000.0),
            hashrate_60s: Some(1000.0),
            accepted: 3,
            connected: true,
            ..Default::default()
        })
    }
    fn take_exit(&mut self) -> Option<String> {
        (self.running && self.s.crash.swap(false, Ordering::SeqCst)).then(|| {
            self.running = false;
            "boom".to_string()
        })
    }
    fn logs(&self) -> Vec<String> {
        vec![]
    }
    fn pid(&self) -> Option<u32> {
        None
    }
}

const KRX: &str = "krxABC123";
const WALLET: &str = "48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD";

fn engine(dir: &Path, demo: bool) -> (Engine, Arc<Shared>) {
    let s = Arc::new(Shared::default());
    let s2 = s.clone();
    let factory: Factory = Box::new(
        move |_: &AppConfig,
              coin: &Coin,
              _: &Path,
              _: usize|
              -> Result<Box<dyn MinerAdapter>, String> {
            s2.coins.lock().unwrap().push(coin.id.to_string());
            Ok(Box::new(MockMiner {
                s: s2.clone(),
                running: false,
            }))
        },
    );
    let mut e = Engine::new(dir.to_path_buf(), factory).unwrap();
    let mut c = e.config().clone();
    c.demo_mode = demo;
    c.onboarding_completed = true;
    c.wallet = KRX.into();
    e.update_config(c).unwrap();
    // A real file: a configured miner that is missing reads as quarantined.
    let bin = dir.join("xmrig");
    std::fs::write(&bin, b"mock").unwrap();
    e.config.miner.path = Some(bin.to_string_lossy().into_owned());
    (e, s)
}

#[test]
fn a_quarantined_miner_is_reported_once_and_offered_for_repair() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.config.miner.verified = true;
    e.tick();
    assert!(e.status().blocked.is_empty());
    // The antivirus removes the file.
    std::fs::remove_file(d.path().join("xmrig")).unwrap();
    e.tick();
    e.tick();
    assert_eq!(e.status().blocked, vec![MinerKind::Xmrig]);
    let n = |e: &Engine| {
        e.alerts
            .iter()
            .filter(|a| a.code == "blocked_by_antivirus")
            .count()
    };
    assert_eq!(n(&e), 1);
    // Back in place (repaired): a new removal is a new alert.
    std::fs::write(d.path().join("xmrig"), b"mock").unwrap();
    e.tick();
    assert!(e.status().blocked.is_empty());
    std::fs::remove_file(d.path().join("xmrig")).unwrap();
    e.tick();
    assert_eq!(n(&e), 2);
    // Demo mode never reports it.
    e.config.demo_mode = true;
    assert!(e.status().blocked.is_empty());
}

#[test]
fn a_computer_set_to_manage_only_never_mines() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.start(false).unwrap();
    // Turned off while mining: it stops, and nothing starts it again.
    let mut c = e.config().clone();
    c.mine_here = Some(false);
    e.update_config(c).unwrap();
    assert_eq!(e.status().state, RunState::Stopped);
    assert_eq!(e.start(false), Err("mining_off_here".into()));
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
    // Older configs: set up only to manage devices means off, until mining is set up.
    let mut c = e.config().clone();
    c.mine_here = None;
    c.default_view = "devices".into();
    c.onboarding_completed = false;
    assert!(!c.mines_here());
    c.onboarding_completed = true;
    assert!(c.mines_here());
}

#[test]
fn starts_without_fee_prompt_but_needs_a_wallet() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet.clear();
    e.update_config(c).unwrap();
    assert_eq!(e.start(false), Err("wallet_missing".into()));
    assert_eq!(s.starts.load(Ordering::SeqCst), 0);
    let mut c = e.config().clone();
    c.wallet = KRX.into();
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    assert_eq!(e.status().state, RunState::Running);
}

#[test]
fn kryptex_login_and_pool_rules() {
    assert_eq!(
        login("krxABC123", "my-rig_1"),
        ("krxABC123/myrig1".into(), "x".into())
    );
    assert_eq!(login("krxABC123", ""), ("krxABC123".into(), "x".into()));
    assert_eq!(login(WALLET, "rig"), (WALLET.into(), "rig".into()));
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet = "krxABC123".into();
    c.pool.host = "pool.supportxmr.com".into();
    c.pool.id = "supportxmr".into();
    // Saving a Kryptex ID moves the pool to Kryptex instead of failing.
    e.update_config(c).unwrap();
    assert_eq!(e.config().pool.id, "kryptex");
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "xmr.kryptex.network:7029");
    // This computer's own name. The project's time has its own worker.
    let pc = crate::fleet::pool_name(d.path());
    assert_eq!(t.user, format!("krxABC123/{pc}"));
    // The project's time never goes to the user's wallet (none at all in a build without
    // project destinations; the demo test covers its worker).
    assert_no_user_fee(&e, "krxABC123");
    let mut c = e.config().clone();
    c.pool.worker = "Ufficio".into();
    e.update_config(c).unwrap();
    assert_eq!(e.pool_target(Target::User).user, "krxABC123/Ufficio");
    // The same name everywhere: a pool name set the old way renames the computer.
    assert_eq!(crate::fleet::device(d.path()).unwrap().name, "Ufficio");
    assert_eq!(e.config().pool.worker, "");
    crate::fleet::set_name(d.path(), "PC di Sam").unwrap();
    assert_eq!(e.pool_target(Target::User).user, "krxABC123/PCdiSam");
    let mut c = e.config().clone();
    c.pool.worker = "erebor".into();
    assert_eq!(e.update_config(c), Err("worker_reserved".into()));
}

#[test]
fn start_stop_and_session_history() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.start(false).unwrap();
    e.start(false).unwrap(); // idempotent: no second process
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
    e.pause().unwrap();
    assert_eq!(e.status().state, RunState::Paused);
    e.resume().unwrap();
    e.stop("user");
    assert_eq!(e.status().state, RunState::Stopped);
    let sessions = e.store.sessions(10).unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].end_reason.as_deref(), Some("user"));
}

#[test]
fn crash_is_detected_and_restarted_when_enabled() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.safety.auto_restart = true;
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    s.crash.store(true, Ordering::SeqCst);
    e.tick();
    assert_eq!(e.status().state, RunState::Error);
    assert!(e.restart_at.is_some());
    e.restart_at = Some(Instant::now()); // fast-forward
    e.tick();
    assert_eq!(e.status().state, RunState::Running);
    assert_eq!(s.starts.load(Ordering::SeqCst), 2);
}

#[test]
fn crash_without_auto_restart_stays_stopped() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.start(false).unwrap();
    s.crash.store(true, Ordering::SeqCst);
    e.tick();
    assert_eq!(e.status().state, RunState::Error);
    assert!(e.restart_at.is_none());
    e.stop("user");
    assert_eq!(e.status().state, RunState::Stopped);
}

#[test]
fn effective_time_is_sampled_and_ledger_persisted() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true); // demo: dev fee simulated
    e.start(false).unwrap();
    // Simulate 2s ticks by moving last_tick back.
    for _ in 0..20 {
        e.last_tick = Some(Instant::now() - Duration::from_secs(2));
        e.tick();
    }
    e.stop("user");
    let t = e.store.totals(0, now_unix() + 10).unwrap();
    assert!((t.user_secs - 40.0).abs() < 1.0, "{}", t.user_secs);
    let ledger = load_ledger(&e.store);
    assert!((ledger.user_secs - 40.0).abs() < 1.0);
}

#[test]
fn devfee_switches_and_falls_back_to_restart() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), true);
    // Pretend ~25 hours were already mined: the next tick owes a project block.
    e.devfee = DevFeeManager::new(
        devfee::DEFAULT_FEE_PERCENT,
        true,
        Ledger {
            user_secs: 89_095.0,
            ..Ledger::default()
        },
    );
    // Past this launch's grace period, one tick short of the 15-minute block.
    for _ in 0..900 {
        e.devfee.tick(1.0);
    }
    e.start(false).unwrap();
    e.last_tick = Some(Instant::now() - Duration::from_secs(9));
    e.tick();
    assert_eq!(e.status().target, Target::Project);
    // Project time goes to the project's BTC address on unMineable, as this install's
    // random worker ("erebor" + 6 hex digits, the same after a restart).
    let w = e.project_worker.clone();
    assert!(w.len() == 12 && w.starts_with("erebor"), "{w}");
    assert_eq!(w, super::install_worker(&e.data_dir));
    assert_eq!(
        s.switches.lock().unwrap().as_slice(),
        [format!(
            "BTC:{}.{w}",
            devfee::build_btc_wallet().unwrap_or("DEMO-PROJECT-BTC")
        )]
    );
    // Hot switch failure → miner restarted on the user target.
    s.fail_switch.store(true, Ordering::SeqCst);
    // The 15-minute block runs out (130 ticks of 8 s).
    for _ in 0..130 {
        e.last_tick = Some(Instant::now() - Duration::from_secs(8));
        e.tick();
    }
    assert_eq!(e.status().target, Target::User);
    assert!(s.starts.load(Ordering::SeqCst) >= 2);
    assert_eq!(e.status().state, RunState::Running);
    assert!(e
        .status()
        .alerts
        .iter()
        .any(|a| a.code == "switch_failed_restarting"));
}

#[test]
fn miners_without_a_live_switch_restart_quietly_for_the_fee() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), true);
    s.no_hot_switch.store(true, Ordering::SeqCst);
    e.devfee = DevFeeManager::new(
        devfee::DEFAULT_FEE_PERCENT,
        true,
        Ledger {
            user_secs: 89_095.0,
            ..Ledger::default()
        },
    );
    // Past this launch's grace period, one tick short of the 15-minute block.
    for _ in 0..900 {
        e.devfee.tick(1.0);
    }
    e.start(false).unwrap();
    e.last_tick = Some(Instant::now() - Duration::from_secs(9));
    e.tick();
    assert_eq!(e.status().target, Target::Project);
    // Restarted on the project's target: the normal way for this miner, not a warning.
    assert_eq!(s.starts.load(Ordering::SeqCst), 2);
    assert_eq!(e.status().state, RunState::Running);
    assert!(
        e.status().alerts.iter().all(|a| a.level == Level::Info),
        "{:?}",
        e.status().alerts
    );
}

#[test]
fn a_coin_whose_miner_is_missing_installs_it_instead_of_failing() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.start(false).unwrap();
    let gpu = crate::coins::COINS
        .iter()
        .find(|c| c.miner != MinerKind::Xmrig)
        .unwrap();
    let mut c = e.config().clone();
    c.coin = gpu.id.into();
    // Saved without an error: mining waits for the install (rpc::call starts it).
    e.update_config(c).unwrap();
    assert_eq!(e.config().coin, gpu.id);
    assert_eq!(e.status().state, RunState::Stopped);
    assert!(e.start_after_install);
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
    // Stopping by hand meanwhile cancels the start that would follow.
    e.stop("user");
    assert!(!e.start_after_install);
}

#[test]
fn sleep_gaps_are_not_counted() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    e.start(false).unwrap();
    e.last_tick = Some(Instant::now() - Duration::from_secs(3600));
    e.tick();
    e.stop("user");
    assert_eq!(e.devfee.ledger().user_secs, 0.0);
}

#[test]
fn demo_and_production_data_are_separate() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    e.start(false).unwrap();
    for _ in 0..10 {
        e.last_tick = Some(Instant::now() - Duration::from_secs(2));
        e.tick();
    }
    let mut c = e.config().clone();
    c.demo_mode = false;
    e.update_config(c).unwrap();
    assert_eq!(e.status().state, RunState::Stopped);
    let t = e.store.totals(0, now_unix() + 10).unwrap();
    assert_eq!(t.user_secs, 0.0);
    assert!(d.path().join("erebor-demo.db").exists());
}

#[test]
fn config_is_restored_after_restart() {
    let d = tempfile::tempdir().unwrap();
    {
        let _ = engine(d.path(), false);
    }
    let e = Engine::new(d.path().to_path_buf(), default_factory()).unwrap();
    assert_eq!(e.config().wallet, KRX);
}

#[test]
fn protected_fields_cannot_be_set_via_update() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let before = e.config().miner.path.clone();
    let mut c = e.config().clone();
    c.miner.path = Some("/tmp/evil".into());
    e.update_config(c).unwrap();
    assert_eq!(e.config().miner.path, before);
}

#[test]
fn delete_all_data_resets() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.start(false).unwrap();
    e.delete_all_data().unwrap();
    assert_eq!(e.status().state, RunState::Stopped);
    assert_eq!(e.config(), &AppConfig::default());
    assert!(!d.path().join("config.json").exists());
}

fn market(id: &str, coin_per_hash: f64) -> CoinMarket {
    CoinMarket {
        id: id.into(),
        coin_per_hash,
        price_btc: 1e-5,
        pool_fee_percent: 1.0,
    }
}

#[test]
fn idle_only_mining_waits_while_the_pc_is_in_use() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.config.performance.idle_minutes = Some(5);
    e.idle_source = || Some(10); // someone is typing
    e.start(false).unwrap();
    assert_eq!(e.status().held, Some("in_use"));
    assert_eq!(s.starts.load(Ordering::SeqCst), 0);
    e.idle_source = || Some(600); // away for 10 minutes
    e.idle_at = None; // skip the 5 s polling interval
    e.apply_holds();
    assert_eq!(e.held, None);
    assert_eq!(e.state, RunState::Running);
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
    e.idle_source = || Some(0); // back at the keyboard: waits at once
    e.idle_at = None;
    e.apply_holds();
    assert_eq!((e.state, e.held), (RunState::Stopped, Some("in_use")));
    assert_eq!(s.stops.load(Ordering::SeqCst), 1);
    e.stop("user"); // stopping by hand forgets the wait
    assert_eq!(e.held, None);
    e.idle_source = || Some(600);
    e.idle_at = None;
    e.apply_holds();
    assert_eq!(e.state, RunState::Stopped);
}

#[test]
fn unprofitable_mining_waits_and_resumes() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.config.energy.stop_if_unprofitable = true; // no market data: never flips on its own
    e.econ_bad = true;
    e.start(false).unwrap();
    assert_eq!(e.held, Some("unprofitable"));
    assert_eq!(s.starts.load(Ordering::SeqCst), 0);
    e.econ_bad = false;
    e.apply_holds();
    assert_eq!((e.state, e.held), (RunState::Running, None));
    e.econ_bad = true;
    e.apply_holds();
    assert_eq!((e.state, e.held), (RunState::Stopped, Some("unprofitable")));
}

#[test]
fn mine_now_ignores_the_rules_for_a_while() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.config.performance.idle_minutes = Some(5);
    e.idle_source = || Some(0); // someone is typing
    e.start(false).unwrap();
    assert_eq!(e.held, Some("in_use"));
    e.mine_now(3600).unwrap();
    assert_eq!((e.state, e.held), (RunState::Running, None));
    assert!(e.status().rules_off_secs.is_some_and(|s| s > 3500));
    e.idle_at = None;
    e.tick();
    assert_eq!(e.state, RunState::Running);
    // Over: the rule counts again by itself.
    e.rules_off_until = Some(Instant::now());
    e.idle_at = None;
    e.tick();
    assert_eq!((e.state, e.held), (RunState::Stopped, Some("in_use")));
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
    e.mine_now(3600).unwrap();
    e.stop("user"); // a real stop ends it
    assert_eq!(e.status().rules_off_secs, None);
    e.start(false).unwrap();
    assert_eq!(e.held, Some("in_use"));
}

#[test]
fn after_mine_now_the_schedule_counts_again() {
    use chrono::{Local, Timelike};
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    // A window that is two hours away, whatever the time is.
    let start = ((Local::now().hour() + 2) % 24 * 60) as u16;
    e.config.schedule.enabled = true;
    e.config.schedule.start_minute = start;
    e.config.schedule.end_minute = (start + 60) % 1440;
    e.mine_now(3600).unwrap();
    e.tick();
    assert_eq!(e.state, RunState::Running);
    e.rules_off_until = Some(Instant::now());
    e.tick();
    assert_eq!(e.state, RunState::Stopped);
}

/// `engine`, with a graphics card mining Pearl.
fn gpu_engine(dir: &Path) -> (Engine, Arc<Shared>) {
    let (mut e, s) = engine(dir, false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/srbminer".into());
    e.hashrates.clear();
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    assert_eq!((e.state, e.coin.id), (RunState::Running, "PRL"));
    (e, s)
}

/// One reading at `h`, with the coin mined for `mined`.
fn read_speed(e: &mut Engine, h: f64, mined: Duration) {
    e.coin_since = Instant::now().checked_sub(mined);
    e.stats = Some(MinerStats {
        hashrate_60s: Some(h),
        ..Default::default()
    });
    e.learn_hashrate();
}

fn said(e: &Engine, code: &str) -> usize {
    e.alerts.iter().filter(|a| a.code == code).count()
}

/// A crash Erebor recovers from is not told; giving up is.
#[test]
fn a_miner_that_keeps_crashing_is_said_once_it_is_given_up() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    e.config.safety.auto_restart = true;
    for _ in 0..MAX_AUTO_RESTARTS {
        e.on_crash("exit code 1".into());
        assert_eq!(said(&e, "restart_failed"), 0);
    }
    e.on_crash("exit code 1".into());
    assert_eq!(said(&e, "restart_failed"), 1);
}

const LONG: Duration = Duration::from_secs(3600);

#[test]
fn hours_of_slow_mining_never_become_the_normal_speed() {
    for (share, restarts) in [(0.69, 1), (0.75, 0)] {
        let d = tempfile::tempdir().unwrap();
        let (mut e, s) = gpu_engine(d.path());
        read_speed(&mut e, 1000.0, LONG);
        // Three hours, a reading every two seconds: the clocks are moved back instead.
        for _ in 0..5400 {
            if let Some(slow) = &mut e.slow {
                slow.since -= TICK;
                slow.stuck = slow.stuck.map(|t| t - TICK);
            }
            e.drop_restart_at = e.drop_restart_at.and_then(|t| t.checked_sub(TICK));
            read_speed(&mut e, 1000.0 * share, LONG);
        }
        assert_eq!(e.hashrates["PRL"], 1000.0, "{share}");
        assert_eq!(e.hashrate("PRL"), Some(1000.0));
        // A stuck card is restarted once, not every half hour; the slowdown is said once.
        assert_eq!(s.starts.load(Ordering::SeqCst), 1 + restarts, "{share}");
        assert_eq!(said(&e, "hashrate_dropped"), restarts as usize);
        assert_eq!(said(&e, "hashrate_low"), 1);
        // Back to normal: over, and small changes are learned again.
        read_speed(&mut e, 950.0, LONG);
        assert!(e.slow.is_none());
        assert!((e.hashrates["PRL"] - 999.0).abs() < 1e-6);
    }
}

#[test]
fn a_new_power_limit_or_a_remeasure_starts_the_normal_speed_over() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = gpu_engine(d.path());
    // Learned by an older Erebor, which didn't note the conditions: kept.
    e.hashrates.insert("PRL".into(), 1000.0);
    read_speed(&mut e, 700.0, LONG);
    assert_eq!(e.hashrates["PRL"], 1000.0);
    // Slower because of a lower limit: that is the normal speed at that limit.
    e.config.performance.gpu_power_limit_w = Some(120);
    read_speed(&mut e, 700.0, LONG);
    assert_eq!(e.hashrates["PRL"], 700.0);
    assert!(e.slow.is_none());
    // Something outside Erebor changed for good: the user starts it over.
    read_speed(&mut e, 500.0, LONG);
    assert!(e.slow.is_some());
    e.remeasure("PRL").unwrap();
    read_speed(&mut e, 500.0, LONG);
    assert_eq!(e.hashrates["PRL"], 500.0);
    assert_eq!(e.remeasure("NOPE"), Err("unknown_coin".into()));
    // Kept across restarts of Erebor.
    e.save_hashrates();
    let m: HashMap<String, Measure> = load_kv(&e.store, "measures");
    assert_eq!(m["PRL"].setup, "1 100% 120W");
}

/// Two coins on the same card: Quantus brings in more, Pearl draws much less.
fn two_coins(e: &mut Engine) {
    e.estimates.clear();
    e.estimated_watts.clear();
    e.hashrates = HashMap::from([("QUANTUS".into(), 1000.0), ("PRL".into(), 1000.0)]);
    e.watts = HashMap::from([("QUANTUS".into(), 250.0), ("PRL".into(), 100.0)]);
    e.market.coins = vec![market("QUANTUS", 1.2e-6), market("PRL", 1e-6)];
    e.market.btc = Some(BtcPrice::new(1000.0, 1000.0));
    e.config.coin = AUTO_COIN.into();
}

#[test]
fn the_automatic_choice_counts_the_electricity() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = gpu_engine(d.path());
    e.stop("user");
    two_coins(&mut e);
    // No price per kWh: the coin that brings in more, as before.
    assert_eq!(e.wanted_coin().id, "QUANTUS");
    let opt = |e: &Engine, id: &str| {
        let o = e.coin_options();
        o.into_iter().find(|o| o.coin.id == id).unwrap()
    };
    assert_eq!(opt(&e, "QUANTUS").net_per_day, None);
    // 0.20 a kWh: 0.72 a day against 0.48 outweigh what Quantus adds.
    e.config.energy.price_per_kwh = Some(0.2);
    assert_eq!(e.wanted_coin().id, "PRL");
    assert_eq!(e.advice().coin.unwrap().id, "PRL");
    let (qtc, prl) = (opt(&e, "QUANTUS"), opt(&e, "PRL"));
    assert!(qtc.value_per_day > prl.value_per_day && qtc.net_per_day < prl.net_per_day);
    assert_eq!(prl.auto_rank, Some(0));
    // Quantus never mined: it is assumed to draw as much as the hungriest coin known here,
    // not nothing.
    e.watts.remove("QUANTUS");
    assert_eq!(
        e.expected_draw(coins::find("QUANTUS").unwrap()),
        Some((100.0, false))
    );
    e.watts.clear();
    assert_eq!(opt(&e, "QUANTUS").net_per_day, None);
    assert_eq!(e.wanted_coin().id, "QUANTUS");
}

#[test]
fn switching_works_when_every_coin_loses_money() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = gpu_engine(d.path());
    two_coins(&mut e);
    e.config.energy.price_per_kwh = Some(2.0); // both nets are negative
    let net = |e: &Engine, id: &str| {
        let m = e.coin_market(id).unwrap();
        e.day_value(coins::find(id).unwrap(), &m).unwrap().net
    };
    assert!(net(&e, "QUANTUS") < net(&e, "PRL") && net(&e, "PRL") < 0.0);
    // Mining the best one already: it stays, nothing "gains" on a negative number.
    e.auto_switch();
    assert_eq!(e.coin.id, "PRL");
    // Mining the worst one: it moves to the one that loses less.
    e.coin = coins::find("QUANTUS").unwrap();
    e.auto_switch();
    assert_eq!(e.coin.id, "PRL");
    // A gain too small to be worth a restart: it stays.
    e.last_eval = None;
    e.watts.insert("QUANTUS".into(), 100.0);
    e.market.coins = vec![market("QUANTUS", 1.05e-6), market("PRL", 1e-6)];
    assert_eq!(e.wanted_coin().id, "QUANTUS");
    e.auto_switch();
    assert_eq!(e.coin.id, "PRL");
}

#[test]
fn a_doubtful_speed_never_rules_a_coin_out_until_it_is_confirmed() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = gpu_engine(d.path());
    let ergo = |e: &Engine| {
        let o = e.coin_options();
        o.into_iter().find(|o| o.coin.id == "QUANTUS").unwrap()
    };
    // Measured with the memory locked for another coin: a quarter of the usual speed.
    e.estimates = HashMap::from([("QUANTUS".into(), 80e6), ("PRL".into(), 1000.0)]);
    e.hashrates.insert("QUANTUS".into(), 24e6);
    assert_eq!(e.hashrate("QUANTUS"), Some(80e6));
    assert_eq!(ergo(&e).doubtful_hashrate, Some(24e6));
    // A bit slower than the table is a real measure.
    e.hashrates.insert("QUANTUS".into(), 60e6);
    assert_eq!(e.hashrate("QUANTUS"), Some(60e6));
    assert_eq!(ergo(&e).doubtful_hashrate, None);
    // Mined again and still that slow: believed from then on, and said once.
    e.hashrates.insert("QUANTUS".into(), 24e6);
    e.coin = coins::find("QUANTUS").unwrap();
    read_speed(&mut e, 24e6, Duration::from_secs(120));
    assert_eq!(e.hashrate("QUANTUS"), Some(80e6), "too early to tell");
    read_speed(&mut e, 24e6, LONG);
    read_speed(&mut e, 24e6, LONG);
    assert_eq!(e.hashrate("QUANTUS"), Some(24e6));
    assert_eq!(said(&e, "hashrate_doubtful"), 1);
    // Measured again on request: the table until then.
    e.remeasure("QUANTUS").unwrap();
    assert_eq!(e.hashrate("QUANTUS"), Some(80e6));
}

#[test]
fn cancelling_the_efficiency_search_gives_the_users_limit_back_at_once() {
    use std::sync::Mutex as M;
    static CALLS: M<Vec<Option<u32>>> = M::new(Vec::new());
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = gpu_engine(d.path());
    e.power_setter = |w| {
        CALLS.lock().unwrap().push(w);
        Ok(())
    };
    e.live.gpus = vec![crate::hardware::GpuLive {
        power_w: Some(200.0),
        ..Default::default()
    }];
    // Trying 120 W, with 180 W set by the user.
    let trial = |e: &mut Engine| {
        e.config.performance.gpu_power_limit_w = Some(180);
        e.start_tune().unwrap();
        e.apply_power_limit(Some(120));
        e.cancel_job();
    };
    trial(&mut e);
    let starts = s.starts.load(Ordering::SeqCst);
    e.tune_tick();
    assert!(e.tune.is_none() && e.is_active());
    assert_eq!(CALLS.lock().unwrap().last(), Some(&Some(180)));
    assert_eq!(s.starts.load(Ordering::SeqCst), starts + 1);
    assert_eq!(e.config().performance.gpu_power_limit_w, Some(180));
    // Mining stopped meanwhile: the limit is back in the settings, the miner stays off.
    trial(&mut e);
    e.stop("user");
    let starts = s.starts.load(Ordering::SeqCst);
    e.tune_tick();
    assert_eq!(s.starts.load(Ordering::SeqCst), starts);
    assert_eq!(e.state, RunState::Stopped);
    assert_eq!(e.config().performance.gpu_power_limit_w, Some(180));
    // Without the permission the search says so instead of measuring the same power.
    e.start(false).unwrap();
    e.power_needs_allow = |_| true;
    assert_eq!(e.start_tune(), Err("gpu_power_not_allowed".into()));
}

#[test]
fn a_limit_allowed_while_mining_is_set_without_a_restart() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = gpu_engine(d.path());
    e.others_source = |_| vec![];
    e.config.performance.gpu_power_limit_w = Some(160);
    e.live.gpus = vec![crate::hardware::GpuLive {
        power_limit_w: Some(200.0),
        ..Default::default()
    }];
    // Just started: the reading may still be the one from before the limit.
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, None);
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, Some((160.0, 200.0)));
    // `erebor gpu allow` from a terminal: the next check applies it.
    e.power_setter = |_| Ok(());
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, None);
    assert!(e.driver_limit);
    assert_eq!(s.starts.load(Ordering::SeqCst), 1);
}

#[test]
fn stop_for_a_while_starts_again_by_itself() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.stop_for(3600); // not mining: nothing to come back to
    assert_eq!(e.status().resume_in_secs, None);
    e.start(false).unwrap();
    e.stop_for(3600);
    assert_eq!(e.state, RunState::Stopped);
    assert!(e.status().resume_in_secs.is_some_and(|s| s > 3500));
    e.resume_at = Some((Instant::now(), false));
    e.tick();
    assert_eq!(e.state, RunState::Running);
    assert_eq!(s.starts.load(Ordering::SeqCst), 2);
    e.stop_for(3600);
    e.stop("user"); // a real stop cancels the comeback
    assert_eq!(e.resume_at, None);
}

#[test]
fn mining_comes_back_after_an_app_update() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.prepare_update(); // not mining: nothing to remember
    assert!(!e.take_resume_after_update());
    e.start(false).unwrap();
    e.prepare_update();
    assert!(e.take_resume_after_update());
    assert!(!e.take_resume_after_update()); // only once
}

#[test]
fn efficiency_search_keeps_the_best_limit() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/srbminer".into());
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    e.live.gpus = vec![crate::hardware::GpuLive {
        power_w: Some(200.0),
        ..Default::default()
    }];
    e.start_tune().unwrap();
    // Same hashrate at every limit (mock miner), no market data: least watts wins.
    for _ in 0..5 {
        assert!(e.tune.is_some(), "{:?}", e.error);
        e.tune.as_mut().unwrap().step_started = Instant::now()
            .checked_sub(TUNE_WARM + TUNE_MEASURE)
            .unwrap();
        let limit = e.config.performance.gpu_power_limit_w;
        e.live.gpus[0].power_w = Some(limit.map_or(200.0, f64::from));
        e.stats = Some(MinerStats {
            hashrate_10s: Some(1000.0),
            ..Default::default()
        });
        e.tune_tick();
    }
    assert!(e.tune.is_none());
    assert_eq!(e.config().performance.gpu_power_limit_w, Some(120));
    assert_eq!(s.starts.load(Ordering::SeqCst), 6); // start + one per limit tried + final
    assert!(e
        .job
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|j| j.done && j.error.is_none()));
}

#[test]
fn own_wallets_go_to_the_chosen_pool_and_fail_over() {
    let cfx = "cfx:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91";
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.lolminer.path = Some("/mock/lolMiner".into());
    // No main payout at all: an own wallet is enough to mine that coin.
    let mut c = e.config().clone();
    c.wallet.clear();
    c.coin = "CFX".into();
    c.coin_wallets.insert("CFX".into(), cfx.into());
    c.coin_pools.insert(
        "CFX".into(),
        crate::config::CoinPoolChoice {
            pool: "herominers".into(),
            region: "asia".into(),
            backup: "woolypooly".into(),
            ..Default::default()
        },
    );
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "hk.conflux.herominers.com:1170");
    assert!(t.user.starts_with(&format!("{cfx}.")));
    // No fee to the user's wallet, whatever the build's project destinations.
    assert_no_user_fee(&e, cfx);
    // Three minutes without a pool connection: the backup takes over.
    e.stats = Some(MinerStats::default());
    e.offline_since = Instant::now().checked_sub(FAILOVER_AFTER);
    e.check_pool_failover();
    assert!(e.on_backup);
    assert_eq!(e.pool_target(Target::User).url, "pool.woolypooly.com:3094");
    assert_eq!(s.starts.load(Ordering::SeqCst), 2);
    // Later it tries the main pool again.
    e.backup_since = Instant::now().checked_sub(PRIMARY_RETRY);
    e.check_pool_failover();
    assert!(!e.on_backup);
    // Coins without a destination are not mined; excluded ones are not picked.
    let prl = coins::find("PRL").unwrap();
    assert_eq!(e.coin_blocker(prl), Some("wallet_missing"));
    e.stop("user");
    let mut c = e.config().clone();
    c.coin = AUTO_COIN.into();
    c.auto_exclude.insert("CFX".into());
    e.update_config(c).unwrap();
    assert!(!e.candidates().iter().any(|c| c.id == "CFX"));
    // Unknown pools and bad custom hosts are refused.
    let mut c = e.config().clone();
    c.coin_pools.get_mut("CFX").unwrap().pool = "nope".into();
    assert!(e.update_config(c).is_err());
    let mut c = e.config().clone();
    let k = c.coin_pools.get_mut("CFX").unwrap();
    (k.pool, k.host, k.port) = ("custom".into(), "pool.example.com; rm".into(), 3333);
    assert!(e.update_config(c).is_err());
}

#[test]
fn power_is_the_measured_draw_of_the_mining_device() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let gpu = |w| crate::hardware::GpuLive {
        power_w: w,
        ..Default::default()
    };
    e.live.power_w = Some(40.0);
    e.live.gpus = vec![gpu(Some(150.0)), gpu(None), gpu(Some(100.0))];
    assert_eq!(e.power(Device::Cpu), Some(40.0));
    assert_eq!(e.power(Device::Gpu), Some(250.0));
    e.live.gpus = vec![gpu(None)];
    assert_eq!(e.power(Device::Gpu), None);
}

#[test]
fn stored_temperature_is_the_mining_part_not_always_the_cpu() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let gpu = |t| crate::hardware::GpuLive {
        temp_c: t,
        ..Default::default()
    };
    e.live.cpu_temp_c = Some(45.0);
    e.live.gpus = vec![gpu(Some(61.0)), gpu(None), gpu(Some(70.0))];
    assert_eq!(e.mining_temp(Device::Cpu), Some(45.0));
    assert_eq!(e.mining_temp(Device::Gpu), Some(70.0));
    // The hotter idle iGPU next to the busy card isn't the one mining.
    e.live.gpus = vec![
        crate::hardware::GpuLive {
            util_percent: Some(99.0),
            ..gpu(Some(62.0))
        },
        crate::hardware::GpuLive {
            util_percent: Some(3.0),
            ..gpu(Some(80.0))
        },
    ];
    assert_eq!(e.mining_temp(Device::Gpu), Some(62.0));
    // A card without a sensor: no figure rather than the CPU's.
    e.live.gpus = vec![gpu(None)];
    assert_eq!(e.mining_temp(Device::Gpu), None);
}

#[test]
fn mining_waits_while_a_listed_program_runs() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.config.performance.pause_apps = vec!["game.exe".into()];
    e.apps_source = |_| Some("game.exe".into());
    e.start(false).unwrap();
    assert_eq!(e.status().held, Some("app"));
    assert_eq!(e.status().running_app.as_deref(), Some("game.exe"));
    assert_eq!(s.starts.load(Ordering::SeqCst), 0);
    e.apps_source = |_| None; // the game was closed
    e.apps_at = None;
    e.apply_holds();
    assert_eq!((e.state, e.held), (RunState::Running, None));
}

#[test]
fn dynamic_tariff_price_replaces_the_bands_while_known() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.config.energy.price_per_kwh = Some(0.30);
    assert_eq!(e.energy_price(), Some(0.30));
    e.config.energy.dynamic.enabled = true;
    e.config.energy.dynamic.surcharge = 0.12;
    assert!(e.spot_due().is_some());
    e.set_spot(Ok(vec![(now_unix() - 60, 0.05)]));
    assert!(e.spot_due().is_none(), "fetched at most once an hour");
    let p = e.energy_price().unwrap();
    assert!(
        (p - 0.17).abs() < 1e-9,
        "market 0.05 + surcharge 0.12, got {p}"
    );
    // Negative market prices: mining never counts as paid to run.
    e.config.energy.dynamic.surcharge = 0.0;
    e.set_spot(Ok(vec![(now_unix() - 60, -0.20)]));
    assert_eq!(e.energy_price(), Some(0.0));
    // No price for this hour: back to the user's own price.
    e.set_spot(Ok(vec![(now_unix() - 7200, 0.05)]));
    assert_eq!(e.energy_price(), Some(0.30));
}

#[test]
fn without_a_gpu_auto_mines_monero_on_the_cpu() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = false;
    assert_eq!(e.config().coin, AUTO_COIN);
    e.start(false).unwrap();
    assert_eq!(s.coins.lock().unwrap().as_slice(), ["XMR"]);
    assert_eq!(e.status().coin.id, "XMR");
}

#[test]
fn a_coin_says_everything_it_misses() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = false;
    let mut c = e.config().clone();
    c.wallet = KRX.into();
    e.update_config(c.clone()).unwrap();
    c.wallet.clear();
    e.config.wallet.clear();
    let cfx = coins::find("CFX").unwrap();
    assert_eq!(e.coin_blocker(cfx), Some("wallet_missing"));
    let reqs: Vec<_> = e
        .requirements(cfx)
        .iter()
        .map(|r| (r.kind, r.status, r.code))
        .collect();
    assert!(reqs.contains(&("hardware", "missing", "no_gpu")));
    assert!(reqs.contains(&("miner", "warn", "miner_missing")));
    assert!(reqs.contains(&("payout", "missing", "wallet_missing")));
    // An own wallet clears the payout requirement; the missing GPU remains.
    c.coin_wallets.insert(
        "CFX".into(),
        "cfx:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91".into(),
    );
    e.update_config(c).unwrap();
    assert_eq!(e.coin_blocker(cfx), Some("no_gpu"));
    assert!(e
        .requirements(cfx)
        .iter()
        .any(|r| r.code == "own_wallet" && r.status == "ok"));
}

#[test]
fn gpu_coins_need_a_kryptex_id_and_a_gpu() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    let mut c = e.config().clone();
    c.wallet = WALLET.into();
    e.update_config(c).unwrap();
    let prl = coins::find("PRL").unwrap();
    assert_eq!(e.coin_blocker(prl), Some("kryptex_or_btc_required"));
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    // Not mineable with a Monero address: back to the automatic choice.
    e.update_config(c).unwrap();
    assert_eq!(e.config().coin, AUTO_COIN);
    e.has_gpu = false;
    let mut c = e.config().clone();
    c.wallet = "krxABC123".into();
    e.update_config(c).unwrap();
    assert_eq!(e.coin_blocker(prl), Some("no_gpu"));
}

#[test]
fn auto_picks_the_most_profitable_coin_without_trying_each() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/SRBMiner-MULTI".into());
    e.hashrates.clear();
    e.gpu_names = vec!["NVIDIA GeForce RTX 3060".into()];
    e.set_gpu_table(&coins::bundled_gpu_table());
    let mut c = e.config().clone();
    c.wallet = "krxABC123".into();
    e.update_config(c).unwrap();
    // Same reward per hash everywhere: the coin with the highest expected BTC/day for
    // an RTX 3060 wins straight away, from the table alone.
    e.market.coins = coins::COINS.iter().map(|c| market(c.id, 1e-6)).collect();
    let want = coins::best(&e.candidates(), &e.estimates, &e.markets())
        .unwrap()
        .0
        .id;
    e.start(false).unwrap();
    assert_eq!(e.coin.id, want);
    // Another coin becomes 10x better: Erebor moves at the next evaluation.
    let other = if want == "QUANTUS" { "PRL" } else { "QUANTUS" };
    let ratio = e.estimates[want] / e.estimates[other];
    let m = e.market.coins.iter_mut().find(|m| m.id == other).unwrap();
    m.coin_per_hash = 1e-5 * ratio;
    e.tick();
    assert_eq!(e.coin.id, other);
    assert_eq!(s.coins.lock().unwrap().as_slice(), [want, other]);
    // Within REEVAL_SECS nothing changes, even if the first coin becomes better again.
    e.market
        .coins
        .iter_mut()
        .find(|m| m.id == want)
        .unwrap()
        .coin_per_hash = 1.0;
    e.tick();
    assert_eq!(e.coin.id, other);
}

#[test]
fn advice_names_the_best_coin_and_payout_for_btc() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    // Monero address: mines XMR on the CPU, yet the GPU is the way to go.
    let a = e.advice();
    assert_eq!(a.device, Device::Gpu);
    assert!(a.coin.is_none());
    assert_eq!(a.payout, "bitcoin");
    for c in coins::COINS {
        e.hashrates.insert(c.id.into(), 1000.0);
    }
    e.market.coins = coins::COINS
        .iter()
        .map(|c| market(c.id, if c.id == "PRL" { 3e-6 } else { 1e-6 }))
        .collect();
    // Pearl costs 3% on Kryptex, 1% on unMineable: BTC through unMineable wins.
    e.market.coins[0].pool_fee_percent = 3.0;
    let a = e.advice();
    assert_eq!(a.coin.unwrap().id, "PRL");
    assert_eq!(a.payout, "bitcoin");
    e.has_gpu = false;
    assert_eq!(e.advice().device, Device::Cpu);
}

#[test]
fn outdated_miners_are_announced_once_when_auto_update_is_off() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.config.auto_update_miners = false;
    e.config.miner = crate::config::MinerConfig {
        path: Some("/old/xmrig".into()),
        version: Some("0.0.1".into()),
        sha256: None,
        verified: true,
    };
    // Picked by hand (not verified): never touched, never announced.
    e.config.srbminer = crate::config::MinerConfig {
        path: Some("/mine/SRBMiner-MULTI".into()),
        version: Some("0.0.1".into()),
        sha256: None,
        verified: false,
    };
    let e = Arc::new(Mutex::new(e));
    update_miners(&e);
    update_miners(&e);
    let g = e.lock().unwrap();
    let notes: Vec<_> = g
        .alerts
        .iter()
        .filter(|a| a.code == "miner_update_available")
        .collect();
    if install::manifest().asset_for_platform().is_ok() {
        assert_eq!(notes.len(), 1);
        assert!(notes[0].detail.as_deref().unwrap().starts_with("XMRig "));
    }
    assert_eq!(g.config.miner.path.as_deref(), Some("/old/xmrig"));
}

#[test]
fn a_miner_at_work_restarts_on_the_new_build() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    let build = |version: &str| install::Installed {
        path: d.path().join("xmrig"),
        version: version.into(),
        sha256: String::new(),
    };
    // Not mining: only written down.
    e.use_installed(MinerKind::Xmrig, build("1")).unwrap();
    assert_eq!(e.state, RunState::Stopped);
    e.start(false).unwrap();
    let kind = e.coin.miner;
    let starts = s.coins.lock().unwrap().len();
    // Another miner's update leaves this one alone; its own puts it to work at once.
    let other = MinerKind::ALL.into_iter().find(|&k| k != kind).unwrap();
    e.use_installed(other, build("2")).unwrap();
    assert_eq!(s.coins.lock().unwrap().len(), starts);
    e.use_installed(kind, build("2")).unwrap();
    assert_eq!(e.state, RunState::Running);
    assert_eq!(s.coins.lock().unwrap().len(), starts + 1);
    assert_eq!(e.config.miner_for(kind).version.as_deref(), Some("2"));
}

#[test]
fn manual_coin_choice_is_respected() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/SRBMiner-MULTI".into());
    let mut c = e.config().clone();
    c.wallet = "krxABC123".into();
    c.coin = "QUANTUS".into();
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    // PRL pays far more, but the user picked Quantus.
    e.hashrates.insert("PRL".into(), 1000.0);
    e.market.coins = vec![market("PRL", 1.0), market("QUANTUS", 1e-9)];
    e.tick();
    assert_eq!(s.coins.lock().unwrap().as_slice(), ["QUANTUS"]);
    assert_eq!(e.status().coin.id, "QUANTUS");
    assert!(!e.status().auto_coin);
}

#[test]
fn projection_uses_live_speed_and_deducts_fees() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = false;
    assert!(e.status().projection.is_none()); // nothing measured, no market: no guess
    e.market.coins = vec![market("XMR", 1e-6)];
    e.market.btc = Some(BtcPrice::new(50_000.0, 55_000.0));
    e.start(false).unwrap();
    e.stats = Some(MinerStats {
        hashrate_60s: Some(1000.0),
        ..Default::default()
    });
    let p = e.status().projection.unwrap();
    assert!(p.live);
    let xmr = coins::find("XMR").unwrap();
    let expected = coins::btc_per_day(1000.0, &e.market.coins[0], xmr)
        * (1.0 - e.devfee.status().percent / 100.0);
    assert!((p.btc_per_day - expected).abs() < 1e-15);
    assert!((p.value_per_day.unwrap() - expected * 50_000.0).abs() < 1e-9);
    assert!(p.energy_cost_per_day.is_none());
}

#[test]
fn converted_payout_mines_on_unmineable_with_referral() {
    const LTC: &str = "LTC:LQ3B36Yv2rBTxdgAdYpU2UcEZsaNwXeATk";
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet = LTC.into();
    c.pool.worker = "rig".into();
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "rx.unmineable.com:3333");
    assert_eq!(t.user, format!("{LTC}.rig#v3ni-3jdo"));
    // A donation raises the project's share, never past the cap.
    let mut c = e.config().clone();
    c.donation_percent = 1.0;
    e.update_config(c.clone()).unwrap();
    assert_eq!(e.devfee.status().percent, 2.0);
    c.donation_percent = 9.0;
    assert!(e.update_config(c).is_err());
}

#[test]
fn bitcoin_payout_mines_on_unmineable() {
    const BTC: &str = "bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345";
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/SRBMiner-MULTI".into());
    let mut c = e.config().clone();
    c.wallet = BTC.into();
    e.update_config(c.clone()).unwrap();
    e.start(false).unwrap();
    assert_eq!(s.coins.lock().unwrap().as_slice(), ["PRL"]);
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "pearlpow.unmineable.com:3333");
    assert_eq!(
        t.user,
        format!("BTC:{BTC}.{}#v3ni-3jdo", crate::fleet::pool_name(d.path()))
    );
    assert_eq!(t.pass, "x");
    // unMineable's fee replaces Kryptex's in estimates.
    e.market.coins = vec![market("PRL", 1e-6)];
    assert_eq!(
        e.coin_market("PRL").unwrap().pool_fee_percent,
        coins::UNMINEABLE_FEE_PERCENT
    );
    // CPU fallback for BTC payouts is RandomX on unMineable too.
    e.stop("user");
    e.has_gpu = false;
    e.start(false).unwrap();
    assert_eq!(e.pool_target(Target::User).url, "rx.unmineable.com:3333");
}

#[test]
#[ignore = "Monero/BTC payouts are off for now: Kryptex only"]
fn coin_wallet_overrides_the_main_payout_for_that_coin() {
    let prl_addr = format!("prl1p{}", "q".repeat(58));
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/SRBMiner-MULTI".into());
    // Main payout is a Monero address: GPU coins are blocked…
    let prl = coins::find("PRL").unwrap();
    assert_eq!(e.coin_blocker(prl), Some("kryptex_or_btc_required"));
    // …until the user adds an own Pearl wallet.
    let mut c = e.config().clone();
    c.coin_wallets.insert("PRL".into(), prl_addr.clone());
    c.coin = "PRL".into();
    e.update_config(c).unwrap();
    assert_eq!(e.coin_blocker(prl), None);
    e.start(false).unwrap();
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "prl.kryptex.network:7048");
    assert_eq!(
        t.user,
        format!("{prl_addr}/{}", crate::fleet::pool_name(d.path()))
    );
    // Bad addresses are refused.
    let mut c = e.config().clone();
    c.coin_wallets.insert("CFX".into(), "0xnope".into());
    assert!(e.update_config(c).is_err());
}

#[test]
fn mined_coins_are_totalled_per_coin() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    e.market.coins = vec![market("XMR", 1e-6)];
    e.market.network = Some(NetworkStats {
        difficulty: 1e6,
        block_reward: 1.0,
        height: None,
    });
    e.start(false).unwrap();
    for _ in 0..10 {
        e.last_tick = Some(Instant::now() - Duration::from_secs(2));
        e.tick();
    }
    e.stop("user");
    let m = e.mined.clone();
    // The running total kept sample by sample matches a fresh read of the store.
    e.mined_loaded = false;
    e.refresh_mined();
    assert_eq!(m.len(), e.mined.len());
    assert!((m[0].amount - e.mined[0].amount).abs() < 1e-12);
    assert!((m[0].secs - e.mined[0].secs).abs() < 1e-9);
    assert_eq!(m.len(), 1);
    assert_eq!(m[0].coin, "XMR");
    // 1000 H/s (mock) × ~20 s × 1e-6 XMR/hash.
    assert!(
        (m[0].amount - 1000.0 * m[0].secs * 1e-6).abs() < 1e-9,
        "{:?}",
        m[0]
    );
}

#[test]
fn engine_loops_survive_a_panicking_round() {
    let n = Arc::new(AtomicU32::new(0));
    let n2 = n.clone();
    every(Duration::from_millis(5), "test", move || {
        if n2.fetch_add(1, Ordering::SeqCst) == 0 {
            panic!("first round fails");
        }
    });
    let t = Instant::now();
    while n.load(Ordering::SeqCst) < 3 && t.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(
        n.load(Ordering::SeqCst) >= 3,
        "the loop kept going after the panic"
    );
}

/// Project time goes to the build's project destination, never to `user`'s wallet; a build
/// without destinations (tests, forks) takes no fee at all.
fn assert_no_user_fee(e: &Engine, user: &str) {
    let builtin = devfee::build_wallet().is_some() || devfee::build_btc_wallet().is_some();
    match e.project_target(e.coin) {
        Some(p) => assert!(builtin && !p.user.contains(user), "{}", p.user),
        None => assert!(!builtin),
    }
}

#[test]
fn another_miner_and_a_capped_card_are_shown_and_said_once_a_run() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/srbminer".into());
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    e.update_config(c).unwrap();
    e.others_source = |_| vec!["SRBMiner-MULTI (25826)".into()];
    e.start(false).unwrap();
    // Held at 160 W of a stock 200 W by something outside Erebor.
    e.live.gpus = vec![crate::hardware::GpuLive {
        power_limit_w: Some(160.0),
        power_stock_w: Some(200.0),
        ..Default::default()
    }];
    e.outside_at = None;
    e.check_outside();
    assert_eq!(
        e.status().outside.other_miners,
        vec!["SRBMiner-MULTI (25826)".to_string()]
    );
    assert_eq!(e.status().outside.gpu_power_capped, Some((160.0, 200.0)));
    let said = |e: &Engine, code: &str| e.alerts.iter().filter(|a| a.code == code).count();
    assert_eq!(
        (said(&e, "other_miner"), said(&e, "gpu_power_capped")),
        (1, 1)
    );
    // Polled again a minute later: still shown, not said twice.
    e.outside_at = None;
    e.check_outside();
    assert_eq!(
        (said(&e, "other_miner"), said(&e, "gpu_power_capped")),
        (1, 1)
    );
    // A limit Erebor set itself (efficiency search) is not someone else's.
    e.config.performance.gpu_power_limit_w = Some(160);
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_power_capped, None);
    assert_eq!(e.status().outside.gpu_limit_ignored, None);
    // Erebor's limit that the driver didn't apply (the miner runs without admin rights).
    e.config.performance.gpu_power_limit_w = Some(120);
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, Some((120.0, 160.0)));
    assert_eq!(said(&e, "gpu_limit_ignored"), 1);
    // Lower than Erebor's too (a boot script's 160 W against the 180 W set here).
    e.config.performance.gpu_power_limit_w = Some(180);
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, Some((180.0, 160.0)));
    // Applied by hand at Erebor's value: nothing to say.
    e.live.gpus[0].power_limit_w = Some(180.0);
    e.outside_at = None;
    e.check_outside();
    assert_eq!(e.status().outside.gpu_limit_ignored, None);
    // Stopped: nothing to show.
    e.stop("user");
    e.check_outside();
    assert_eq!(e.status().outside, Outside::default());
}

#[test]
fn picking_custom_at_the_same_share_keeps_the_miner_running() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.performance.preset = crate::config::Preset::Performance;
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    let starts = s.starts.load(Ordering::SeqCst);
    let mut c = e.config().clone();
    c.performance.preset = crate::config::Preset::Custom;
    c.performance.custom_threads_percent = 100;
    e.update_config(c.clone()).unwrap();
    assert_eq!(
        s.starts.load(Ordering::SeqCst),
        starts,
        "same share: no restart"
    );
    c.performance.custom_threads_percent = 70;
    e.update_config(c).unwrap();
    assert_eq!(
        s.starts.load(Ordering::SeqCst),
        starts + 1,
        "new share: restarted"
    );
}

#[test]
fn a_power_limit_is_set_through_the_driver_and_stock_comes_back_when_the_run_ends() {
    use std::sync::Mutex as M;
    static CALLS: M<Vec<Option<u32>>> = M::new(Vec::new());
    let d = tempfile::tempdir().unwrap();
    let (mut e, _s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/srbminer".into());
    e.power_setter = |w| {
        CALLS.lock().unwrap().push(w);
        Ok(())
    };
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    c.performance.gpu_power_limit_w = Some(180);
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    assert_eq!(*CALLS.lock().unwrap(), vec![Some(180)]);
    e.stop("user");
    assert_eq!(*CALLS.lock().unwrap(), vec![Some(180), None]);
    // Not allowed (no helper): the run goes on, nothing to restore at the end.
    e.power_setter = |_| Err("gpu_power_not_allowed".into());
    e.start(false).unwrap();
    e.stop("user");
    assert_eq!(CALLS.lock().unwrap().len(), 2);
}

/// Every coin the main payout receives must carry Erebor's share. Those that go only to an
/// own wallet have none: the project has no wallet for them.
#[test]
fn every_coin_has_a_project_destination() {
    let d = tempfile::tempdir().unwrap();
    let (e, _) = engine(d.path(), true);
    let missing: Vec<_> = coins::COINS
        .iter()
        .filter(|c| c.on_main_payout())
        .filter(|c| e.project_target(c).is_none())
        .map(|c| c.id)
        .collect();
    assert!(missing.is_empty(), "no project destination: {missing:?}");
}

#[test]
fn a_coin_the_settings_accept_is_never_refused_at_start_for_its_payout() {
    // `AppConfig::validate` and the engine share one payout rule (`wallet::payout_blocker`).
    const BTC: &str = "bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345";
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    // Hardware never in the way: only the payout decides.
    e.has_gpu = true;
    e.gpu_platform = true;
    for k in [MinerKind::Xmrig, MinerKind::Srbminer, MinerKind::Lolminer] {
        e.config.miner_for_mut(k).path = Some("/mock/miner".into());
    }
    for main in [KRX, WALLET, BTC, ""] {
        e.config.wallet = main.into();
        for c in coins::COINS {
            let mut cfg = e.config().clone();
            cfg.coin = c.id.into();
            let accepted = cfg.validate();
            let at_start = e.coin_blocker(c);
            match at_start {
                None | Some("wallet_missing") => assert!(accepted.is_ok(), "{main:?} {}", c.id),
                Some(b) => assert_eq!(accepted, Err(b.to_string()), "{main:?} {}", c.id),
            }
        }
    }
}

#[test]
fn coin_options_carry_the_automatic_choices_order() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/SRBMiner-MULTI".into());
    e.hashrates.clear();
    e.gpu_names = vec!["NVIDIA GeForce RTX 3060".into()];
    e.set_gpu_table(&coins::bundled_gpu_table());
    e.market.coins = coins::COINS.iter().map(|c| market(c.id, 1e-6)).collect();
    let opts = e.coin_options();
    let mut line: Vec<_> = opts
        .iter()
        .filter_map(|o| Some((o.auto_rank?, o)))
        .collect();
    line.sort_by_key(|(r, _)| *r);
    assert!(line.len() > 1);
    // First in line is what the automatic choice mines; then by value, best first.
    assert_eq!(line[0].1.coin.id, e.wanted_coin().id);
    assert!(line
        .windows(2)
        .all(|w| w[0].1.btc_per_day >= w[1].1.btc_per_day));
    // A usable graphics card: processor coins are never in line, nor blocked ones.
    assert!(line
        .iter()
        .all(|(_, o)| o.coin.device == Device::Gpu && o.blocker.is_none()));
    // An excluded coin leaves the line.
    let first = line[0].1.coin.id;
    e.config.auto_exclude.insert(first.to_string());
    assert!(e
        .coin_options()
        .iter()
        .all(|o| o.coin.id != first || o.auto_rank.is_none()));
}

#[test]
fn max_on_the_graphics_card_means_its_stock_power_limit() {
    use crate::config::Preset;
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let set = |e: &mut Engine, preset: Preset, limit: Option<u32>| {
        let mut c = e.config().clone();
        c.performance.gpu_preset = preset;
        c.performance.gpu_power_limit_w = limit;
        e.update_config(c).unwrap();
        e.config().performance.gpu_power_limit_w
    };
    // A limit with a lower mode stays (typed in, or left by the efficiency search).
    assert_eq!(set(&mut e, Preset::Balanced, Some(150)), Some(150));
    assert_eq!(set(&mut e, Preset::Eco, Some(150)), Some(150));
    // Moving to Max without touching the limit drops it: the driver's default again.
    assert_eq!(set(&mut e, Preset::Performance, Some(150)), None);
    // A limit typed while in Max is the user's: kept.
    assert_eq!(set(&mut e, Preset::Performance, Some(140)), Some(140));
    // Max to Max changes nothing; a change typed together with the move is kept too.
    assert_eq!(set(&mut e, Preset::Performance, Some(140)), Some(140));
    assert_eq!(set(&mut e, Preset::Custom, Some(140)), Some(140));
    assert_eq!(set(&mut e, Preset::Performance, Some(120)), Some(120));
    // The processor's mode never touches the graphics card's limit.
    let mut c = e.config().clone();
    c.performance.preset = Preset::Performance;
    e.update_config(c).unwrap();
    assert_eq!(e.config().performance.gpu_power_limit_w, Some(120));
}

#[test]
fn switching_to_max_while_mining_gives_the_card_back_its_stock_limit() {
    use crate::config::Preset;
    use std::sync::Mutex as M;
    static CALLS: M<Vec<Option<u32>>> = M::new(Vec::new());
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.has_gpu = true;
    e.gpu_platform = true;
    e.config.srbminer.path = Some("/mock/srbminer".into());
    e.power_setter = |w| {
        CALLS.lock().unwrap().push(w);
        Ok(())
    };
    let mut c = e.config().clone();
    c.coin = "PRL".into();
    c.performance.gpu_preset = Preset::Balanced;
    c.performance.gpu_power_limit_w = Some(180);
    e.update_config(c).unwrap();
    e.start(false).unwrap();
    let starts = s.starts.load(Ordering::SeqCst);
    let mut c = e.config().clone();
    c.performance.gpu_preset = Preset::Performance;
    e.update_config(c).unwrap();
    // Restarted at stock: the limit restored by the driver and not set again.
    assert!(e.is_active());
    assert_eq!(s.starts.load(Ordering::SeqCst), starts + 1);
    assert_eq!(*CALLS.lock().unwrap(), vec![Some(180), None]);
    e.stop("user");
    assert_eq!(*CALLS.lock().unwrap(), vec![Some(180), None]);
}

#[test]
fn the_engine_keeps_five_minutes_of_readings_whoever_watches() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    e.start(false).unwrap();
    for _ in 0..READINGS + 20 {
        e.tick();
    }
    let v = e.readings();
    let r = v["readings"].as_array().unwrap();
    assert_eq!(r.len(), READINGS, "bounded");
    // Recorded while nothing polls the status: mining speed included, oldest first.
    assert_eq!(r.last().unwrap()["hash"], 1000.0);
    assert!(r
        .windows(2)
        .all(|w| w[0]["ts"].as_i64() <= w[1]["ts"].as_i64()));
    assert!(v["now"].as_i64().unwrap() >= r.last().unwrap()["ts"].as_i64().unwrap());
    e.stop("user");
    e.tick();
    let v = e.readings();
    assert!(v["readings"].as_array().unwrap().last().unwrap()["hash"].is_null());
}

#[test]
fn a_rate_goes_to_the_card_that_mines_not_to_the_built_in_graphics() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = gpu_engine(d.path());
    let card = |name: &str| crate::hardware::GpuLive {
        name: name.into(),
        ..Default::default()
    };
    let mut rates = |cards: &[&str], measured: Vec<f64>| -> Vec<Option<f64>> {
        e.live.gpus = cards.iter().map(|c| card(c)).collect();
        e.stats = Some(MinerStats {
            gpu_hashrates: measured,
            ..Default::default()
        });
        e.gpu_rows().iter().map(|r| r.hashrate).collect()
    };
    let (rtx, amd) = ("NVIDIA GeForce RTX 4070", "AMD GPU (card1)");
    assert_eq!(rates(&[rtx, amd], vec![5.0]), [Some(5.0), None]);
    assert_eq!(rates(&[amd, rtx], vec![5.0]), [None, Some(5.0)]);
    assert_eq!(rates(&[rtx, amd], vec![5.0, 1.0]), [Some(5.0), Some(1.0)]);
    // Two that could be it: not guessed.
    assert_eq!(rates(&[rtx, rtx], vec![5.0]), [None, None]);
}

// ---------- what it can earn, before anything is set up ----------

/// A computer just installed: a card from the table, no wallet, no miner, market data.
fn fresh(dir: &Path, cards: &[&str]) -> Engine {
    let (mut e, _) = engine(dir, false);
    e.config.wallet.clear();
    e.config.miner.path = None;
    e.gpu_platform = true;
    e.has_gpu = !cards.is_empty();
    e.gpu_names = cards.iter().map(|c| c.to_string()).collect();
    let table = e.gpu_table.clone();
    e.set_gpu_table(&table);
    e.hashrates.clear();
    e.watts.clear();
    e.market.coins = vec![market("PRL", 1e-19), market("QUANTUS", 1e-20)];
    e.market.btc = Some(BtcPrice::new(50_000.0, 60_000.0));
    e.market.updated = Some(now_unix());
    e
}

fn given(price: f64) -> Assumptions {
    Assumptions {
        price_per_kwh: Some(price),
        ..Default::default()
    }
}

#[test]
fn a_month_is_every_fee_once_and_the_electricity() {
    let d = tempfile::tempdir().unwrap();
    let e = fresh(d.path(), &["NVIDIA GeForce RTX 4070 Ti"]);
    let r = e.discover(&given(0.25)).unwrap();
    assert_eq!(e.state, RunState::Stopped, "looking starts nothing");
    let c = &r.coins[0];
    assert_eq!((c.coin.id, c.speed), ("PRL", discover::Known::Estimated));
    let (h, w) = (
        e.gpu_table.gpus["rtx 4070 ti"]["PRL"],
        e.gpu_table.watts["rtx 4070 ti"]["PRL"],
    );
    assert_eq!((c.hashrate, c.watts), (h, Some(w)));
    // coins × price × (1 - pool 1%) × (1 - miner 2%) × (1 - Erebor), each once.
    let gross = h * 86_400.0 * 30.0 * 1e-19 * 1e-5;
    let kept = 0.99 * 0.98 * (1.0 - e.devfee.status().percent / 100.0);
    assert!((c.gross_btc / gross - 1.0).abs() < 1e-9);
    assert!((c.btc / (gross * kept) - 1.0).abs() < 1e-9);
    let value = c.btc * 50_000.0;
    let cost = w / 1000.0 * 24.0 * 30.0 * 0.25;
    assert!((c.value.unwrap() / value - 1.0).abs() < 1e-9);
    assert!((c.energy_cost.unwrap() - cost).abs() < 1e-9);
    assert!((c.net.unwrap() - (value - cost)).abs() < 1e-9);
    // At the break-even price nothing is left; above it, a loss is shown as one.
    let even = c.break_even.unwrap();
    assert!(
        e.discover(&given(even)).unwrap().coins[0]
            .net
            .unwrap()
            .abs()
            < 1e-9
    );
    let loses = e.discover(&given(even + 0.1)).unwrap();
    assert!(loses.coins.iter().all(|c| c.net.unwrap() < 0.0));
    // Half the hours, half of everything; the break-even stays.
    let half = e
        .discover(&Assumptions {
            hours_per_day: Some(12.0),
            ..given(0.25)
        })
        .unwrap();
    assert!((half.coins[0].net.unwrap() * 2.0 - c.net.unwrap()).abs() < 1e-9);
    assert!((half.coins[0].break_even.unwrap() - even).abs() < 1e-9);
    // The rest of the computer costs too.
    let whole = e
        .discover(&Assumptions {
            other_watts: Some(100.0),
            ..given(0.25)
        })
        .unwrap();
    assert_eq!(whole.coins[0].watts, Some(w + 100.0));
}

#[test]
fn a_whole_computer_reading_counts_the_rest_once() {
    let d = tempfile::tempdir().unwrap();
    let mut e = fresh(d.path(), &[]);
    e.market.coins = vec![market("XMR", 1e-14)];
    e.hashrates.insert("XMR".into(), 3000.0);
    e.watts.insert("XMR".into(), 28.0);
    e.config.energy.other_watts = 40.0;
    let r = e.discover(&given(0.25)).unwrap();
    assert_eq!((r.coins[0].watts, r.whole_computer), (Some(68.0), false));
    // A MacBook reads the whole computer: nothing to add.
    e.live.power_whole = true;
    let r = e.discover(&given(0.25)).unwrap();
    assert_eq!((r.coins[0].watts, r.whole_computer), (Some(28.0), true));
    assert_eq!(e.paid_watts(xmr(), None), Some((28.0, true)));
    // The price moves what is left.
    assert!(e.discover(&given(0.5)).unwrap().coins[0].net < r.coins[0].net);
}

#[test]
fn what_nobody_knows_is_never_a_zero() {
    let d = tempfile::tempdir().unwrap();
    let mut e = fresh(d.path(), &["NVIDIA GeForce RTX 4070 Ti"]);
    // No price for electricity: no net, not a free one.
    let r = e.discover(&Assumptions::default()).unwrap();
    assert_eq!((r.price_per_kwh, r.coins[0].net), (None, None));
    assert!(r.coins[0].value.is_some());
    // An unknown draw: no cost, no net.
    e.estimated_watts.clear();
    let r = e.discover(&given(0.25)).unwrap();
    assert_eq!((r.coins[0].watts, r.coins[0].net), (None, None));
    // A price of zero is a price.
    e.set_gpu_table(&coins::bundled_gpu_table());
    let r = e.discover(&given(0.0)).unwrap();
    assert_eq!(r.coins[0].net, r.coins[0].value);
    // No exchange rate for that currency: the BTC stands, the money doesn't.
    let r = e
        .discover(&Assumptions {
            currency: Some("JPY".into()),
            ..given(30.0)
        })
        .unwrap();
    assert!(r.coins[0].btc > 0.0 && r.coins[0].value.is_none() && r.coins[0].net.is_none());
    assert!(e.discover(&given(f64::NAN)).is_err());
    assert!(e.discover(&given(-1.0)).is_err());
    let odd = Assumptions {
        currency: Some("XXX".into()),
        ..given(1.0)
    };
    assert!(e.discover(&odd).is_err());
}

#[test]
fn it_says_why_there_is_no_estimate() {
    let why = |cards: &[&str], set: &dyn Fn(&mut Engine)| {
        let d = tempfile::tempdir().unwrap();
        let mut e = fresh(d.path(), cards);
        set(&mut e);
        let r = e.discover(&given(0.2)).unwrap();
        assert_eq!(r.coins.is_empty(), r.missing.is_some());
        r.missing
    };
    let known = ["NVIDIA GeForce RTX 4070 Ti"];
    assert_eq!(why(&known, &|_| {}), None);
    assert_eq!(
        why(&["NVIDIA GeForce RTX 9999"], &|_| {}),
        Some("unknown_gpu")
    );
    // Known, and WhatToMine lists no speed on any of our coins.
    assert_eq!(
        why(&["AMD Radeon RX 580"], &|_| {}),
        Some("unsupported_gpu")
    );
    assert_eq!(
        why(&known, &|e| e.market.coins.clear()),
        Some("loading"),
        "not asked yet"
    );
    assert_eq!(
        why(&known, &|e| {
            e.market.coins.clear();
            e.market.error = Some("coins: x".into());
        }),
        Some("offline")
    );
    // A processor only: nothing to say before the test, everything after.
    let cpu = |e: &mut Engine| {
        e.market.coins = vec![market("XMR", 1e-12)];
        e.config.miner.path = Some("/mock/xmrig".into());
    };
    assert_eq!(why(&[], &cpu), Some("not_measured"));
    let tested = |e: &mut Engine| {
        cpu(e);
        e.config.benchmark = Some(crate::config::BenchmarkResult {
            hashrate: 5000.0,
            threads_percent: 50,
            duration_secs: 90,
            at: 1,
            miner_version: None,
        });
    };
    assert_eq!(why(&[], &tested), None);
}

#[test]
fn several_cards_add_up_and_the_unknown_one_is_named() {
    let d = tempfile::tempdir().unwrap();
    let one = "NVIDIA GeForce RTX 4070 Ti";
    let mut e = fresh(d.path(), &[one, one, "NVIDIA GeForce RTX 9999"]);
    let r = e.discover(&given(0.2)).unwrap();
    let w = e.gpu_table.watts["rtx 4070 ti"]["PRL"];
    let prl = r.coins.iter().find(|c| c.coin.id == "PRL").unwrap();
    assert_eq!(prl.watts, Some(w * 2.0));
    let counted: Vec<bool> = r.cards.iter().map(|c| c.counted).collect();
    assert_eq!(counted, [true, true, false]);
    // Once mined, what was measured takes the place of the table.
    e.hashrates.insert("PRL".into(), 2e14);
    e.watts.insert("PRL".into(), 333.0);
    let r = e.discover(&given(0.2)).unwrap();
    let prl = r.coins.iter().find(|c| c.coin.id == "PRL").unwrap();
    assert_eq!(
        (prl.hashrate, prl.watts, prl.speed, prl.draw),
        (
            2e14,
            Some(333.0),
            discover::Known::Measured,
            Some(discover::Known::Measured)
        )
    );
}

#[test]
fn a_failed_refresh_never_makes_old_prices_look_new() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let fail = |e: &mut Engine| {
        e.set_market(Err("x".into()), Err("x".into()), Err("offline".into()));
    };
    assert!(e.market_due());
    fail(&mut e);
    assert_eq!(e.market.updated, None);
    e.set_market(
        Err("x".into()),
        Err("x".into()),
        Ok((vec![market("PRL", 1e-19)], Some(BtcPrice::new(1.0, 1.0)))),
    );
    let hour_ago = now_unix() - 7200;
    e.market.updated = Some(hour_ago);
    fail(&mut e);
    assert_eq!(e.market.updated, Some(hour_ago));
    assert!(e.market.error.is_some() && !e.market.coins.is_empty());
    assert!(e.discover(&given(0.2)).unwrap().market_stale);
}

#[test]
fn past_costs_follow_the_bills_currency() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut btc = BtcPrice::new(50_000.0, 60_000.0);
    btc.rates.insert("JPY".into(), 9_000_000.0);
    let sample = Sample {
        ts: now_unix() - 10,
        secs: 3600.0,
        hashrate: Some(1.0),
        target: Target::User,
        accepted: 0,
        rejected: 0,
        xmr_per_hash: None,
        power_w: Some(1000.0),
        power_measured: true,
        temp_c: None,
        coin: "PRL".into(),
        btc_per_hash: Some(1e-9),
        price_kwh: Some(0.2),
        dest: None,
    };
    e.store.insert_sample(&sample).unwrap();
    let mut c = e.config().clone();
    c.energy.currency = "JPY".into();
    // No rate: refused, rather than a history in two currencies.
    assert_eq!(e.update_config(c.clone()), Err("rates_unavailable".into()));
    assert_eq!(e.config.energy.currency, "EUR");
    e.market.btc = Some(btc);
    e.update_config(c).unwrap();
    let cost = e.status().earnings_24h.energy_cost.unwrap();
    assert!((cost - 0.2 * 180.0).abs() < 1e-6, "{cost}");
    assert_eq!(e.btc_price(), Some(9_000_000.0));
}

#[test]
fn a_dynamic_tariff_is_paid_in_the_bills_currency() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.energy.currency = "SEK".into();
    c.energy.price_per_kwh = Some(2.0);
    c.energy.dynamic.enabled = true;
    c.energy.dynamic.surcharge = 0.5;
    e.update_config(c).unwrap();
    e.set_spot(Ok(vec![(now_unix() - 60, 0.1)]));
    assert_eq!(
        e.energy_price(),
        Some(2.0),
        "no exchange rate: the bill's price"
    );
    let mut btc = BtcPrice::new(50_000.0, 60_000.0);
    btc.rates.insert("SEK".into(), 550_000.0);
    e.market.btc = Some(btc);
    assert!((e.energy_price().unwrap() - 1.6).abs() < 1e-9);
}

#[test]
fn italian_settings_become_english() {
    let d = tempfile::tempdir().unwrap();
    std::fs::write(
        d.path().join("config.json"),
        r#"{"version":3,"language":"it","energy":{"currency":"USD","pricePerKwh":0.3}}"#,
    )
    .unwrap();
    let c = AppConfig::load(&d.path().join("config.json"));
    assert_eq!(
        (c.language.as_str(), c.energy.currency.as_str()),
        ("en", "USD")
    );
    assert_eq!(c.energy.price_per_kwh, Some(0.3));
    c.validate().unwrap();
}

// ---------- the next payout ----------

const PAID_BTC: &str = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

/// An hour of work ending `ago` seconds ago, worth `btc`, paid where the settings say.
fn mined(e: &Engine, coin: &str, ago: i64, btc: f64, coins: f64) {
    let c = coins::find(coin).unwrap();
    let dest = e.route(c).map(|r| e.store.dest_id(&r.key).unwrap());
    let s = Sample {
        ts: now_unix() - ago,
        secs: 3600.0,
        hashrate: Some(1.0),
        target: Target::User,
        accepted: 0,
        rejected: 0,
        xmr_per_hash: Some(coins / 3600.0),
        power_w: None,
        power_measured: false,
        temp_c: None,
        coin: coin.into(),
        btc_per_hash: Some(btc / 3600.0),
        price_kwh: None,
        dest,
    };
    e.store.insert_sample(&s).unwrap();
}

fn reading(balance: f64) -> crate::payouts::Reading {
    crate::payouts::Reading {
        at: now_unix(),
        balance,
        threshold: Some(0.00075),
        ..Default::default()
    }
}

#[test]
fn without_a_pool_balance_the_estimate_is_what_was_mined_here() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false); // a Kryptex account: no public balance
    let p = &e.payouts()[0];
    assert_eq!(
        (p.balance, p.estimate),
        (None, None),
        "nothing known, nothing shown"
    );
    mined(&e, "PRL", 3 * 86_400, 0.0001, 1.0);
    let p = e.payouts().remove(0);
    assert_eq!(p.balance, None, "never passed off as the account's balance");
    assert!((p.estimate.unwrap() - 0.0001).abs() < 1e-12);
    assert!((p.per_day.unwrap() - 0.0001 / 3.0).abs() < 1e-9);
    let g = p.progress.unwrap();
    assert!((g.percent - 40.0).abs() < 1e-6 && (g.remaining - 0.00015).abs() < 1e-12);
    assert!((g.eta_days.unwrap() - 4.5).abs() < 0.01);
}

#[test]
fn a_new_wallet_starts_its_own_count() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    mined(&e, "PRL", 7200, 0.0001, 1.0);
    let mut c = e.config().clone();
    c.wallet = PAID_BTC.into();
    e.update_config(c.clone()).unwrap();
    mined(&e, "PRL", 60, 0.00003, 1.0);
    let p = e.payouts();
    assert_eq!(p[0].route.provider, "unmineable");
    assert!((p[0].estimate.unwrap() - 0.00003).abs() < 1e-12);
    assert_eq!(
        p.len(),
        1,
        "the old one was never looked at: nothing to list"
    );
    // Paid in another coin: its own count again, in that coin.
    c.wallet = "DOGE:DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L".into();
    e.update_config(c).unwrap();
    mined(&e, "PRL", 30, 0.00002, 1.0);
    assert_eq!(e.payouts()[0].estimate, None, "no price for DOGE yet");
    let mut btc = BtcPrice::new(50_000.0, 60_000.0);
    btc.payouts.insert("DOGE".into(), 2e-6);
    e.market.btc = Some(btc);
    let p = e.payouts().remove(0);
    assert!((p.estimate.unwrap() - 10.0).abs() < 1e-9);
    assert!((p.price.unwrap() - 0.1).abs() < 1e-9);
}

#[test]
fn a_pool_balance_is_never_added_to_what_was_mined_here() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet = PAID_BTC.into();
    e.update_config(c).unwrap();
    mined(&e, "PRL", 60, 0.0001, 1.0);
    let r = e.payouts_due().remove(0);
    e.set_payout(r.clone(), Ok(reading(0.0005)));
    let p = e.payouts().remove(0);
    assert_eq!((p.balance, p.estimate), (Some(0.0005), None));
    assert!((p.progress.unwrap().remaining - 0.00025).abs() < 1e-12);
    assert!(e.payouts_due().is_empty(), "asked a moment ago");
    // The pool doesn't answer: the last known balance, said to be that.
    e.set_payout(r.clone(), Err("timeout".into()));
    let p = e.payouts().remove(0);
    assert_eq!(
        (p.balance, p.error.as_deref()),
        (Some(0.0005), Some("timeout"))
    );
    // The pool raises its minimum: further away.
    let mut higher = reading(0.0005);
    higher.threshold = Some(0.001);
    e.set_payout(r, Ok(higher));
    assert!((e.payouts()[0].progress.unwrap().percent - 50.0).abs() < 1e-9);
}

#[test]
fn reaching_the_minimum_and_being_paid_are_two_things() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet = PAID_BTC.into();
    e.update_config(c).unwrap();
    let r = e.payouts_due().remove(0);
    let look = |e: &mut Engine, x: crate::payouts::Reading| {
        e.set_payout(r.clone(), Ok(x));
        e.check_payouts();
    };
    look(&mut e, reading(0.0001));
    assert_eq!(said(&e, "payout_reached"), 0);
    look(&mut e, reading(0.0008));
    look(&mut e, reading(0.0009));
    assert_eq!(
        (said(&e, "payout_reached"), said(&e, "payout_sent")),
        (1, 0)
    );
    let mut paid = reading(0.0);
    paid.payments = vec![crate::payouts::Payment {
        ts: now_unix() + 5,
        amount: 0.0009,
        tx: Some("ab".into()),
    }];
    look(&mut e, paid.clone());
    look(&mut e, paid);
    assert_eq!(
        (said(&e, "payout_reached"), said(&e, "payout_sent")),
        (1, 1)
    );
}

#[test]
fn a_coins_own_wallet_is_a_payout_of_its_own() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    let addr = format!("prl1p{}", "q".repeat(58));
    c.coin_wallets.insert("PRL".into(), addr);
    c.coin_pools.insert(
        "PRL".into(),
        crate::config::CoinPoolChoice {
            pool: "herominers".into(),
            ..Default::default()
        },
    );
    e.update_config(c).unwrap();
    e.market.coins = vec![market("PRL", 1e-19)];
    mined(&e, "PRL", 60, 0.0001, 0.5);
    let p = e.payouts();
    let own = p.iter().find(|p| p.route.currency == "PRL").unwrap();
    // Coins after the pool's 1% and the miner's 2%, against the pool's minimum of 1.
    assert!((own.estimate.unwrap() - 0.5 * 0.99 * 0.98).abs() < 1e-9);
    assert!(p.iter().any(|p| p.route.provider == "kryptex"));
    assert!(own.progress.is_some());
}

#[test]
fn demo_mode_asks_no_pool() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), true);
    let mut c = e.config().clone();
    c.wallet = String::new();
    e.update_config(c).unwrap();
    assert!(e.payouts_due().is_empty());
    let p = e.payouts();
    assert!(p[0].simulated && p[0].balance.is_none());
}

#[test]
fn what_the_pool_credits_replaces_the_calculation() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mut c = e.config().clone();
    c.wallet = PAID_BTC.into();
    e.update_config(c).unwrap();
    let r = e.payouts_due().remove(0);
    // The last look was before the work of `ago` seconds ago, `gap` seconds back.
    let since = |e: &Engine, ago: i64, gap: i64| {
        let mut b = e.book();
        let s = b.get_mut(&r.key).unwrap().settled.as_mut().unwrap();
        s.at = now_unix() - ago - 5;
        s.seen -= gap;
        e.save_book(&b);
    };
    let look = |e: &mut Engine, earned: f64, work: (f64, f64)| {
        let mut x = reading(0.0);
        (x.earned, x.work) = (Some(earned), Some(work));
        e.set_payout(r.clone(), Ok(x));
        let t = e.store.totals(0, i64::MAX).unwrap();
        (t.user_btc, t.confirmed_btc)
    };
    let is = |got: (f64, f64), want: (f64, f64)| {
        assert!(
            (got.0 - want.0).abs() < 1e-12 && (got.1 - want.1).abs() < 1e-12,
            "{got:?} != {want:?}"
        );
    };
    // Mined before the first look: how much of the balance it is, nobody knows.
    mined(&e, "PRL", 7200, 0.0001, 1.0);
    is(look(&mut e, 0.5, (10.0, 10.0)), (0.0001, 0.0));
    since(&e, 60, 3600);
    mined(&e, "PRL", 60, 0.0001, 1.0);
    is(look(&mut e, 0.5, (10.0, 10.0)), (0.0002, 0.0)); // nothing credited yet
    is(look(&mut e, 0.50008, (10.0, 10.0)), (0.00018, 0.00008));
    assert!((e.store.coin_totals(0, i64::MAX).unwrap()[0].confirmed - 0.8).abs() < 1e-9);
    // Paid: gone from the balance, not listed yet. Nothing is lost, nor counted twice.
    since(&e, 50, 3600);
    mined(&e, "PRL", 50, 0.0001, 1.0);
    is(look(&mut e, 0.1, (10.0, 10.0)), (0.00028, 0.00008));
    is(look(&mut e, 0.50020, (10.0, 10.0)), (0.0003, 0.0002));
    // Another computer on the same wallet did three quarters of it.
    since(&e, 40, 3600);
    mined(&e, "PRL", 40, 0.0001, 1.0);
    is(look(&mut e, 0.50060, (10.0, 40.0)), (0.0004, 0.0003));
    // Off for long on a shared wallet: whose it is can't be told, the calculation stays.
    since(&e, 30, 3 * 3600);
    mined(&e, "PRL", 30, 0.0001, 1.0);
    is(look(&mut e, 0.60, (10.0, 40.0)), (0.0005, 0.0003));
    // And from there it goes on.
    since(&e, 20, 3600);
    mined(&e, "PRL", 20, 0.0001, 1.0);
    is(look(&mut e, 0.60012, (10.0, 10.0)), (0.00062, 0.00042));
}

#[test]
fn a_kryptex_account_counts_the_work_the_pool_measured() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let r = e.route(e.coin).unwrap();
    assert_eq!((r.provider.as_str(), &r.coin), ("kryptex", &None));
    assert!(e.measure_due().is_none(), "not mining");
    let totals = |e: &Engine| {
        let t = e.store.totals(0, i64::MAX).unwrap();
        (t.user_btc, t.measured_btc, t.confirmed_btc)
    };
    // An hour of work by the miner's own count (1 H/s), of which the pool saw 95%.
    mined(&e, "PRL", 60, 0.0001, 1.0);
    e.set_measured(&r.key, Err("timeout".into()));
    assert_eq!(totals(&e).1, 0.0, "no answer: the calculation stays");
    e.measured_to = 0;
    e.set_measured(&r.key, Ok(0.95));
    let t = totals(&e);
    assert!(
        (t.0 - 0.000095).abs() < 1e-12 && t.1 == t.0 && t.2 == 0.0,
        "{t:?}"
    );
    // Once only, and never by a figure that can't be this computer's.
    e.measured_to = 0;
    e.set_measured(&r.key, Ok(0.5));
    mined(&e, "PRL", 30, 0.0001, 1.0);
    e.measured_to = 0;
    e.set_measured(&r.key, Ok(50.0));
    assert!((totals(&e).0 - 0.000195).abs() < 1e-12);
}

#[test]
fn p2pool_payments_are_what_was_mined_once_they_may_be_read() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let xmr = coins::find("XMR").unwrap();
    let addr = "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A";
    let mut c = e.config().clone();
    c.coin_wallets.insert("XMR".into(), addr.into());
    let mut choice = crate::config::CoinPoolChoice {
        pool: "p2pool".into(),
        ..Default::default()
    };
    c.coin_pools.insert("XMR".into(), choice.clone());
    e.update_config(c.clone()).unwrap();
    assert_eq!(e.route(xmr), None, "nobody is asked without a yes");
    choice.observer = true;
    c.coin_pools.insert("XMR".into(), choice);
    e.update_config(c).unwrap();
    let r = e.route(xmr).unwrap();
    let paid = |list: &[(i64, f64)]| crate::payouts::Reading {
        at: now_unix(),
        payments: list
            .iter()
            .map(|&(ts, amount)| crate::payouts::Payment {
                ts,
                amount,
                tx: None,
            })
            .collect(),
        ..Default::default()
    };
    let now = now_unix();
    e.set_payout(r.clone(), Ok(paid(&[(now - 9000, 0.5)])));
    let mut b = e.book();
    b.get_mut(&r.key).unwrap().settled.as_mut().unwrap().at = now - 3600;
    e.save_book(&b);
    mined(&e, "XMR", 60, 0.0001, 0.02);
    let list = [(now - 30, 0.004), (now - 300, 0.006), (now - 9000, 0.5)];
    e.set_payout(r.clone(), Ok(paid(&list)));
    e.set_payout(r.clone(), Ok(paid(&list)));
    let got = e.store.coin_totals(0, i64::MAX).unwrap().remove(0);
    let net = e.credited(&r, (0.0, got.confirmed)).unwrap();
    assert!((net - 0.01).abs() < 1e-12, "the two new ones, once: {net}");
    assert!(e.payouts().iter().all(|p| p.route.provider != "p2pool"));
    assert_eq!(said(&e, "payout_sent"), 0);
}

#[test]
fn a_coin_no_main_payout_takes_needs_its_own_wallet() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    (e.has_gpu, e.gpu_platform) = (true, true);
    e.config.wallet = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh".into();
    let dcr = coins::find("DCR").unwrap();
    assert_eq!(e.coin_blocker(dcr), Some("own_wallet_required"));
    let mut c = e.config.clone();
    c.coin = "DCR".into();
    assert_eq!(c.validate(), Err("own_wallet_required".into()));

    let address = "DsgtH6CdzrKGbhMzeFKTrRfrBCYvM9WaENP";
    c.coin_wallets.insert("DCR".into(), address.into());
    assert_eq!(c.validate(), Ok(()));
    e.config = c;
    e.coin = dcr;
    assert_eq!(e.coin_blocker(dcr), None);
    // Nowhere to pay Erebor's share: none is taken.
    assert!(e.project_target(dcr).is_none());
    assert_eq!(e.fee_on(dcr), 0.0);
    let t = e.pool_target(Target::User);
    assert_eq!(t.url, "dcr.suprnova.cc:9333");
    assert!(t.user.starts_with(&format!("{address}.")));
    let r = e.route(dcr).unwrap();
    assert_eq!(
        (r.provider.as_str(), r.threshold),
        ("suprnova", Some(0.001))
    );
}

/// Outside its hours (they start in two hours), unused for long enough, able to hibernate.
fn off_hours(e: &mut Engine) {
    use chrono::{Local, Timelike};
    let now = Local::now();
    let m = (now.hour() * 60 + now.minute()) as u16;
    e.config.schedule = crate::config::Schedule {
        enabled: true,
        start_minute: (m + 120) % 1440,
        end_minute: (m + 180) % 1440,
        days: [true; 7],
        hibernate: true,
    };
    e.idle_source = || Some(3600);
    e.sleep.blocker = || None;
    e.sleep.run = |_| Ok(());
    if let Some(t) = Instant::now().checked_sub(Duration::from_secs(700)) {
        e.sleep.awake_since = t;
    }
}

#[test]
fn hibernates_outside_its_hours_only_when_unused() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    off_hours(&mut e);
    e.idle_source = || Some(5); // someone is at it
    e.tick();
    assert_eq!(e.status().hibernate_in_secs, None);
    off_hours(&mut e);
    e.sleep.awake_since = Instant::now(); // just woken by hand
    e.tick();
    assert_eq!(e.status().hibernate_in_secs, None);

    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    off_hours(&mut e);
    e.tick();
    assert!(e.status().hibernate_in_secs.is_some_and(|s| s > 50));
    assert!(e.alerts.iter().any(|a| a.code == "hibernating_soon"));
    // Cancelled: not again until the hours come round.
    e.cancel_hibernate();
    e.tick();
    assert_eq!(e.status().hibernate_in_secs, None);
}

#[test]
fn mining_started_by_hand_outside_its_hours_keeps_it_on() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    off_hours(&mut e);
    e.start(false).unwrap();
    e.tick();
    assert_eq!(e.status().hibernate_in_secs, None);
}

#[test]
fn asked_to_hibernate_it_stops_mining_and_goes_on_after_waking() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    e.sleep.blocker = || Some("hibernate_no_swap");
    assert_eq!(e.hibernate_now(), Err("hibernate_no_swap".into()));
    e.sleep.blocker = || None;
    e.sleep.run = |wake| {
        assert_eq!(wake, None);
        Ok(())
    };
    e.start(false).unwrap();
    e.hibernate_now().unwrap();
    assert!(e.status().hibernate_in_secs.is_some());
    e.fall_asleep();
    assert_eq!(e.status().state, RunState::Stopped);
    assert_eq!(e.status().hibernate_in_secs, Some(0));
    e.tick(); // still going off: nothing starts
    assert_eq!(e.status().state, RunState::Stopped);
    // Hours later by the clock.
    e.sleep.wall -= 7200;
    e.tick();
    // The network isn't back yet: it waits a little.
    assert_eq!(e.status().state, RunState::Stopped);
    assert_eq!(e.status().hibernate_in_secs, None);
    e.sleep.woke = Instant::now().checked_sub(Duration::from_secs(16));
    assert!(e.sleep.woke.is_some());
    e.tick();
    assert_eq!(e.status().state, RunState::Running);
    assert_eq!(e.status().hibernate_in_secs, None);
    assert_eq!(s.starts.load(Ordering::SeqCst), 2);
}

#[test]
fn a_computer_that_did_not_hibernate_says_so_and_mines_again() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    e.sleep.run = |_| Err("no".into());
    e.start(false).unwrap();
    e.fall_asleep();
    if let Some(t) = Instant::now().checked_sub(Duration::from_secs(200)) {
        e.sleep.sent = Some(t);
        e.tick();
        assert_eq!(e.status().state, RunState::Running);
        assert!(e.alerts.iter().any(|a| a.code == "hibernate_failed"));
    }
}

#[test]
fn the_hours_end_mining_that_was_started_before_or_by_hand() {
    use chrono::{Local, Timelike};
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let now = Local::now();
    let m = (now.hour() * 60 + now.minute()) as u16;
    let hours = |from: u16, to: u16| crate::config::Schedule {
        enabled: true,
        start_minute: (m + from) % 1440,
        end_minute: (m + to) % 1440,
        ..Default::default()
    };
    // Started with the computer, then the hours are set: outside them it stops.
    e.start(false).unwrap();
    let mut c = e.config().clone();
    c.schedule = hours(120, 180);
    c.start_on_launch = true;
    e.update_config(c).unwrap();
    e.tick();
    assert_eq!(e.state, RunState::Stopped);
    assert!(!e.starts_on_launch());
    // By hand outside them: it goes on.
    e.start(false).unwrap();
    e.tick();
    assert_eq!(e.state, RunState::Running);
    e.stop("user");
    // By hand during them: it stops when they end.
    e.config.schedule = hours(1380, 60);
    e.start(false).unwrap();
    e.tick();
    assert_eq!(e.state, RunState::Running);
    e.config.schedule = hours(120, 180);
    e.tick();
    assert_eq!(e.state, RunState::Stopped);
}

#[test]
fn usage_counts_a_computer_once_and_sends_nothing_about_who() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, _) = engine(d.path(), false);
    let mine = |e: &Engine, ts: i64, target: Target| {
        let s = Sample {
            ts,
            secs: 10.0,
            hashrate: Some(1000.0),
            target,
            accepted: 0,
            rejected: 0,
            xmr_per_hash: None,
            power_w: None,
            power_measured: false,
            temp_c: None,
            coin: "PRL".into(),
            btc_per_hash: Some(1e-12),
            price_kwh: None,
            dest: None,
        };
        e.store.insert_sample(&s).unwrap();
    };
    let noon = 1_798_718_400; // 2026-12-31 12:00 UTC
    mine(&e, noon - 100, Target::User);
    // The first one: what was mined before it stays here.
    let (r, sent) = e.usage_report(None, noon).unwrap();
    assert!(r.install && r.day && r.month && !r.mined_day && r.mined.is_empty());
    assert!(e.usage_report(Some(&sent), noon + 899).is_none());
    // Then only what is new, and no flag twice in a day.
    mine(&e, noon + 10, Target::User);
    mine(&e, noon + 20, Target::Project);
    let (r, sent) = e.usage_report(Some(&sent), noon + 900).unwrap();
    assert!(!r.install && !r.day && !r.month && r.mined_day);
    assert_eq!((r.mined[0].secs, r.mined[0].fee_secs), (10.0, 10.0));
    let json = serde_json::to_string(&r).unwrap();
    let id = e.project_worker.clone();
    for secret in [KRX, &id, &crate::rpc::hostname()] {
        assert!(!json.contains(secret), "{json}");
    }
    let (r, sent) = e.usage_report(Some(&sent), noon + 1800).unwrap();
    assert!(!r.mined_day && r.mined.is_empty());
    // The next day (here also the next month) counts again; a clock set back still reports.
    let (r, _) = e.usage_report(Some(&sent), noon + 86_400).unwrap();
    assert!(!r.install && r.day && r.month);
    assert!(e.usage_report(Some(&sent), noon - 86_400).is_some());
    // A card says what it measured, once every reading is of the coin it mines.
    e.live.gpus = vec![crate::hardware::GpuLive {
        name: "GeForce RTX 4070".into(),
        vendor: "NVIDIA".into(),
        ..Default::default()
    }];
    for (hash, power) in [(Some(10e6), 100.0), (Some(20e6), 120.0), (None, 10.0)] {
        e.keep_reading();
        e.readings.back_mut().unwrap().gpus = vec![GpuSample {
            util: None,
            temp: None,
            power: Some(power),
            hash,
        }];
    }
    e.state = RunState::Running;
    e.coin = coins::find("PRL").unwrap();
    e.coin_since = Some(Instant::now());
    let card = |e: &Engine| e.usage_report(None, noon).unwrap().0.gpus[0].clone();
    assert_eq!((card(&e).hashrate, card(&e).coin), (None, None));
    e.coin_since = Instant::now().checked_sub(Duration::from_secs(300));
    assert_eq!(
        (card(&e).hashrate, card(&e).coin),
        (Some(15e6), Some("PRL"))
    );
    assert_eq!((card(&e).watts, card(&e).temp), (Some(110.0), None));
    e.config.demo_mode = true;
    assert!(e.usage_report(None, noon).is_none());
}

#[test]
fn a_new_miner_release_that_keeps_crashing_gives_way_to_erebors_own() {
    let d = tempfile::tempdir().unwrap();
    let (mut e, s) = engine(d.path(), false);
    let crash = |e: &mut Engine| {
        e.start(false).unwrap();
        e.restart_attempts = MAX_AUTO_RESTARTS;
        s.crash.store(true, Ordering::SeqCst);
        e.tick();
    };
    e.config.miner.verified = true;
    // Erebor's own version: nothing to go back to.
    let kind = e.coin.miner;
    let own = install::embedded(kind).version;
    e.config.miner_for_mut(kind).version = Some(own);
    crash(&mut e);
    assert!(!e.start_after_install);
    assert!(e.alerts.iter().any(|a| a.code == "restart_failed"));
    // A newer one: refused for good, and mining starts again on the other.
    e.alerts.clear();
    e.config.miner_for_mut(kind).version = Some("99.0.0".into());
    crash(&mut e);
    assert!(e.start_after_install && e.market_due());
    assert!(!e.alerts.iter().any(|a| a.code == "restart_failed"));
    let saved = std::fs::read_to_string(d.path().join("miners/releases.json")).unwrap();
    assert!(saved.contains("99.0.0"));
}
