use super::*;
use erebor_core::fleet::{EarningsSummary, GpuSummary, MinerSummary};
use ratatui::backend::TestBackend;
use ratatui::Terminal;

fn render(app: &App, w: u16, h: u16) -> String {
    let mut t = Terminal::new(TestBackend::new(w, h)).unwrap();
    t.draw(|f| draw(f, app)).unwrap();
    let buf = t.backend().buffer().clone();
    (0..h)
        .map(|y| {
            (0..w)
                .map(|x| buf[(x, y)].symbol().to_string())
                .collect::<String>()
                + "\n"
        })
        .collect()
}

fn app_with(s: Snapshot) -> App {
    let mut a = App::new("/nonexistent".into());
    a.snap = Some(s);
    a.logs = (0..50).map(|i| format!("log line {i}")).collect();
    a
}

fn running() -> Snapshot {
    Snapshot {
        schema: 1,
        state: "running".into(),
        demo: true,
        miner: Some(MinerSummary {
            name: "XMRig".into(),
            version: Some("6.26.0".into()),
            supports_pause: true,
            ..Default::default()
        }),
        coin: "XMR".into(),
        coin_name: "Monero".into(),
        algo: "rx/0".into(),
        pool: Some("xmr.kryptex.network:7029".into()),
        pool_connected: true,
        hashrate: Some(4250.0),
        uptime_secs: 3723,
        accepted: 148,
        rejected: 2,
        power_source: "unavailable".into(),
        earnings: Some(EarningsSummary {
            value_per_day: Some(0.82),
            currency: "EUR".into(),
            ..Default::default()
        }),
        ..Default::default()
    }
}

#[test]
fn renders_live_metrics_and_unavailable_values() {
    for (w, h) in [(80, 24), (120, 30), (60, 30)] {
        let out = render(&app_with(running()), w, h);
        for s in [
            "● Running",
            "Monero (XMR)",
            "DEMO",
            "4.25 kH/s",
            "EUR/day",
            "24.60 EUR/month",
            "1h 02m 03s",
            "XMRig 6.26.0",
            "148 ✓",
            "1.3% rejected",
            "log line 49",
            "P pause",
            "Q quit",
            "C coin",
            "1 This computer",
        ] {
            assert!(out.contains(s), "{w}x{h}: missing {s:?}\n{out}");
        }
        // No sensor: shown as unavailable, never a made-up number.
        assert!(out.contains(" CPU") && out.contains("n/a"), "{out}");
        assert!(out.contains("Power  n/a"), "{out}");
        assert!(!out.contains("S start"), "{out}");
    }
}

#[test]
fn stopped_shows_start_and_explains_the_blocker() {
    let mut s = running();
    s.state = "stopped".into();
    s.start_blocker = Some("wallet_missing".into());
    s.cpu_temp_c = Some(85.0);
    s.gpus = vec![GpuSummary {
        name: "RTX".into(),
        temp_c: Some(55.0),
        power_w: Some(120.0),
        util_percent: Some(98.0),
    }];
    s.earnings.as_mut().unwrap().energy_cost_per_day = Some(0.32);
    s.earnings.as_mut().unwrap().net_per_day = Some(0.5);
    let out = render(&app_with(s), 100, 30);
    for want in [
        "● Stopped",
        "S start",
        "no payout wallet configured → erebor wallet set",
        "85 °C",
        "GPU 0  RTX",
        "stops above",
        "120 W",
        "98%",
        "EUR/day when mining net",
        "0.82 EUR/day earned",
        "0.32 electricity",
    ] {
        assert!(out.contains(want), "missing {want:?}\n{out}");
    }
}

#[test]
fn snow_only_in_season_and_never_over_the_text() {
    for (m, d, on) in [(11, 30, false), (12, 1, true), (1, 6, true), (1, 7, false)] {
        assert_eq!(look::is_snow_season(m, d), on, "{m}/{d}");
    }
    let mut a = app_with(running());
    a.snow = None;
    let (w, h) = (120, 40);
    let bare = render(&a, w, h);
    assert!(!bare.contains('•'), "{bare}");
    let mut fell = 0;
    for secs in 0..20 {
        a.snow = Instant::now().checked_sub(Duration::from_secs(secs));
        for (was, now) in bare.chars().zip(render(&a, w, h).chars()) {
            let written = !matches!(was, ' ' | '─');
            assert!(!written || was == now, "{was} became {now}");
            fell += usize::from(now == '•');
        }
    }
    assert!(fell > 20, "{fell}");
}

#[test]
fn offline_tiny_and_help_screens_do_not_panic() {
    let mut a = App::new("/nonexistent".into());
    a.unreachable = Some("agent_unreachable".into());
    let out = render(&a, 80, 24);
    assert!(out.contains("erebor start"), "{out}");
    assert!(out.contains("Offline"), "{out}");
    render(&a, 10, 4);
    render(&a, 1, 1);
    let mut a = app_with(running());
    a.help = true;
    a.scroll = 1000;
    assert!(render(&a, 80, 24).contains("mining keeps running"));
    render(&a, 20, 6);
    render(&a, 1, 1);
}

#[test]
fn keys_quit_without_stopping_and_scroll_logs() {
    let mut a = app_with(running());
    a.on_key(KeyCode::Up, KeyModifiers::NONE);
    a.on_key(KeyCode::PageUp, KeyModifiers::NONE);
    assert_eq!(a.scroll, 11);
    a.on_key(KeyCode::End, KeyModifiers::NONE);
    assert_eq!(a.scroll, 0);
    // Views: numbers and Tab; the help closes on any key.
    a.on_key(KeyCode::Char('3'), KeyModifiers::NONE);
    assert_eq!(a.view, View::Log);
    a.on_key(KeyCode::Tab, KeyModifiers::NONE);
    assert_eq!(a.view, View::Computer);
    a.on_key(KeyCode::Char('?'), KeyModifiers::NONE);
    a.on_key(KeyCode::Char('q'), KeyModifiers::NONE);
    assert!(!a.help);
    // Quitting sends nothing to the agent (the dir does not even exist).
    assert!(matches!(
        a.on_key(KeyCode::Char('q'), KeyModifiers::NONE),
        Flow::Quit
    ));
    assert!(a.msg.is_none());
}

#[test]
fn formats() {
    assert_eq!(fmt::hashrate(Some(950.0)), "950.00 H/s");
    assert_eq!(fmt::hashrate(Some(1.5e6)), "1.50 MH/s");
    assert_eq!(fmt::hashrate(None), "n/a");
    assert_eq!(fmt::duration(59), "0m 59s");
    assert_eq!(fmt::power(Some(85.4), "measured"), "85 W");
    assert_eq!(fmt::explain("weird").0, "weird");
}

fn row(id: &str, name: &str, extra: Value) -> erebor_core::controller::DeviceRow {
    let mut v = json!({
        "id": id, "kind": "remote_pc", "name": name, "address": "10.0.0.2:7420",
        "conn": "online", "mining": "mining", "simulated": false,
        "hardware": "6× RTX 3070", "currency": "EUR", "accepted": 10, "rejected": 0,
        "powerMeasured": true,
        "actions": serde_json::to_value(erebor_core::controller::Actions::default()).unwrap(),
    });
    v.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    serde_json::from_value(v).unwrap()
}

fn home() -> App {
    let mut a = app_with(running());
    a.view = View::Devices;
    a.devices.rows = vec![
        row(
            "a",
            "alpha",
            json!({"hashrate": 3.0e8, "algo": "quantus", "tempC": 60.0}),
        ),
        row(
            "b",
            "bravo",
            json!({"conn": "unreachable", "issue": {"level": "err", "code": "conn", "value": null}}),
        ),
        row(
            "c",
            "charlie",
            json!({"hashrate": 1.0e8, "algo": "quantus", "tempC": 91.0, "maxTempC": 85.0,
                   "issue": {"level": "warn", "code": "hot", "value": 91.0}}),
        ),
    ];
    a.devices.overview = json!({"total": 3, "online": 2, "mining": 2, "powerW": 2400.0,
        "hashrate": [{"algo": "quantus", "hashrate": 4.0e8, "devices": 2}],
        "money": [{"currency": "EUR", "netDay": 12.5}]});
    a
}

fn names(a: &App) -> Vec<String> {
    a.devices.visible().iter().map(|r| r.name.clone()).collect()
}

#[test]
fn devices_problems_first_then_sort_filter_and_marks() {
    let mut a = home();
    assert_eq!(names(&a), ["bravo", "charlie", "alpha"]);
    a.on_key(KeyCode::Char('o'), KeyModifiers::NONE); // name
    assert_eq!(names(&a), ["alpha", "bravo", "charlie"]);
    a.on_key(KeyCode::Char('o'), KeyModifiers::NONE); // hashrate, unknown last
    assert_eq!(names(&a), ["alpha", "charlie", "bravo"]);

    // Filter: once `/` is pressed, keys go to the filter, not to actions.
    a.on_key(KeyCode::Char('/'), KeyModifiers::NONE);
    for c in "harl".chars() {
        a.on_key(KeyCode::Char(c), KeyModifiers::NONE);
    }
    a.on_key(KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(names(&a), ["charlie"]);
    a.on_key(KeyCode::Esc, KeyModifiers::NONE);
    assert_eq!(names(&a).len(), 3, "Esc clears the filter before quitting");

    // Marks: Space marks and moves on, `a` all, again none; actions take the marks.
    a.on_key(KeyCode::Home, KeyModifiers::NONE);
    a.on_key(KeyCode::Char(' '), KeyModifiers::NONE);
    assert_eq!(a.devices.targets(), ["a"]);
    a.on_key(KeyCode::Char('a'), KeyModifiers::NONE);
    assert_eq!(a.devices.targets().len(), 3);
    a.on_key(KeyCode::Char('a'), KeyModifiers::NONE);
    assert_eq!(a.devices.targets().len(), 1, "no marks: the current row");
}

#[test]
fn bulk_stop_asks_first_and_any_other_key_cancels() {
    let mut a = home();
    a.on_key(KeyCode::Char('a'), KeyModifiers::NONE);
    a.on_key(KeyCode::Char('x'), KeyModifiers::NONE);
    assert!(a.devices.confirm.is_some());
    assert!(render(&a, 120, 30).contains("stop 3 devices: y to confirm"));
    a.on_key(KeyCode::Char('n'), KeyModifiers::NONE);
    assert!(a.devices.confirm.is_none());
    assert!(a.msg.as_ref().unwrap().0.contains("nothing was changed"));
}

#[test]
fn devices_view_renders_totals_issues_and_detail() {
    let a = home();
    for (w, h) in [(120, 30), (80, 24)] {
        let out = render(&a, w, h);
        for want in [
            "3 devices",
            "2 mining",
            "⚠ 2 need attention",
            "EUR/day net",
            "400.00 MH/s",
            "unreachable",
            "hot 91 °C",
            "bravo",
            "Devices 3",
            "sort: problems first",
        ] {
            assert!(out.contains(want), "{w}x{h}: missing {want:?}\n{out}");
        }
    }
    let mut a = home();
    a.devices.rows.truncate(1);
    assert!(render(&a, 100, 30).contains("Only this computer so far"));
    render(&a, 10, 4);
    render(&a, 1, 1);
}

#[test]
fn bulk_results_name_the_first_failure() {
    use erebor_core::controller::OpResult;
    let r = |n: &str, s: &str, e: Option<&str>| OpResult {
        id: n.into(),
        name: n.into(),
        state: s.into(),
        error: e.map(Into::into),
        detail: Value::Null,
    };
    let (m, err) = devices::summary(
        "restart",
        &[
            r("a", "completed", None),
            r("b", "skipped", None),
            r("c", "failed", Some("unreachable")),
        ],
    );
    assert!(err);
    assert_eq!(
        m,
        "restart: 1 done · 1 skipped · 1 failed (c: the device does not answer)"
    );
}

#[test]
fn hashrate_chart_and_coin_picker() {
    let mut a = app_with(running());
    a.hash = (0..150).map(|i| Some(4000.0 + i as f64)).collect();
    let out = render(&a, 100, 40);
    assert!(out.contains("avg 4.07 kH/s"), "{out}");
    a.picker = Some(Picker {
        items: vec![
            (
                AUTO_COIN.into(),
                "Auto      the most profitable".into(),
                None,
            ),
            (
                "CFX".into(),
                "CFX       Conflux".into(),
                Some("needs a supported GPU".into()),
            ),
        ],
        cursor: 1,
    });
    let out = render(&a, 100, 40);
    assert!(
        out.contains("Coin to mine") && out.contains("needs a supported GPU"),
        "{out}"
    );
    // A coin this computer cannot mine is not picked: the picker stays open.
    a.on_key(KeyCode::Enter, KeyModifiers::NONE);
    assert!(a.picker.is_some() && a.msg.as_ref().unwrap().1);
    a.on_key(KeyCode::Esc, KeyModifiers::NONE);
    assert!(a.picker.is_none());
}

#[test]
fn what_slows_mining_down_is_said_with_what_to_do() {
    let mut s = running();
    s.slow_percent = Some(69.6);
    let out = render(&app_with(s.clone()), 120, 30);
    assert!(out.contains("mining at 70% of its normal speed"), "{out}");
    // A limit the driver doesn't enforce comes first: it has a fix.
    s.gpu_power_limit_w = Some(160);
    s.gpu_power_enforced_w = Some(200.0);
    let out = render(&app_with(s.clone()), 120, 30);
    assert!(
        out.contains("runs at 200 W, not at the 160 W you set"),
        "{out}"
    );
    assert!(out.contains("erebor gpu allow"));
    s.held = Some("in_use".into());
    let out = render(&app_with(s), 120, 30);
    assert!(out.contains("Mining is waiting: the computer is in use"));
}

#[test]
fn the_power_shown_is_the_mining_parts() {
    let mut s = running();
    let mut a = app_with(s.clone());
    a.cfg = Some(AppConfig::default());
    assert!(render(&a, 120, 30).contains("CPU use"));
    s.coin = "PRL".into();
    a.snap = Some(s);
    let out = render(&a, 120, 30);
    assert!(
        out.contains("GPU use") && out.contains("stock power"),
        "{out}"
    );
}

/// What a screen shows, cell by cell: [symbol, colour, background, bold, reversed].
fn cells(app: &App, w: u16, h: u16) -> Value {
    let mut t = Terminal::new(TestBackend::new(w, h)).unwrap();
    t.draw(|f| draw(f, app)).unwrap();
    let buf = t.backend().buffer();
    let cell = |x, y| {
        let c = &buf[(x, y)];
        let on = |m| c.modifier.contains(m);
        json!([
            c.symbol(),
            c.fg.to_string(),
            c.bg.to_string(),
            on(Modifier::BOLD),
            on(Modifier::REVERSED)
        ])
    };
    (0..h)
        .map(|y| (0..w).map(|x| cell(x, y)).collect::<Value>())
        .collect()
}

/// The console's pictures in the README and on the website, with the made-up computers of the
/// app's own screenshots: `docs/screenshots/terminal.py` runs this and draws the cells.
#[test]
#[ignore = "writes the screenshots' cells to EREBOR_SHOTS"]
fn screenshots() {
    let mut s = running();
    s.miner = Some(MinerSummary {
        name: "SRBMiner-MULTI".into(),
        version: Some("3.9.9".into()),
        ..Default::default()
    });
    s.coin = "PRL".into();
    s.coin_name = "Pearl".into();
    s.algo = "pearlhash".into();
    s.auto_coin = true;
    s.pool = Some("prl.kryptex.network:7048".into());
    s.hashrate = Some(1.26e14);
    s.uptime_secs = 5 * 3600 + 12 * 60 + 8;
    (s.accepted, s.rejected) = (412, 1);
    s.cpu_temp_c = Some(48.0);
    s.max_temp_c = Some(85.0);
    s.power_w = Some(180.0);
    s.power_source = "measured".into();
    s.gpus = vec![GpuSummary {
        name: "RTX 4070".into(),
        temp_c: Some(61.0),
        power_w: Some(180.0),
        util_percent: Some(99.0),
    }];
    s.earnings = Some(EarningsSummary {
        value_per_day: Some(1.42),
        currency: "EUR".into(),
        live: true,
        energy_cost_per_day: Some(0.95),
        net_per_day: Some(0.47),
        ..Default::default()
    });
    let out = PathBuf::from(std::env::var("EREBOR_SHOTS").expect("EREBOR_SHOTS"));
    let mut a = app_with(s);
    // Its own data folder: the worker shown is never this computer's real name.
    a.dir = out.join("data");
    std::fs::create_dir_all(&a.dir).unwrap();
    erebor_core::fleet::set_name(&a.dir, "gaming-pc").unwrap();
    a.snow = None;
    a.hash = (0..150)
        .map(f64::from)
        .map(|i| Some(1.26e14 + 2.2e11 * ((i / 9.0).sin() + 0.6 * (i / 3.7).cos())))
        .collect();
    a.logs = [
        "13:28:41  Job received [2df26669] block height 161348",
        "13:29:15  GPU0 share accepted [37ms] [pearlhash]",
        "13:29:52  GPU0 share accepted [36ms] [pearlhash]",
        "13:30:17  Job received [967a8f05] block height 161349",
        "13:30:36  GPU0 share accepted [37ms] [pearlhash]",
    ]
    .map(String::from)
    .to_vec();

    let pc = |id: &str, name: &str, hardware: &str, extra: Value| {
        let mut r = row(id, name, extra);
        r.hardware = hardware.into();
        r.simulated = true;
        r
    };
    let mut d = app_with(running());
    d.snow = None;
    d.view = View::Devices;
    d.devices.rows = vec![
        pc(
            "g",
            "gaming-pc",
            "RTX 4070",
            json!({"hashrate": 1.26e14, "algo": "pearlhash", "coin": "PRL", "tempC": 61.0,
                   "powerW": 180.0, "netDay": 0.47, "accepted": 412, "rejected": 1,
                   "pool": "prl.kryptex.network:7048", "os": "Windows 11"}),
        ),
        pc(
            "l",
            "living-room",
            "RTX 3070",
            json!({"mining": "idle", "tempC": 41.0, "netDay": 0.34}),
        ),
        pc(
            "m",
            "This Mac",
            "Apple M2",
            json!({"hashrate": 2470.0, "algo": "rx/0", "coin": "XMR", "tempC": 66.0,
                   "powerW": 45.0, "netDay": 0.02}),
        ),
        pc(
            "w",
            "workshop",
            "RX 6700 XT",
            json!({"conn": "unreachable", "mining": "idle",
                   "issue": {"level": "err", "code": "conn", "value": null}}),
        ),
    ];
    d.devices.overview = json!({"total": 4, "online": 3, "mining": 2, "powerW": 225.0,
        "hashrate": [{"algo": "pearlhash", "hashrate": 1.26e14, "devices": 1},
                     {"algo": "rx/0", "hashrate": 2470.0, "devices": 1}],
        "money": [{"currency": "EUR", "netDay": 0.83}]});
    d.devices.cursor = 1;

    for (name, app, h) in [("console", &a, 32), ("devices", &d, 24)] {
        println!("{}", render(app, 112, h));
        std::fs::write(
            out.join(format!("{name}.json")),
            cells(app, 112, h).to_string(),
        )
        .unwrap();
    }
}
