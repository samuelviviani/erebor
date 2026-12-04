use super::*;
use crate::asic_sim::{SimAsic, SimKind};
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
        asics: vec![],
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
fn manages_agents_asics_and_this_pc_together() {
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

    let d1 = f
        .add_agent(&s1.addr.to_string(), &code1, Some(DeviceKind::GpuRig))
        .unwrap();
    assert_eq!(d1.kind, DeviceKind::GpuRig);
    let d2 = f.add_agent(&s2.addr.to_string(), &code2, None).unwrap();
    let g = f
        .add_agent(&gw.addr.to_string(), &code3, Some(DeviceKind::Server))
        .unwrap();
    assert_eq!(
        f.add_agent(&s1.addr.to_string(), &code1, None).err(),
        Some("pairing_not_active".into())
    );

    // ASICs: one direct, one through the gateway; the same ASIC can't be added twice.
    let direct = SimAsic::start(SimKind::Antminer { privileged: true }).unwrap();
    let behind = SimAsic::start(SimKind::Whatsminer).unwrap();
    let a = f.add_asic("127.0.0.1", direct.port, "s19", None).unwrap();
    assert_eq!(
        f.add_asic("127.0.0.1", direct.port, "again", Some(&g.id))
            .err(),
        Some("device_exists".into())
    );
    let w = f
        .add_asic("127.0.0.1", behind.port, "", Some(&g.id))
        .unwrap();
    assert!(w.name.contains("M30S+"), "{}", w.name);
    assert_eq!(
        f.add_asic("8.8.8.8", 4028, "x", None).err(),
        Some("asic_address_not_private".into())
    );

    f.refresh_once();
    let rows = f.rows();
    assert_eq!(rows.len(), 6, "local + 3 agents + 2 ASICs");
    assert_eq!(rows[0].id, LOCAL_ID);
    assert!(rows.iter().all(|r| r.conn == Conn::Online), "{rows:#?}");
    assert!(
        rows.iter().all(|r| r.simulated),
        "demo agents and simulators are flagged"
    );
    assert_eq!(
        f.licence(&rows)["devices"],
        0,
        "simulated devices don't count"
    );
    let wr = rows.iter().find(|r| r.id == w.id).unwrap();
    assert_eq!(wr.gateway.as_deref(), Some(g.id.as_str()));
    // WhatsMiner writes go through its API 2 (token, AES), behind the gateway too.
    assert!(wr.actions.restart.supported && wr.actions.start.supported);
    let r = call(
        &f,
        "fleet_asic_action",
        &json!({"ids": [w.id], "action": {"action": "powerMode", "low": true}}),
    )
    .unwrap();
    assert_eq!(r[0]["state"], "completed", "{r}");

    // Every desktop page command, on whichever computer is picked.
    let eng = |id: &str, cmd: &str| call(&f, "fleet_engine", &json!({"id": id, "cmd": cmd}));
    assert_eq!(eng(LOCAL_ID, "get_config").unwrap()["demoMode"], true);
    assert!(eng(&d1.id, "get_status").unwrap()["state"].is_string());
    assert_eq!(
        eng(&d1.id, "delete_all_data"),
        Err(json!("not_allowed_remotely"))
    );
    assert_eq!(eng(&a.id, "get_status"), Err(json!("unsupported_for_asic")));

    // Mining on a selection, verified per device; an ASIC wakes from sleep through its
    // web interface (none on the simulator).
    let res = f.mining(
        &f.select(&[d1.id.clone(), d2.id.clone(), a.id.clone()], None, false)
            .unwrap(),
        "start",
    );
    assert_eq!(
        res.iter().map(|r| r.state.as_str()).collect::<Vec<_>>(),
        ["completed", "completed", "failed"]
    );
    assert_eq!(res[2].error.as_deref(), Some("asic_web_unreachable"));
    f.refresh_once();
    let rows = f.rows();
    let ov = f.overview(&rows);
    assert_eq!(ov["mining"], 4, "2 rigs + 2 ASICs");
    // Hashrate is never summed across algorithms.
    let mut cpu = rows[0].clone();
    (cpu.algo, cpu.hashrate) = (Some("rx/0".into()), Some(5_000.0));
    let mut mixed = rows.clone();
    mixed.push(cpu);
    let ov2 = f.overview(&mixed);
    let by: HashMap<&str, f64> = ov2["hashrate"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| (h["algo"].as_str().unwrap(), h["hashrate"].as_f64().unwrap()))
        .collect();
    let asics: f64 = rows
        .iter()
        .filter(|r| r.kind == DeviceKind::Asic)
        .filter_map(|r| r.hashrate)
        .sum();
    assert_eq!((by["sha256d"], by["rx/0"]), (asics, 5_000.0), "{by:?}");

    // One device down: the others still answer, the failure is reported for it alone.
    f.check_alerts(&rows);
    drop(s2);
    std::thread::sleep(Duration::from_millis(300));
    let res = f.mining(
        &f.select(&[], None, true)
            .unwrap()
            .into_iter()
            .filter(|d| d.kind != DeviceKind::Asic)
            .collect::<Vec<_>>(),
        "stop",
    );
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

    // Groups, tags, profiles applied to a group (computers and ASICs).
    let grp = f
        .save_group(&Group {
            id: 0,
            name: "Home mining".into(),
            energy_price: Some(0.30),
        })
        .unwrap();
    assert_eq!(
        f.save_group(&Group {
            id: 0,
            name: "home MINING".into(),
            energy_price: None
        })
        .err(),
        Some("group_exists".into())
    );
    f.assign_group(&[d1.id.clone(), a.id.clone()], Some(grp.id))
        .unwrap();
    // One price per computer, its own (Energy settings): the group's is for its ASICs.
    let rows = f.rows();
    let row = |id: &str| rows.iter().find(|r| r.id == id).unwrap().clone();
    assert_eq!(row(&a.id).energy_price, Some(0.30));
    assert_eq!(row(&a.id).price_from.as_deref(), Some("group"));
    assert_ne!(row(&d1.id).price_from.as_deref(), Some("group"));
    assert_eq!(
        f.set_energy_price(&d1.id, Some(0.2)).err(),
        Some("price_in_computer_energy".into())
    );
    f.set_energy_price(&a.id, Some(0.2)).unwrap();
    // Alert limits: an ASIC's are kept here, a computer's are in its own config.
    let lim = crate::config::Alerts {
        max_temp_c: Some(80.0),
        ..Default::default()
    };
    assert_eq!(
        f.set_alerts(&d1.id, &lim).err(),
        Some("alerts_in_computer_settings".into())
    );
    f.set_alerts(&a.id, &lim).unwrap();
    assert_eq!(
        f.rows().iter().find(|r| r.id == a.id).unwrap().max_temp_c,
        Some(80.0)
    );
    assert!(f
        .set_alerts(
            &a.id,
            &crate::config::Alerts {
                rejected_percent: 0.0,
                ..lim.clone()
            }
        )
        .is_err());
    assert_eq!(
        f.rows()
            .iter()
            .find(|r| r.id == a.id)
            .unwrap()
            .price_from
            .as_deref(),
        Some("device")
    );
    f.tag(
        std::slice::from_ref(&d1.id),
        &["gpu".into(), "office".into()],
        true,
    )
    .unwrap();
    assert_eq!(f.device(&d1.id).unwrap().tags, ["gpu", "office"]);
    assert!(f
        .tag(std::slice::from_ref(&d1.id), &["bad|tag".into()], true)
        .is_err());
    let p = f
        .save_profile(&Profile {
            name: "btc-pool".into(),
            config: json!({"pool": {"worker": "{device}"}, "performance": {"preset": "eco"}}),
            asic: Some(AsicPoolSpec {
                url: "stratum+tcp://btc.example:3333".into(),
                user: "bc1qexample.{device}".into(),
                password: String::new(),
            }),
            ..Default::default()
        })
        .unwrap();
    assert!(f
        .save_profile(&Profile {
            name: "x".into(),
            config: json!({"miner": {"path": "/bin/sh"}}),
            ..Default::default()
        })
        .unwrap_err()
        .starts_with("profile_key_not_allowed"));
    let res = f.apply(&p, &f.select(&[], Some("home mining"), false).unwrap());
    assert!(res.iter().all(|r| r.state == "completed"), "{res:#?}");
    let cfg = f.config(&d1.id).unwrap();
    assert_eq!(cfg["performance"]["preset"], "eco");
    assert!(!cfg["pool"]["worker"].as_str().unwrap().is_empty());
    let st = asic::read(&direct.entry(""));
    assert!(st
        .pools
        .iter()
        .any(|p| p.active && p.user == "bc1qexample.s19"));

    // Energy price from the group wins over the agent's own.
    f.mining(
        &f.select(std::slice::from_ref(&d1.id), None, false).unwrap(),
        "start",
    );
    f.refresh_once();
    let r1 = f.rows().into_iter().find(|r| r.id == d1.id).unwrap();
    if let Some(w) = r1.power_w {
        assert!((r1.cost_day.unwrap() - w * 24.0 / 1000.0 * 0.30).abs() < 1e-9);
    }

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

    // Export without secrets, import elsewhere.
    let ex = f.export(false);
    assert_eq!(ex["devices"].as_array().unwrap().len(), 5);
    let other = tempfile::tempdir().unwrap();
    let f2 = Fleet::open(other.path(), None).unwrap();
    assert_eq!(
        f2.import(&ex).unwrap()["added"],
        7,
        "1 group, 1 profile, 5 devices"
    );
    assert_eq!(
        f2.device(&w.id).unwrap().gateway.as_deref(),
        Some(g.id.as_str())
    );

    // Removing a device revokes this controller on the agent.
    f.remove(&d1.id).unwrap();
    assert!(remote::controllers(a1.path()).is_empty());
    assert_eq!(f.remove(LOCAL_ID).err(), Some("cannot_remove_local".into()));
}

#[test]
fn profile_rolls_back_when_mining_wont_start() {
    let (c, a) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    // Real mode without a payout: the config saves, mining refuses to start.
    let (s, code) = agent(a.path(), false);
    let d = f.add_agent(&s.addr.to_string(), &code, None).unwrap();
    let before = f.config(&d.id).unwrap();
    let p = Profile {
        name: "eco".into(),
        config: json!({"performance": {"preset": "eco"}}),
        start: true,
        ..Default::default()
    };
    let r = f.apply(&p, std::slice::from_ref(&d));
    assert_eq!(r[0].state, "rolled_back");
    assert_eq!(r[0].error.as_deref(), Some("wallet_missing"));
    assert_eq!(
        f.config(&d.id).unwrap()["performance"],
        before["performance"]
    );
    // An invalid configuration is refused by the agent and changes nothing.
    let bad = Profile {
        name: "bad".into(),
        config: json!({"wallet": "not-a-wallet"}),
        ..Default::default()
    };
    assert_eq!(f.apply(&bad, std::slice::from_ref(&d))[0].state, "failed");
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
    // Referential integrity: deleting a gateway deletes the ASICs behind it.
    f.insert(&DeviceRec {
        id: "agent:g".into(),
        kind: DeviceKind::Server,
        name: "g".into(),
        address: "x".into(),
        fingerprint: None,
        gateway: None,
        group: None,
        tags: vec![],
        energy_price: None,
        alerts: None,
        added_at: 0,
        last_seen: None,
    })
    .unwrap();
    f.insert(&DeviceRec {
        id: "asic:10.0.0.1:4028".into(),
        kind: DeviceKind::Asic,
        name: "a".into(),
        address: "10.0.0.1:4028".into(),
        fingerprint: None,
        gateway: Some("agent:g".into()),
        group: None,
        tags: vec![],
        energy_price: None,
        alerts: None,
        added_at: 0,
        last_seen: None,
    })
    .unwrap();
    f.db()
        .execute("DELETE FROM devices WHERE id = 'agent:g'", [])
        .unwrap();
    assert!(f.devices().is_empty());
}

/// Scale check, run on demand: `cargo test -p erebor-core --release -- --ignored load --nocapture`.
/// 200 simulated ASICs polled for real over TCP, then 500 devices' worth of samples.
#[test]
#[ignore]
fn load_many_devices() {
    let d = tempfile::tempdir().unwrap();
    let f = Fleet::open(d.path(), None).unwrap();
    let sims: Vec<SimAsic> = (0..200)
        .map(|_| SimAsic::start(SimKind::Antminer { privileged: true }).unwrap())
        .collect();
    let t = Instant::now();
    for (i, s) in sims.iter().enumerate() {
        f.insert(&DeviceRec {
            id: s.entry("").id(),
            kind: DeviceKind::Asic,
            name: format!("s19-{i}"),
            address: format!("127.0.0.1:{}", s.port),
            fingerprint: None,
            gateway: None,
            group: None,
            tags: vec![],
            energy_price: None,
            alerts: None,
            added_at: 0,
            last_seen: None,
        })
        .unwrap();
    }
    let t_insert = t.elapsed();
    let t = Instant::now();
    f.refresh_once();
    let t_poll = t.elapsed();
    let t = Instant::now();
    let rows = f.rows();
    let ov = f.overview(&rows);
    let t_rows = t.elapsed();
    assert_eq!(ov["online"], 200);
    // 500 devices × 24 h of one-minute samples = 720 000 rows.
    let t = Instant::now();
    {
        let mut db = f.db();
        let tx = db.transaction().unwrap();
        for dev in 0..500 {
            let id = rows[dev % rows.len()].id.clone();
            for m in 0..1440i64 {
                tx.execute("INSERT INTO samples (device_id, ts, span, algo, hashrate, power_w, power_measured, temp_c, revenue_day, cost_day, currency, mining) VALUES (?1, ?2, 60, 'sha256d', 9.5e13, 3250, 1, 70, 4.0, 2.0, 'EUR', 1)",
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
    println!(
        "insert 200 devices {t_insert:?} · poll 200 ASICs {t_poll:?} · rows+overview {t_rows:?}"
    );
    println!("720k samples {t_samples:?} · 30-day history {t_hist:?} ({} points) · compact {t_compact:?} → {rows_after} rows, {:.1} MB", h["points"].as_array().unwrap().len(), size as f64 / 1e6);
    assert!(rows_after < 720_000 / 10, "compaction to 15-minute rows");
}

#[test]
fn templating_merge_and_versions() {
    let mut b = json!({"pool": {"host": "a", "worker": "w"}, "coin": "AUTO"});
    merge(
        &mut b,
        &templated(
            &json!({"pool": {"worker": "{device}"}, "coin": "XMR"}),
            "rig 01!",
        ),
    );
    assert_eq!(
        b,
        json!({"pool": {"host": "a", "worker": "rig01"}, "coin": "XMR"})
    );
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
        asics: vec![],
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
/// row shows and uses, whatever its group says (its Home uses the same one).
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
    let grp = f
        .save_group(&Group {
            id: 0,
            name: "cheap".into(),
            energy_price: Some(0.01),
        })
        .unwrap();
    f.assign_group(std::slice::from_ref(&d.id), Some(grp.id))
        .unwrap();
    f.refresh_once();
    let r = f.rows().into_iter().find(|r| r.id == d.id).unwrap();
    assert_eq!(r.energy_price, Some(0.25));
    assert_eq!(r.price_from.as_deref(), Some("computer"));
    // Its temperature limit is its own too (alerts and colours use it).
    assert_eq!(r.max_temp_c, Some(70.0));
    assert_eq!(r.alerts.as_ref().unwrap().hashrate_drop_percent, 40.0);
}

#[test]
fn a_laptop_drives_the_farms_always_on_controller() {
    let (laptop, farm, rig) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    // The farm's control box: an agent that also runs the device controller.
    let (farm_server, farm_code) = agent(farm.path(), true);
    let farm_fleet = Fleet::open(farm.path(), None).unwrap();
    let (rig_server, rig_code) = agent(rig.path(), true);
    farm_fleet
        .add_agent(
            &rig_server.addr.to_string(),
            &rig_code,
            Some(DeviceKind::GpuRig),
        )
        .unwrap();
    let ff = farm_fleet.clone();
    server::provide_fleet(farm.path(), Arc::new(move |c, a| call(&ff, c, a)));

    let f = controller(laptop.path());
    let box_ = f
        .add_agent(
            &farm_server.addr.to_string(),
            &farm_code,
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
    // The farm's devices, not the laptop's: its rig, and no row for the laptop.
    let devices = list["devices"].as_array().unwrap();
    assert!(
        devices.iter().any(|d| d["kind"] == "gpu_rig"),
        "{devices:?}"
    );
    assert!(devices.iter().all(|d| d["id"] != LOCAL_ID));
    assert_eq!(
        ctl("fleet_export", json!({"secrets": true})),
        Err(json!("not_allowed_remotely"))
    );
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
fn a_farm_comes_in_from_a_spreadsheet() {
    let d = tempfile::tempdir().unwrap();
    let f = controller(d.path());
    let csv = "Address,Name,Group,Tags,Price\n\
        10.10.1.11,A-R01-01,Hall A,rack A-R01;S21,0.035\n\
        10.10.1.12:4029,\"A-R01-02, spare\",Hall A,rack A-R01,\n\
        \n\
        10.10.2.11,B-R01-01,hall a,,\"0,04\"\n\
        10.10.2.12,B-R01-02,,,abc\n\
        8.8.8.8,outside,,,\n\
        10.10.1.11,again,,,\n";
    let r = call(&f, "fleet_import_csv", &json!({"csv": csv})).unwrap();
    assert_eq!(r["added"], 3, "{r}");
    let errs: Vec<_> = r["skipped"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["line"].clone(), s["error"].clone()))
        .collect();
    assert_eq!(
        errs,
        vec![
            (json!(6), json!("invalid_price")),
            (json!(7), json!("asic_address_not_private")),
            (json!(8), json!("device_exists")),
        ]
    );
    let devs = f.devices();
    let a = devs.iter().find(|x| x.name == "A-R01-01").unwrap();
    assert_eq!(a.address, "10.10.1.11:4028");
    assert_eq!(a.tags, vec!["S21".to_string(), "rack A-R01".to_string()]);
    assert_eq!(a.energy_price, Some(0.035));
    let b = devs.iter().find(|x| x.name == "A-R01-02, spare").unwrap();
    assert_eq!(b.address, "10.10.1.12:4029");
    // One group, found again whatever the case; a decimal comma in quotes.
    assert_eq!(f.groups().len(), 1);
    assert_eq!(a.group, b.group);
    let c = devs.iter().find(|x| x.name == "B-R01-01").unwrap();
    assert_eq!((c.group, c.energy_price), (a.group, Some(0.04)));
    // Semicolon-separated, as spreadsheets in many locales save it.
    let r = f
        .import_csv("address;name;tags\n10.10.3.1;C-01;x|y\n")
        .unwrap();
    assert_eq!(r["added"], 1);
    assert_eq!(
        call(&f, "fleet_import_csv", &json!({"csv": "name\nx"})),
        Err(json!("csv_no_address_column"))
    );
}

#[test]
fn asics_sleep_when_energy_costs_too_much() {
    let d = tempfile::tempdir().unwrap();
    let price = Arc::new(Mutex::new(0.10));
    let p2 = price.clone();
    let local: LocalCall = Arc::new(move |c, _| match c {
        "get_status" => Ok(json!({"energyPrice": *p2.lock().unwrap()})),
        _ => Err(json!("unsupported")),
    });
    let f = Fleet::open(d.path(), Some(local)).unwrap();
    let wm = SimAsic::start(SimKind::Whatsminer).unwrap();
    let a = f.add_asic("127.0.0.1", wm.port, "m30", None).unwrap();
    let mut s = f.settings();
    s.curtail = Curtail {
        enabled: true,
        above: 0.20,
        low_power: false,
    };
    f.set_settings(&s).unwrap();
    f.refresh_once();
    assert_eq!(f.curtail_check(), None, "cheap: nothing to do");

    *price.lock().unwrap() = 0.30;
    assert_eq!(f.curtail_check(), Some("curtailed"));
    assert_eq!(f.curtailed(), vec![a.id.clone()]);
    f.refresh_once();
    assert_eq!(f.curtail_check(), None, "already curtailed");

    *price.lock().unwrap() = 0.12;
    assert_eq!(f.curtail_check(), Some("resumed"));
    assert!(f.curtailed().is_empty());
    f.refresh_once();
    let row = f.rows().into_iter().find(|r| r.id == a.id).unwrap();
    assert_eq!(row.mining, Mining::Mining, "woken again");
}

#[test]
fn no_alert_for_what_someone_asked_for() {
    let (c, a1) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let f = controller(c.path());
    let (s1, code) = agent(a1.path(), true);
    let pc = f.add_agent(&s1.addr.to_string(), &code, None).unwrap();
    let wm = SimAsic::start(SimKind::Whatsminer).unwrap();
    let asic = f.add_asic("127.0.0.1", wm.port, "m30", None).unwrap();
    f.sync_watchers(&f.devices());
    f.refresh_once();
    let t = Instant::now();
    let online = |f: &Fleet| f.rows().iter().all(|r| r.conn == Conn::Online);
    while !online(&f) && t.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(50));
    }
    f.check_alerts(&f.rows());

    // An ASIC put to sleep from here, and a computer whose agent stops (quit, shutdown).
    f.mining(
        &f.select(std::slice::from_ref(&asic.id), None, false)
            .unwrap(),
        "stop",
    );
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
    assert_eq!(row(&asic.id).mining, Mining::Idle);
    f.check_alerts(&rows);
    let codes: Vec<String> = f.events(0, 100).into_iter().map(|e| e.code).collect();
    assert!(!codes.contains(&"device_offline".to_string()), "{codes:?}");
    assert!(!codes.contains(&"miner_stopped".to_string()), "{codes:?}");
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
fn a_stop_sent_by_another_process_is_known_to_the_one_watching() {
    // `erebor mining stop` opens its own controller on the same data folder: the app or
    // agent watching the farm must still know the stop was asked for.
    let c = tempfile::tempdir().unwrap();
    let watcher = controller(c.path());
    let (wa, wb) = (
        SimAsic::start(SimKind::Whatsminer).unwrap(),
        SimAsic::start(SimKind::Whatsminer).unwrap(),
    );
    let a = watcher.add_asic("127.0.0.1", wa.port, "a", None).unwrap();
    let b = watcher.add_asic("127.0.0.1", wb.port, "b", None).unwrap();
    watcher.refresh_once();
    let with = |mining: Mining| {
        let mut rows = watcher.rows();
        for r in &mut rows {
            (r.conn, r.mining) = (Conn::Online, mining);
        }
        rows
    };
    watcher.check_alerts(&with(Mining::Mining));
    let cli = Fleet::open(c.path(), None).unwrap();
    let res = cli.mining(
        &cli.select(std::slice::from_ref(&a.id), None, false)
            .unwrap(),
        "stop",
    );
    assert_eq!(res[0].state, "completed", "{res:?}");
    drop(cli);
    // Both stop mining; only `b` was not asked to.
    watcher.check_alerts(&with(Mining::Idle));
    assert!(!codes(&watcher, &a.id).contains(&"miner_stopped".into()));
    assert!(codes(&watcher, &b.id).contains(&"miner_stopped".into()));
    watcher.stop();
}

#[test]
fn a_short_silence_is_not_an_outage_a_long_one_is_said_once() {
    let c = tempfile::tempdir().unwrap();
    let f = controller(c.path());
    let wm = SimAsic::start(SimKind::Whatsminer).unwrap();
    let d = f.add_asic("127.0.0.1", wm.port, "m", None).unwrap();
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
fn the_list_and_the_alerts_judge_a_device_the_same_way() {
    use super::history::issue;
    let c = tempfile::tempdir().unwrap();
    let f = controller(c.path());
    let wm = SimAsic::start(SimKind::Whatsminer).unwrap();
    f.add_asic("127.0.0.1", wm.port, "m", None).unwrap();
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
