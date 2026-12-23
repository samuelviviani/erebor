use super::*;
use clap::CommandFactory;

#[test]
fn command_line_parses() {
    Cli::command().debug_assert();
    let p = |a: &[&str]| Cli::try_parse_from(std::iter::once("erebor").chain(a.iter().copied()));
    assert!(matches!(
        p(&["status", "--json"]).unwrap(),
        Cli {
            json: true,
            cmd: Some(Cmd::Status(_)),
            ..
        }
    ));
    assert!(matches!(
        p(&["--json", "hardware", "list"]).unwrap().cmd.unwrap(),
        Cmd::Hardware {
            cmd: HardwareCmd::List
        }
    ));
    assert!(matches!(
        p(&["mining", "pause"]).unwrap().cmd.unwrap(),
        Cmd::Mining {
            action: MiningCmd::Pause
        }
    ));
    assert!(matches!(
        p(&["agent", "start", "--foreground"]).unwrap().cmd.unwrap(),
        Cmd::Agent {
            cmd: AgentCmd::Start { foreground: true }
        }
    ));
    let c = p(&[
        "wallet",
        "set",
        "krxABC",
        "--coin",
        "prl",
        "--data-dir",
        "/x",
    ])
    .unwrap();
    assert_eq!(c.data_dir, Some(PathBuf::from("/x")));
    assert!(matches!(
        c.cmd.unwrap(),
        Cmd::Wallet {
            cmd: WalletCmd::Set { coin: Some(_), .. }
        }
    ));
    assert!(matches!(
        p(&["miner", "install"]).unwrap().cmd.unwrap(),
        Cmd::Miner {
            cmd: MinerCmd::Install { kind: Kind::Xmrig }
        }
    ));
    assert!(matches!(
        p(&["service", "on"]).unwrap().cmd.unwrap(),
        Cmd::Service {
            state: Some(OnOff::On)
        }
    ));
    assert!(matches!(
        p(&["service"]).unwrap().cmd.unwrap(),
        Cmd::Service { state: None }
    ));
    assert!(matches!(
        p(&["dashboard"]).unwrap().cmd.unwrap(),
        Cmd::Monitor
    ));
    assert!(matches!(p(&["start"]).unwrap().cmd.unwrap(), Cmd::Start(t) if !t.is_set()));
    // Other devices straight from the everyday commands.
    assert!(matches!(
        p(&["restart", "--device", "rig"]).unwrap().cmd.unwrap(),
        Cmd::Restart(t) if t.devices == ["rig"]
    ));
    assert!(matches!(
        p(&["stop", "-d", "a", "-d", "b"]).unwrap().cmd.unwrap(),
        Cmd::Stop(t) if t.devices == ["a", "b"]
    ));
    assert!(matches!(p(&["status", "--all"]).unwrap().cmd.unwrap(), Cmd::Status(t) if t.all));
    assert!(matches!(
        p(&["logs", "rig-07"]).unwrap().cmd.unwrap(),
        Cmd::Logs {
            device: Some(_),
            follow: false
        }
    ));
    assert!(p(&["logs", "rig-07", "-f"]).is_err());
    // The old spelling still works for scripts.
    assert!(matches!(
        p(&["mining", "start", "--all"]).unwrap().cmd.unwrap(),
        Cmd::Mining { action: MiningCmd::Start(t) } if t.all
    ));
    assert!(!needs_engine(&p(&["start", "--all"]).unwrap().cmd.unwrap()));
    assert!(needs_engine(&p(&["start"]).unwrap().cmd.unwrap()));
    assert!(matches!(
        p(&["power", "max"]).unwrap().cmd.unwrap(),
        Cmd::Power {
            level: Some(onboard::Perf::Performance)
        }
    ));
    assert!(p(&["power", "turbo"]).is_err());
    assert!(p(&["mining"]).is_err());
    assert!(p(&[]).unwrap().cmd.is_none());
    assert!(p(&["demo", "maybe"]).is_err());
}

#[test]
fn config_keys() {
    let mut c = serde_json::to_value(AppConfig::default()).unwrap();
    set_key(&mut c, "pool.worker", "1234").unwrap();
    set_key(&mut c, "energy.pricePerKwh", "0.25").unwrap();
    set_key(&mut c, "safety.autoRestart", "true").unwrap();
    set_key(&mut c, "performance.preset", "custom").unwrap();
    assert_eq!(
        set_key(&mut c, "pool.nope", "1").unwrap_err().code,
        "unknown_key: pool.nope"
    );
    assert!(set_key(&mut c, "pool", "x").is_err());
    let a: AppConfig = serde_json::from_value(c.clone()).unwrap();
    assert_eq!(a.pool.worker, "1234");
    assert_eq!(a.energy.price_per_kwh, Some(0.25));
    assert!(a.safety.auto_restart);
    assert_eq!(a.performance.preset, erebor_core::config::Preset::Custom);
    assert_eq!(at(&c, "pool.worker"), Some(&json!("1234")));
    // Wrong type: refused before reaching the engine.
    set_key(&mut c, "safety.maxTempC", "hot").unwrap();
    assert!(serde_json::from_value::<AppConfig>(c).is_err());
    let mut rows = vec![];
    flatten(
        "",
        &serde_json::to_value(AppConfig::default()).unwrap(),
        &mut rows,
    );
    assert!(rows
        .iter()
        .any(|(k, v)| k == "safety.maxTempC" && v == "85.0"));
}

#[test]
fn error_codes_have_hints() {
    for code in [
        "agent_unreachable",
        "wallet_missing",
        "miner_not_configured",
        "mining_off_here",
        "engine_busy: x",
    ] {
        assert!(explain(code).1.is_some(), "{code}");
    }
    assert_eq!(explain("weird").0, "weird");
}

/// The app has a sentence for every error code the engine returns (type-checked in both
/// languages): the terminal must have one too, never a bare code.
#[test]
fn every_error_code_the_app_explains_is_explained_here_too() {
    let en = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/desktop/src/lib/i18n/en.ts"
    );
    let en = std::fs::read_to_string(en).unwrap();
    let codes: Vec<&str> = en
        .split("\"err.")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .collect();
    assert!(codes.len() > 50);
    let bare: Vec<_> = codes.iter().filter(|c| explain(c).0 == **c).collect();
    assert!(bare.is_empty(), "no sentence for {bare:?}");
}

#[test]
fn power_limits_are_watts_or_off() {
    for (s, want) in [
        ("160", Some(160)),
        ("160W", Some(160)),
        ("160 w", Some(160)),
        ("off", None),
        ("Stock", None),
    ] {
        assert_eq!(gpu::parse_limit(s).unwrap(), want, "{s}");
    }
    for s in ["", "0", "29", "1001", "-5", "lots", "160; reboot"] {
        assert_eq!(gpu::parse_limit(s).unwrap_err().code, "invalid_power_limit");
    }
}

#[test]
fn every_command_is_in_the_main_help_or_the_advanced_one() {
    let listed: Vec<&str> = ui::MAIN
        .iter()
        .chain(ui::ADVANCED.iter().flat_map(|(_, l)| l.iter()))
        .map(|(c, _)| c.split(' ').next().unwrap())
        .collect();
    for c in Cli::command()
        .get_subcommands()
        .filter(|c| !c.is_hide_set())
    {
        let n = c.get_name();
        assert!(
            listed.contains(&n),
            "`{n}` is in neither ui::MAIN nor ui::ADVANCED"
        );
    }
    // `agent` is in both: its setup in the main list, the rest in the advanced one.
    let mut once = listed.clone();
    once.retain(|c| *c != "agent");
    once.sort();
    once.dedup();
    assert_eq!(once.len(), listed.len() - 2, "a command is listed twice");
}
