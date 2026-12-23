//! `erebor gpu`: the graphics cards, their power limit and the search for the best one.

use super::*;
use anstream::println;

pub(super) fn gpu(dir: &Path, cmd: GpuCmd, json: bool) -> Result<(), Fail> {
    match cmd {
        GpuCmd::Show => show(dir, json),
        GpuCmd::Allow => {
            erebor_core::gpu_power::allow("sudo").map_err(Fail::from)?;
            if json {
                print_json(&json!({ "ok": true, "helper": erebor_core::gpu_power::HELPER }));
            } else {
                println!(
                    "{}",
                    ui::ok("Erebor can set the power limit from now on; stock power comes back when mining stops.")
                );
            }
            Ok(())
        }
        GpuCmd::Limit { watts } => {
            let w = parse_limit(&watts)?;
            let mut c = load_config_live(dir)?;
            c.performance.gpu_power_limit_w = w;
            let applied = w.is_none() || admin::gpu_power(json);
            save_config(dir, &c)?;
            if json {
                print_json(&json!({ "gpuPowerLimitW": w, "allowed": applied }));
            } else {
                println!(
                    "{}",
                    ui::ok(match w {
                        Some(w) => format!("Power limit set: {w} W per card."),
                        None => "No power limit: the cards work at stock power.".into(),
                    })
                );
            }
            Ok(())
        }
        GpuCmd::Tune { stop: true } => {
            let running = ipc::snapshot(dir)?
                .job
                .is_some_and(|j| j.kind == "tune" && !j.done);
            if running {
                call(dir, "cancel_job", Value::Null)?;
            }
            if json {
                print_json(&json!({ "changed": running }));
            } else if running {
                println!("{}", ui::ok("Search stopped: the previous limit is back."));
            } else {
                println!(
                    "{}",
                    ui::paint("Nothing to do: no search is running.", ui::DIM)
                );
            }
            Ok(())
        }
        GpuCmd::Tune { stop: false } => {
            if !admin::gpu_power(json) {
                return fail("gpu_power_not_allowed");
            }
            call(dir, "tune_power", Value::Null)?;
            if json {
                print_json(&json!({ "started": true }));
            } else {
                println!(
                    "{}",
                    ui::ok("Trying 5 power limits, about 15 minutes. Mining goes on; the one that earns most stays.")
                );
                println!(
                    "{} {}   {} {}",
                    ui::paint("Follow it:", ui::DIM),
                    ui::paint("erebor status", ui::CMD),
                    ui::paint("· stop it:", ui::DIM),
                    ui::paint("erebor gpu tune --stop", ui::CMD)
                );
            }
            Ok(())
        }
    }
}

/// Watts per card, or `off`/`stock` for none.
pub(super) fn parse_limit(s: &str) -> Result<Option<u32>, Fail> {
    match s.trim().to_lowercase().trim_end_matches('w').trim_end() {
        "off" | "stock" | "none" => Ok(None),
        n => match n.parse() {
            Ok(w) if (30..=1000).contains(&w) => Ok(Some(w)),
            _ => fail("invalid_power_limit"),
        },
    }
}

fn show(dir: &Path, json: bool) -> Result<(), Fail> {
    let mut m = Monitor::new();
    let names: Vec<String> = m.detect().gpus.into_iter().map(|g| g.name).collect();
    let live = m.live().gpus;
    let limit = load_config(dir)?.performance.gpu_power_limit_w;
    let needs_allow = erebor_core::gpu_power::needs_allow(&names);
    if json {
        print_json(&json!({"gpus": live, "gpuPowerLimitW": limit, "needsAllow": needs_allow}));
        return Ok(());
    }
    if names.is_empty() {
        println!("{}", ui::paint("No graphics card found.", ui::DIM));
        return Ok(());
    }
    for (i, name) in names.iter().enumerate() {
        let g = live.get(i);
        let watts = |w: Option<f64>| w.map_or(fmt::NA.into(), |w| format!("{w:.0} W"));
        println!(
            "{name} {}",
            ui::paint(
                format!(
                    "· {} · draws {} · limit {} (stock {})",
                    fmt::temp(g.and_then(|g| g.temp_c)),
                    watts(g.and_then(|g| g.power_w)),
                    watts(g.and_then(|g| g.power_limit_w)),
                    watts(g.and_then(|g| g.power_stock_w)),
                ),
                ui::DIM
            )
        );
    }
    row(
        "\nErebor's limit".trim_start(),
        limit.map_or("none, stock power".into(), |w| format!("{w} W per card")),
    );
    if needs_allow {
        println!(
            "{} {}",
            ui::warn("Erebor may not set it yet:"),
            ui::paint("erebor gpu allow", ui::CMD)
        );
    }
    println!(
        "{} {}",
        ui::paint("Change it:", ui::DIM),
        ui::paint("erebor gpu limit <WATTS|off> · erebor gpu tune", ui::CMD)
    );
    Ok(())
}
