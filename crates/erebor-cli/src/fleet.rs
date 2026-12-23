//! `erebor devices` and mining on other devices
//! (`erebor start --device rig-01`). Same registry and certificate as the desktop
//! app (`<data dir>/controller.db`, `remote/`): devices paired in one show in the other.
//! Each command connects, does its work and exits; nothing has to keep running.

use crate::{print_json, ui, Fail};
use anstream::println;
use clap::{Args, Subcommand};
use erebor_core::controller::{
    self, Conn, DeviceKind, DeviceRow, Fleet, LocalCall, Mining, OpResult,
};
use erebor_core::ipc;
use erebor_tui::fmt;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

const LICENCE_URL: &str = "https://github.com/samuelviviani/erebor/blob/main/LICENSE.md";

/// Which devices a command acts on. None of them: this computer.
#[derive(Args, Debug, Clone, Default)]
pub struct Target {
    /// Device name or id (repeat for several).
    #[arg(long = "device", short = 'd', value_name = "DEVICE")]
    pub devices: Vec<String>,
    /// Every device.
    #[arg(long)]
    pub all: bool,
}

impl Target {
    pub fn is_set(&self) -> bool {
        !self.devices.is_empty() || self.all
    }
}

#[derive(Subcommand, Debug)]
pub enum DevicesCmd {
    /// Every device with its state (the default).
    List,
    /// Computers running an Erebor agent on this network.
    Discover,
    /// Pair a computer with the code `erebor agent setup` shows on it, from any network.
    Add {
        /// Not needed with the code; an address (host, host:port) pairs over the LAN.
        address: Option<String>,
        /// Pairing code shown by the agent.
        #[arg(long)]
        code: String,
    },
    /// Remove a device (an agent also forgets this computer).
    Remove { device: String },
    /// State of the selected devices (default: all).
    Status {
        #[command(flatten)]
        target: Target,
    },
    /// Everything known about one device: state, hardware, configuration, capabilities.
    Inspect { device: String },
    /// The miner log of a computer.
    Logs { device: String },
    /// Rename a device.
    Rename { device: String, name: String },
    /// Export devices and settings as JSON (no private key).
    Export,
    /// Import an export (merged with what is here).
    Import { file: std::path::PathBuf },
    /// Alerts and operations, newest first.
    Events {
        #[arg(long, default_value_t = 50)]
        limit: i64,
    },
}

pub fn open(dir: &Path) -> Result<Arc<Fleet>, Fail> {
    let d = dir.to_path_buf();
    let local: LocalCall = Arc::new(move |c, a| ipc::call(&d, c, a));
    Fleet::open(dir, Some(local)).map_err(Fail::from)
}

fn conn(c: Conn) -> String {
    let (s, st) = match c {
        Conn::Online => ("online", ui::OK),
        Conn::Connecting => ("connecting", ui::WARN),
        Conn::Unauthorized => ("unauthorized", ui::ERR),
        Conn::Unreachable => ("unreachable", ui::ERR),
        Conn::Offline => ("offline", ui::DIM),
    };
    ui::paint(format!("{s:<12}"), st)
}

fn mining_s(m: Mining) -> String {
    let (s, st) = match m {
        Mining::Mining => ("mining", ui::OK.bold()),
        Mining::Error => ("error", ui::ERR),
        Mining::Starting => ("starting", ui::WARN),
        Mining::Stopping => ("stopping", ui::WARN),
        Mining::Maintenance => ("maintenance", ui::WARN),
        Mining::Idle => ("idle", ui::DIM),
    };
    ui::paint(format!("{s:<11}"), st)
}

fn kind_s(k: DeviceKind) -> &'static str {
    match k {
        DeviceKind::LocalPc => "this PC",
        DeviceKind::RemotePc => "PC",
        DeviceKind::Server => "server",
        DeviceKind::GpuRig => "GPU rig",
        DeviceKind::CpuRig => "CPU rig",
    }
}

fn cut(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        format!("{s:<n$}")
    } else {
        format!("{}…", s.chars().take(n - 1).collect::<String>())
    }
}

fn table(rows: &[DeviceRow]) {
    println!(
        "{}",
        ui::paint(
            format!(
                "{:<20} {:<8} {:<12} {:<11} {:>12} {:<10} {:>6} {:>7} {}",
                "NAME",
                "KIND",
                "CONNECTION",
                "MINING",
                "HASHRATE",
                "ALGO",
                "TEMP",
                "POWER",
                "ISSUE"
            ),
            ui::DIM
        )
    );
    // Problems first, like the console: what needs looking at is never below the fold.
    let mut rows: Vec<&DeviceRow> = rows.iter().collect();
    rows.sort_by_key(|r| match r.issue.as_ref().map(|i| i.level.as_str()) {
        Some("err") => 0,
        Some(_) => 1,
        None => 2,
    });
    for r in rows {
        let issue = erebor_tui::devices::issue(r).map_or(String::new(), |(t, err)| {
            ui::paint(t, if err { ui::ERR } else { ui::WARN })
        });
        println!(
            "{} {:<8} {} {} {:>12} {:<10} {:>6} {:>7} {issue}{}",
            cut(&r.name, 20),
            kind_s(r.kind),
            conn(r.conn),
            mining_s(r.mining),
            r.hashrate.map_or("—".into(), |h| fmt::hashrate(Some(h))),
            cut(r.algo.as_deref().unwrap_or("—"), 10),
            r.temp_c.map_or("—".into(), |t| format!("{t:.0}°C")),
            r.power_w.map_or("—".into(), |w| format!("{w:.0} W")),
            if r.simulated {
                ui::paint(" (simulated)", ui::WARN)
            } else {
                String::new()
            },
        );
    }
}

fn overview(f: &Fleet, rows: &[DeviceRow]) {
    let o = f.overview(rows);
    println!(
        "{} · {} online · {} offline · {} mining · {:.0} W",
        ui::devices(&o["total"]),
        o["online"],
        o["offline"],
        o["mining"],
        o["powerW"].as_f64().unwrap_or(0.0)
    );
    for h in o["hashrate"].as_array().into_iter().flatten() {
        println!(
            "  {:<10} {} on {}",
            h["algo"].as_str().unwrap_or(""),
            fmt::hashrate(h["hashrate"].as_f64()),
            ui::devices(&h["devices"])
        );
    }
    for m in o["money"].as_array().into_iter().flatten() {
        let v = |k: &str| m[k].as_f64().map_or("n/a".into(), |x| format!("{x:.2}"));
        println!(
            "  per day (estimate, {}): revenue {} · electricity {} · net {}",
            m["currency"].as_str().unwrap_or(""),
            v("revenueDay"),
            v("costDay"),
            v("netDay")
        );
    }
    if o["simulated"].as_u64().unwrap_or(0) > 0 {
        println!(
            "{}",
            ui::warn(format!(
                "{} simulated: the values are not real.",
                ui::devices(&o["simulated"])
            ))
        );
    }
}

/// Per-device results; exit code 4 when some failed.
fn results(res: &[OpResult], json: bool) -> Result<(), Fail> {
    if json {
        print_json(&res);
    } else {
        for r in res {
            let mark = match r.state.as_str() {
                "completed" => ui::paint("✓", ui::OK),
                _ => ui::paint("✗", ui::ERR),
            };
            println!(
                "{mark} {:<20} {:<12} {}",
                cut(&r.name, 20),
                r.state,
                r.error
                    .as_deref()
                    .map_or(String::new(), |e| fmt::explain(e).0)
            );
        }
    }
    if res.iter().any(|r| r.state != "completed") {
        std::process::exit(4);
    }
    Ok(())
}

fn select(f: &Fleet, t: &Target) -> Result<Vec<controller::DeviceRec>, Fail> {
    let all = t.all || !t.is_set();
    Ok(f.select(&t.devices, all)?)
}

/// `erebor start|stop|restart|status` with --device or --all.
pub fn mining(dir: &Path, action: &str, t: &Target, json: bool) -> Result<(), Fail> {
    let f = open(dir)?;
    let devs = select(&f, t)?;
    if action == "status" {
        f.refresh_once();
        let ids: Vec<&str> = devs.iter().map(|d| d.id.as_str()).collect();
        let rows: Vec<DeviceRow> = f
            .rows()
            .into_iter()
            .filter(|r| ids.contains(&r.id.as_str()))
            .collect();
        if json {
            print_json(&rows);
        } else {
            table(&rows);
        }
        return Ok(());
    }
    results(&f.mining(&devs, action), json)
}

pub fn devices(dir: &Path, cmd: Option<DevicesCmd>, json: bool) -> Result<(), Fail> {
    let f = open(dir)?;
    match cmd.unwrap_or(DevicesCmd::List) {
        DevicesCmd::List => {
            f.refresh_once();
            let rows = f.rows();
            if json {
                print_json(
                    &json!({"overview": f.overview(&rows), "licence": f.licence(&rows), "devices": rows}),
                );
            } else if rows.is_empty() {
                println!("No devices yet. On the computer to add, get a code:");
                println!("  {}", ui::paint("erebor agent setup", ui::CMD));
                println!("then here:");
                println!(
                    "  {}",
                    ui::paint("erebor devices add --code <CODE>", ui::CMD)
                );
            } else {
                overview(&f, &rows);
                println!();
                table(&rows);
                let l = f.licence(&rows);
                if l["devices"].as_u64() > l["free"].as_u64() {
                    println!(
                        "\nErebor is free on up to {} devices; this setup has {}: it needs a commercial licence.\n{LICENCE_URL}",
                        l["free"], l["devices"]
                    );
                }
            }
        }
        DevicesCmd::Status { target } => return mining(dir, "status", &target, json),
        DevicesCmd::Discover => {
            let found = controller::discover(&f)?;
            if json {
                print_json(&found);
            } else {
                let list = found.as_array().cloned().unwrap_or_default();
                if list.is_empty() {
                    println!("No agent answered. Agents on other networks (VPN) don't answer broadcasts: add them by address.");
                }
                for x in list {
                    let a = &x["found"];
                    println!(
                        "{:<22} {:<20} v{:<8} {}",
                        a["address"].as_str().unwrap_or(""),
                        cut(a["name"].as_str().unwrap_or(""), 20),
                        a["version"].as_str().unwrap_or(""),
                        if x["paired"] == true {
                            "paired"
                        } else if a["pairing"] == true {
                            "waiting for a code"
                        } else {
                            ""
                        }
                    );
                }
            }
        }
        DevicesCmd::Add { address, code } => {
            let d = f.add_agent(address.as_deref().unwrap_or(""), &code, None)?;
            if json {
                print_json(&d);
            } else {
                println!("{}", ui::ok(format!("Paired: {}", d.name)));
                println!(
                    "Fingerprint {} pinned. Mining on it keeps going when this computer is off.",
                    erebor_core::remote::short_fp(d.fingerprint.as_deref().unwrap_or(""))
                );
            }
        }
        DevicesCmd::Remove { device } => {
            f.remove(&device)?;
            if json {
                print_json(&json!({"removed": device}));
            } else {
                println!("{}", ui::ok(format!("Removed {device}.")));
            }
        }
        DevicesCmd::Inspect { device } => {
            f.refresh_once();
            let d = f.device(&device)?;
            let row = f.rows().into_iter().find(|r| r.id == d.id);
            let detail = json!({"config": f.config(&d.id).ok(), "telemetry": f.query(&d.id, "telemetry", &Value::Null).ok()});
            print_json(&json!({"device": d, "state": row, "detail": detail}));
        }
        DevicesCmd::Logs { device } => {
            let v = f.query(&device, "logs", &Value::Null)?;
            if json {
                print_json(&v);
            } else {
                for l in v.as_array().into_iter().flatten() {
                    println!("{}", l.as_str().unwrap_or(""));
                }
            }
        }
        DevicesCmd::Rename { device, name } => {
            f.rename(&device, &name)?;
            println!("{}", ui::ok(format!("Renamed to {name}.")));
        }
        DevicesCmd::Export => print_json(&f.export()),
        DevicesCmd::Import { file } => {
            let text = std::fs::read_to_string(&file).map_err(|e| Fail::from(e.to_string()))?;
            let v: Value =
                serde_json::from_str(&text).map_err(|_| Fail::from("not_an_export".to_string()))?;
            let r = f.import(&v)?;
            if json {
                print_json(&r);
            } else {
                println!(
                    "{}",
                    ui::ok(format!("Imported {}.", ui::devices(&r["added"])))
                );
            }
        }
        DevicesCmd::Events { limit } => {
            let ev = f.events(0, limit);
            if json {
                print_json(&ev);
            } else {
                for e in ev {
                    let when = chrono_time(e.ts);
                    println!(
                        "{when}  {:<7} {:<20} {} {}",
                        e.level,
                        cut(e.device_name.as_deref().unwrap_or("—"), 20),
                        e.code,
                        e.detail.unwrap_or_default()
                    );
                }
            }
        }
    }
    Ok(())
}

fn chrono_time(ts: i64) -> String {
    let age = erebor_core::now_unix() - ts;
    if age < 60 {
        format!("{age:>3}s ago")
    } else if age < 3600 {
        format!("{:>3}m ago", age / 60)
    } else if age < 86_400 {
        format!("{:>3}h ago", age / 3600)
    } else {
        format!("{:>3}d ago", age / 86_400)
    }
}
