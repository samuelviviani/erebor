use super::*;
use crate::engine::{self, Engine};
use crate::remote::server::{self, Server};
use crate::remote::RemoteConfig;
use std::time::Instant;

fn agent(dir: &Path, demo: bool) -> (Server, String) {
    std::fs::write(dir.join("config.json"), format!(r#"{{"demoMode":{demo}}}"#)).unwrap();
    let e = Engine::new(dir.into(), engine::default_factory()).unwrap();
    let cfg = RemoteConfig {
        enabled: true,
        listen: "127.0.0.1:0".into(),
        discovery: false,
        p2p: false,
    };
    let s = server::serve(Arc::new(Mutex::new(e)), &cfg).unwrap();
    let code = remote::start_pairing(dir).unwrap().code;
    (s, code)
}

fn controller(dir: &Path) -> Arc<Fleet> {
    std::fs::write(
        dir.join("config.json"),
        r#"{"demoMode":true,"onboardingCompleted":true}"#,
    )
    .unwrap();
    let e: crate::rpc::Shared = Arc::new(Mutex::new(
        Engine::new(dir.into(), engine::default_factory()).unwrap(),
    ));
    let local: LocalCall = Arc::new(move |c, a| crate::rpc::call(&e, c, a));
    Fleet::open(dir, Some(local)).unwrap()
}

#[test]
fn manages_agents_and_this_pc_together() {
    let (c, a1, a2, a3) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    let f = controller(c.path());
    let (s1, code1) = agent(a1.path(), true);
    let (s2, code2) = agent(a2.path(), true);
    let (gw, code3) = agent(a3.path(), true);

    let d1 = f.add_agent(&s1.addr.to_string(), &code1, None).unwrap();
    assert_eq!(d1.kind, DeviceKind::RemotePc);
    let d2 = f.add_agent(&s2.addr.to_string(), &code2, None).unwrap();
    let _g = f
        .add_agent(&gw.addr.to_string(), &code3, Some(DeviceKind::Server))
        .unwrap();
    assert_eq!(
        f.add_agent(&s1.addr.to_string(), &code1, None).err(),
        Some("pairing_not_active".into())
    );

    f.refresh_once();
    let rows = f.rows();
    assert_eq!(rows.len(), 4, "local + 3 agents");
    assert_eq!(rows[0].id, LOCAL_ID);
    assert!(rows.iter().all(|r| r.conn == Conn::Online), "{rows:#?}");
    assert!(rows.iter().all(|r| r.simulated), "demo agents are flagged");
    assert_eq!(
        f.licence(&rows)["devices"],
        0,
        "simulated devices don't count"
    );
    // Every desktop page command, on whichever computer is picked.
    let eng = |id: &str, cmd: &str| call(&f, "fleet_engine", &json!({"id": id, "cmd": cmd}));
    assert_eq!(eng(LOCAL_ID, "get_config").unwrap()["demoMode"], true);
    assert!(eng(&d1.id, "get_status").unwrap()["state"].is_string());
    assert_eq!(
        eng(&d1.id, "delete_all_data"),
        Err(json!("not_allowed_remotely"))
    );

    // Mining on a selection, verified per device.
    let res = f.mining(
        &f.select(&[d1.id.clone(), d2.id.clone()], false).unwrap(),
        "start",
    );
    assert!(res.iter().all(|r| r.state == "completed"), "{res:?}");
    assert_eq!(
        f.select(&["nope".into()], false).err(),
        Some("device_not_found:nope".into())
    );
    f.refresh_once();
    let rows = f.rows();
    assert_eq!(f.overview(&rows)["mining"], 2);
    // Hashrate is never summed across algorithms.
    let with = |algo: &str, h| {
        let mut r = rows[0].clone();
        (r.algo, r.hashrate) = (Some(algo.into()), Some(h));
        r
    };
    let mixed = [
        with("rx/0", 5_000.0),
        with("pearlhash", 1e14),
        with("rx/0", 1_000.0),
    ];
    let ov2 = f.overview(&mixed);
    let by: HashMap<&str, f64> = ov2["hashrate"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| (h["algo"].as_str().unwrap(), h["hashrate"].as_f64().unwrap()))
        .collect();
    assert_eq!((by["pearlhash"], by["rx/0"]), (1e14, 6_000.0), "{by:?}");

    // One device down: the others still answer, the failure is reported for it alone.
    f.check_alerts(&rows);
    drop(s2);
    std::thread::sleep(Duration::from_millis(300));
    let res = f.mining(&f.select(&[], true).unwrap(), "stop");
    let failed: Vec<&str> = res
        .iter()
        .filter(|r| r.state == "failed")
        .map(|r| r.id.as_str())
        .collect();
    assert_eq!(failed, [d2.id.as_str()]);
    f.refresh_once();
    // Silent for longer than a reconnect takes.
    f.set_live(&d2.id, |l| l.seen = 0);
    f.check_alerts(&f.rows());
    assert!(f
        .events(0, 100)
        .iter()
        .any(|e| e.code == "device_offline" && e.device_id.as_deref() == Some(d2.id.as_str())));

    // History and retention.
    f.sample(&f.rows());
    // The current minute is still filling: left out until it is whole.
    let h = f.history(None, 3600).unwrap();
    assert!(h["points"].as_array().unwrap().is_empty());
    f.db()
        .execute("UPDATE samples SET ts = ts - 120", [])
        .unwrap();
    let h = f.history(None, 3600).unwrap();
    assert!(!h["points"].as_array().unwrap().is_empty());
    f.compact().unwrap();

    // Past the retention it goes; with 0 it stays for good.
    let count = || {
        f.db()
            .query_row("SELECT COUNT(*) FROM samples", [], |r| r.get::<_, i64>(0))
            .unwrap()
    };
    let keep = |retention_days| {
        f.set_settings(&Settings {
            retention_days,
            ..f.settings()
        })
    };
    f.db()
        .execute("UPDATE samples SET ts = ts - 400 * 86400", [])
        .unwrap();
    keep(0).unwrap();
    f.compact().unwrap();
    assert!(count() > 0);
    keep(365).unwrap();
    f.compact().unwrap();
    assert_eq!(count(), 0);
    assert!(keep(-1).is_err());

    // Removing a device revokes this controller on the agent.
    f.remove(&d1.id).unwrap();
    assert!(remote::controllers(a1.path()).is_empty());
    assert_eq!(f.remove(LOCAL_ID).err(), Some("cannot_remove_local".into()));
}

#[test]
fn revoked_controller_shows_unauthorized() {
    let (c, a) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    let (s, code) = agent(a.path(), true);
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    remote::revoke(a.path(), &f.identity.fingerprint).unwrap();
    f.refresh_once();
    // This computer is listed only once it is set up for mining.
    assert!(f.rows().iter().any(|r| r.id == LOCAL_ID));
    let mut c: crate::config::AppConfig =
        serde_json::from_value(f.local_call("get_config", &Value::Null).unwrap()).unwrap();
    (c.demo_mode, c.onboarding_completed) = (false, false);
    f.local_call("update_config", &json!({"config": c}))
        .unwrap();
    f.refresh_once();
    assert!(!f.rows().iter().any(|r| r.id == LOCAL_ID));
    let r = f.rows().into_iter().find(|r| r.id == d.id).unwrap();
    assert_eq!(r.conn, Conn::Unauthorized);
    assert_eq!(r.actions.start.reason.as_deref(), Some("unauthorized"));
}

#[test]
fn migrations_are_versioned_and_reopen() {
    let d = tempfile::tempdir().unwrap();
    drop(Fleet::open(d.path(), None).unwrap());
    let f = Fleet::open(d.path(), None).unwrap();
    let v: i64 = f
        .db()
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(v as usize, MIGRATIONS.len());
}

#[test]
fn a_registry_with_asics_groups_and_profiles_opens_without_them() {
    let d = tempfile::tempdir().unwrap();
    {
        let c = Connection::open(d.path().join("controller.db")).unwrap();
        for sql in &MIGRATIONS[..3] {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "PRAGMA user_version = 3;
             INSERT INTO groups (id, name) VALUES (1, 'Hall A');
             INSERT INTO devices (id, kind, name, address, group_id, added_at) VALUES
                ('agent:rig', 'gpu_rig', 'rig', 'x', 1, 0), ('asic:1', 'asic', 's19', 'y', 1, 0);
             INSERT INTO device_tags VALUES ('agent:rig', 'gpu');
             INSERT INTO profiles (name, body) VALUES ('eco', '{}');
             INSERT INTO samples (device_id, ts, span) VALUES ('agent:rig', 1, 60), ('asic:1', 1, 60);",
        )
        .unwrap();
    }
    let f = Fleet::open(d.path(), None).unwrap();
    let devs = f.devices();
    assert_eq!(devs.len(), 1);
    assert_eq!(
        (devs[0].id.as_str(), devs[0].kind),
        ("agent:rig", DeviceKind::RemotePc),
        "a rig is a computer like the others now"
    );
    let n: i64 = f
        .db()
        .query_row("SELECT COUNT(*) FROM samples", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1, "the computer's history stays");
    // Still writable: a new device, a rename, a removal.
    f.insert(&DeviceRec {
        id: "agent:new".into(),
        ..devs[0].clone()
    })
    .unwrap();
    f.remove("agent:rig").unwrap();
    assert_eq!(f.devices()[0].id, "agent:new");
}

#[test]
fn a_computer_says_what_it_is() {
    let t = |os: &str, headless| crate::fleet::Telemetry {
        os: os.into(),
        headless,
        ..Default::default()
    };
    let kind = rows::kind_of;
    assert_eq!(kind(&t("Windows 11", false)), DeviceKind::RemotePc);
    assert_eq!(kind(&t("Debian 13", true)), DeviceKind::Server);
    assert_eq!(kind(&t("Windows Server 2025", false)), DeviceKind::Server);
    // What agents up to 1.0.1 call a computer with several cards.
    for old in ["gpu_rig", "cpu_rig"] {
        assert_eq!(
            serde_json::from_value::<DeviceKind>(json!(old)).unwrap(),
            DeviceKind::RemotePc
        );
    }
}

/// Scale check, run on demand: `cargo test -p erebor-core --release -- --ignored load --nocapture`.
/// 200 devices, then 500 devices' worth of samples.
#[test]
#[ignore]
fn load_many_devices() {
    let d = tempfile::tempdir().unwrap();
    let f = Fleet::open(d.path(), None).unwrap();
    let t = Instant::now();
    for i in 0..200 {
        f.insert(&DeviceRec {
            id: format!("agent:{i}"),
            kind: DeviceKind::RemotePc,
            name: format!("pc-{i}"),
            address: String::new(),
            fingerprint: None,
            added_at: 0,
            last_seen: None,
        })
        .unwrap();
    }
    let t_insert = t.elapsed();
    let t = Instant::now();
    let rows = f.rows();
    let ov = f.overview(&rows);
    let t_rows = t.elapsed();
    assert_eq!(ov["total"], 200);
    // 500 devices × 24 h of one-minute samples = 720 000 rows.
    let t = Instant::now();
    {
        let mut db = f.db();
        let tx = db.transaction().unwrap();
        for dev in 0..500 {
            let id = rows[dev % rows.len()].id.clone();
            for m in 0..1440i64 {
                tx.execute("INSERT INTO samples (device_id, ts, span, algo, hashrate, power_w, power_measured, temp_c, revenue_day, cost_day, currency, mining) VALUES (?1, ?2, 60, 'rx/0', 9.5e3, 150, 1, 70, 4.0, 2.0, 'EUR', 1)",
                    params![id, crate::now_unix() - 3 * 86_400 + m * 60 + dev as i64]).unwrap();
            }
        }
        tx.commit().unwrap();
    }
    let t_samples = t.elapsed();
    let t = Instant::now();
    let h = f.history(None, 30 * 86_400).unwrap();
    let t_hist = t.elapsed();
    let t = Instant::now();
    f.compact().unwrap();
    let t_compact = t.elapsed();
    let rows_after: i64 = f
        .db()
        .query_row("SELECT COUNT(*) FROM samples", [], |r| r.get(0))
        .unwrap();
    f.db().execute_batch("VACUUM").unwrap();
    let size: i64 = f
        .db()
        .query_row(
            "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
            [],
            |r| r.get(0),
        )
        .unwrap();
    println!("insert 200 devices {t_insert:?} · rows+overview {t_rows:?}");
    println!("720k samples {t_samples:?} · 30-day history {t_hist:?} ({} points) · compact {t_compact:?} → {rows_after} rows, {:.1} MB", h["points"].as_array().unwrap().len(), size as f64 / 1e6);
    assert!(rows_after < 720_000 / 10, "compaction to 15-minute rows");
}

#[test]
fn versions_compare_by_number() {
    assert!(newer("0.2.0", "0.1.9") && !newer("0.1.7", "0.1.7") && newer("0.1.10", "0.1.9"));
}

/// Add device with the code alone, as the app does: the code finds the agent (its pairing
/// endpoint), iroh ids are swapped, later calls reach it through its own p2p id with no
/// address anywhere. Strangers and mistyped codes get nothing. Loopback only: in tests
/// p2p has no relays and no DNS (`remote::p2p::builder`).
#[test]
fn pairs_by_code_alone_and_reaches_the_agent_without_an_address() {
    let (c, a, x) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    std::fs::write(a.path().join("config.json"), r#"{"demoMode":true}"#).unwrap();
    let e = Engine::new(a.path().into(), engine::default_factory()).unwrap();
    let cfg = RemoteConfig {
        enabled: true,
        listen: "127.0.0.1:0".into(),
        discovery: false,
        p2p: true,
    };
    let s = server::serve(Arc::new(Mutex::new(e)), &cfg).unwrap();
    let code = remote::start_pairing(a.path()).unwrap().code;
    let f = controller(c.path());

    let d = f.add_agent("", &code, None).unwrap();
    assert_eq!(d.address, "", "no address was ever typed or stored");
    assert_eq!(
        d.fingerprint.as_deref(),
        Some(s.ctx.identity.fingerprint.as_str())
    );
    let audit = remote::audit_tail(a.path(), 50);
    let paired = audit.iter().find(|e| e["cmd"] == "pair").unwrap();
    assert!(
        paired["peer"].as_str().unwrap().starts_with("p2p:"),
        "{paired}"
    );
    let mine = remote::p2p::id(c.path()).unwrap();
    assert!(remote::controllers(a.path()).iter().any(|t| t.p2p == mine));

    // A later call, on a new connection, through the agent's permanent id.
    let t = f.query(&d.id, "telemetry", &Value::Null).unwrap();
    assert!(t.is_object(), "{t}");

    // The same agent id from an installation it never paired with: closed before TLS.
    let theirs = remote::p2p::id(a.path()).unwrap();
    let stranger = Identity::load_or_create(x.path()).unwrap();
    let r = remote::p2p::dial(x.path(), &theirs)
        .and_then(|sock| Link::over(&stranger, sock, d.fingerprint.as_deref()));
    assert!(r.is_err());

    // A mistyped code reaches no agent, so it spends none of the 5 attempts.
    assert_eq!(
        client::pair_link(&stranger, x.path(), "", "ZZZZ-ZZZZ-ZZZZ", "x").err(),
        Some("pairing_not_found".into())
    );
}

/// The price (and temperature limit) set in a computer's own settings is the one its device
/// row shows and uses (its Home uses the same one).
#[test]
fn a_computers_price_comes_from_its_own_energy_settings() {
    let (c, a) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    let (s, code) = agent(a.path(), true);
    let mut cfg: Value =
        serde_json::from_str(&std::fs::read_to_string(a.path().join("config.json")).unwrap())
            .unwrap();
    cfg["energy"] = json!({"pricePerKwh": 0.25});
    cfg["safety"]["maxTempC"] = json!(70.0);
    cfg["alerts"] = json!({"hashrateDropPercent": 40.0});
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    f.computer(&d, "mining.config.set", &json!({ "config": cfg }))
        .unwrap();
    f.refresh_once();
    let r = f.rows().into_iter().find(|r| r.id == d.id).unwrap();
    assert_eq!(r.energy_price, Some(0.25));
    // Its temperature limit is its own too (alerts and colours use it).
    assert_eq!(r.max_temp_c, Some(70.0));
    assert_eq!(r.alerts.as_ref().unwrap().hashrate_drop_percent, 40.0);
}

#[test]
fn a_laptop_drives_a_home_servers_controller() {
    let (laptop, home, pc) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    // The home server: an agent that also runs the device controller.
    let (home_server, home_code) = agent(home.path(), true);
    let home_fleet = Fleet::open(home.path(), None).unwrap();
    let (pc_server, pc_code) = agent(pc.path(), true);
    home_fleet
        .add_agent(&pc_server.addr.to_string(), &pc_code, None)
        .unwrap();
    let hf = home_fleet.clone();
    server::provide_fleet(home.path(), Arc::new(move |c, a| call(&hf, c, a)));

    let f = controller(laptop.path());
    let box_ = f
        .add_agent(
            &home_server.addr.to_string(),
            &home_code,
            Some(DeviceKind::Server),
        )
        .unwrap();
    let ctl = |cmd: &str, args: Value| {
        call(
            &f,
            "fleet_controller",
            &json!({"id": box_.id, "cmd": cmd, "args": args}),
        )
    };
    let list = ctl("fleet_list", Value::Null).unwrap();
    // The server's computers, not the laptop's: its PC, and no row for the laptop.
    let devices = list["devices"].as_array().unwrap();
    assert!(
        devices.iter().any(|d| d["kind"] == "remote_pc"),
        "{devices:?}"
    );
    assert!(devices.iter().all(|d| d["id"] != LOCAL_ID));
    assert_eq!(
        ctl("get_config", Value::Null),
        Err(json!("not_allowed_remotely"))
    );
    // A computer with no controller says so.
    let (plain, plain_code) = agent(tempfile::tempdir().unwrap().keep().as_path(), true);
    let p = f
        .add_agent(&plain.addr.to_string(), &plain_code, None)
        .unwrap();
    assert_eq!(
        call(
            &f,
            "fleet_controller",
            &json!({"id": p.id, "cmd": "fleet_list"})
        ),
        Err(json!("no_controller"))
    );
}

#[test]
fn no_alert_for_what_someone_asked_for() {
    let (c, a1) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    let (s1, code) = agent(a1.path(), true);
    let pc = f.add_agent(&s1.addr.to_string(), &code, None).unwrap();
    f.sync_watchers(&f.devices());
    f.refresh_once();
    let t = Instant::now();
    let online = |f: &Fleet| f.rows().iter().all(|r| r.conn == Conn::Online);
    while !online(&f) && t.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(50));
    }
    f.check_alerts(&f.rows());

    // A computer whose agent stops (quit, shutdown).
    drop(s1);
    let t = Instant::now();
    let left = |f: &Fleet| {
        f.rows()
            .iter()
            .any(|r| r.error.as_deref() == Some(AGENT_LEFT))
    };
    while !left(&f) && t.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(50));
    }
    f.refresh_once();
    let rows = f.rows();
    let row = |id: &str| rows.iter().find(|r| r.id == id).unwrap();
    assert_eq!(row(&pc.id).conn, Conn::Offline);
    assert_eq!(
        row(&pc.id).error.as_deref(),
        Some(AGENT_LEFT),
        "said goodbye"
    );
    f.check_alerts(&rows);
    let codes: Vec<String> = f.events(0, 100).into_iter().map(|e| e.code).collect();
    assert!(!codes.contains(&"device_offline".to_string()), "{codes:?}");
    f.stop();
}

fn codes(f: &Fleet, id: &str) -> Vec<String> {
    f.events(0, 100)
        .into_iter()
        .filter(|e| e.device_id.as_deref() == Some(id))
        .map(|e| e.code)
        .collect()
}

#[test]
fn a_short_silence_is_not_an_outage_a_long_one_is_said_once() {
    let c = tempfile::tempdir().unwrap();
    let f = controller(c.path());
    let a = tempfile::tempdir().unwrap();
    let (s, code) = agent(a.path(), true);
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    f.refresh_once();
    let up = f.rows();
    assert!(up.iter().all(|r| r.conn == Conn::Online));
    let mut down = up.clone();
    for r in &mut down {
        r.conn = Conn::Offline;
    }
    f.check_alerts(&up);
    // A blip: gone and back within the grace, nothing to say either way.
    f.check_alerts(&down);
    f.check_alerts(&up);
    let said = codes(&f, &d.id);
    assert!(!said.contains(&"device_offline".into()), "{said:?}");
    assert!(!said.contains(&"device_reconnected".into()), "{said:?}");
    // Silent past the grace: an outage, said once however long it lasts.
    f.check_alerts(&down);
    f.set_live(&d.id, |l| l.seen -= OFFLINE_GRACE + 1);
    f.check_alerts(&down);
    f.check_alerts(&down);
    let n = codes(&f, &d.id)
        .iter()
        .filter(|c| *c == "device_offline")
        .count();
    assert_eq!(n, 1);
    // And its return is.
    f.check_alerts(&up);
    assert!(codes(&f, &d.id).contains(&"device_reconnected".into()));
    f.stop();
}

#[test]
fn a_lasting_problem_is_not_told_again_after_a_restart() {
    let c = tempfile::tempdir().unwrap();
    let a = tempfile::tempdir().unwrap();
    let (s, code) = agent(a.path(), true);
    let hot = |f: &Fleet, id: &str| {
        f.refresh_once();
        let mut rows = f.rows();
        for r in &mut rows {
            (r.temp_c, r.max_temp_c) = (Some(95.0), Some(85.0));
        }
        f.check_alerts(&rows);
        codes(f, id)
            .iter()
            .filter(|c| *c == "temperature_high")
            .count()
    };
    let f = controller(c.path());
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    assert_eq!(hot(&f, &d.id), 1);
    f.stop();
    drop(f);
    let f = controller(c.path());
    assert_eq!(hot(&f, &d.id), 1);
    f.stop();
}

#[test]
fn the_list_and_the_alerts_judge_a_device_the_same_way() {
    use super::history::issue;
    let c = tempfile::tempdir().unwrap();
    let f = controller(c.path());
    f.refresh_once();
    let mut r = f.rows().remove(0);
    (r.conn, r.mining, r.error, r.net_day) = (Conn::Online, Mining::Mining, None, Some(1.0));
    (r.temp_c, r.max_temp_c, r.accepted, r.rejected) = (None, Some(80.0), 0, 0);
    let code = |r: &DeviceRow| issue(r).map(|i| i.code);
    assert_eq!(code(&r), None, "missing readings judge nothing");
    // Temperature: below is fine, at the limit is hot (as `temperature_high`).
    r.temp_c = Some(79.9);
    assert_eq!(code(&r), None);
    r.temp_c = Some(80.0);
    assert_eq!(code(&r).as_deref(), Some("hot"));
    r.temp_c = Some(f32::NAN);
    assert_eq!(code(&r), None, "an invalid reading is not a reading");
    r.temp_c = None;
    // Rejected shares: exactly at the limit is not too many, above is (as `rejected_high`);
    // fewer than 20 shares say nothing.
    let limit = crate::config::Alerts::default().rejected_percent;
    let at = (limit / 100.0 * 1000.0).round() as u64;
    (r.accepted, r.rejected) = (1000 - at, at);
    assert_eq!(code(&r), None);
    (r.accepted, r.rejected) = (1000 - at - 10, at + 10);
    assert_eq!(code(&r).as_deref(), Some("rejected"));
    (r.accepted, r.rejected) = (0, 19);
    assert_eq!(code(&r), None);
    // Offline: a problem, unless it said goodbye on purpose.
    r.conn = Conn::Offline;
    assert_eq!(issue(&r).map(|i| i.level).as_deref(), Some("err"));
    r.error = Some(AGENT_LEFT.into());
    assert_eq!(code(&r), None);
    f.stop();
}

#[test]
fn polling_another_computer_reuses_one_checked_connection() {
    let (c, a) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    let (s, code) = agent(a.path(), true);
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    let port = || f.idle.lock().unwrap()[&d.id].port_for_test();
    f.engine(&d.id, "get_status", &Value::Null).unwrap();
    let first = port();
    for _ in 0..5 {
        f.engine(&d.id, "get_status", &Value::Null).unwrap();
        assert_eq!(port(), first, "the same connection");
    }
    // An agent that dropped it (restarted): noticed before use, a new one opened.
    f.idle
        .lock()
        .unwrap()
        .get_mut(&d.id)
        .unwrap()
        .close_for_test();
    f.engine(&d.id, "get_status", &Value::Null).unwrap();
    assert_ne!(port(), first);
    // Removed: its connection goes too.
    f.remove(&d.id).unwrap();
    assert!(f.idle.lock().unwrap().is_empty());
}

#[test]
fn a_hibernated_computer_is_not_a_problem_and_can_be_woken() {
    let d = tempfile::tempdir().unwrap();
    let f = controller(d.path());
    let id = "agent:pc";
    f.insert(&DeviceRec {
        id: id.into(),
        kind: DeviceKind::RemotePc,
        name: "pc".into(),
        address: "x".into(),
        fingerprint: None,
        added_at: 0,
        last_seen: None,
    })
    .unwrap();
    let row = || f.rows().into_iter().find(|r| r.id == id).unwrap();
    assert!(!row().actions.wake.supported);
    let mut t = crate::fleet::Telemetry {
        mac: Some("a4:bb:6d:00:12:ff".into()),
        ..Default::default()
    };
    f.update_from_telemetry(id, t.clone());
    assert!(!row().actions.wake.supported, "it is on");
    f.lost(id, "timeout");
    assert_eq!(row().error.as_deref(), Some("timeout"));
    assert!(row().actions.wake.supported);
    t.snapshot.hibernate_in_secs = Some(0);
    f.update_from_telemetry(id, t);
    f.lost(id, "timeout");
    f.lost(id, "unreachable");
    assert_eq!(row().error.as_deref(), Some(HIBERNATED));
    assert!(row().issue.is_none());
}
