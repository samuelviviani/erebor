//! Read-only views: `status`, `logs` and the CSV `export`.

use super::*;
use anstream::{eprintln, println};
use erebor_core::coins::money;

pub(super) fn status(dir: &Path, json: bool) -> Result<(), Fail> {
    let s = ipc::snapshot(dir)?;
    if json {
        print_json(&s);
        return Ok(());
    }
    let info = ipc::call(dir, "agent_info", &Value::Null).unwrap_or(Value::Null);
    let mut state = ui::paint(format!("● {}", fmt::state(&s.state)), ui::state(&s.state));
    if s.demo {
        state += &ui::paint("  DEMO · simulated, nothing is mined", ui::WARN);
    }
    row("State", state);
    if let Some(e) = &s.error {
        row("Error", ui::paint(explain(e).0, ui::ERR));
    }
    if let Some(r) = s.restart_in_secs {
        row("Auto-restart", format!("in {r} s"));
    }
    row(
        "Miner",
        s.miner.as_ref().map_or(fmt::NA.to_string(), |m| {
            format!("{} {}", m.name, m.version.clone().unwrap_or_default())
        }),
    );
    row(
        "Coin",
        format!(
            "{} ({}) · {}{}",
            s.coin_name,
            s.coin,
            s.algo,
            if s.auto_coin { " · auto" } else { "" }
        ),
    );
    row(
        "Pool",
        match &s.pool {
            Some(p) => format!(
                "{p} · {}",
                if s.pool_connected {
                    "connected"
                } else {
                    "connecting"
                }
            ),
            None => format!("{} (configured)", s.pool_id),
        },
    );
    if let Some(r) = &s.held {
        row("", ui::paint(fmt::held(r), ui::WARN));
    }
    row("Hashrate", ui::paint(fmt::hashrate(s.hashrate), ui::BRAND));
    if let Some((m, h)) = fmt::slowed(&s) {
        row("", ui::warn(m));
        if let Some(h) = h {
            row("", format!("→ {}", ui::paint(h, ui::CMD)));
        }
    }
    row(
        "Uptime",
        if s.is_active() {
            fmt::duration(s.uptime_secs)
        } else {
            "-".into()
        },
    );
    row(
        "Shares",
        format!(
            "{} · {}",
            ui::paint(format!("{} accepted", s.accepted), ui::OK),
            ui::paint(
                format!("{} rejected", s.rejected),
                if s.rejected > 0 { ui::WARN } else { ui::DIM }
            )
        ),
    );
    row("Temperature", fmt::temp(s.cpu_temp_c));
    for g in &s.gpus {
        row("", format!("{}: {}", g.name, fmt::temp(g.temp_c)));
    }
    row(
        "Power",
        format!(
            "{}{}",
            fmt::power(s.power_w, &s.power_source),
            s.gpu_power_limit_w
                .map_or(String::new(), |w| format!(" · limit {w} W per card"))
        ),
    );
    row("Earnings", ui::paint(fmt::earnings(&s), ui::BRAND));
    if let Some(e) = &s.earnings {
        if let Some((net, cost)) = e.net_per_day.zip(e.energy_cost_per_day) {
            row(
                "Net",
                format!(
                    "{} {}",
                    ui::paint(
                        format!("≈ {} / day", money(net, &e.currency)),
                        if net < 0.0 { ui::ERR } else { ui::OK }
                    ),
                    ui::paint(
                        format!("(electricity {})", money(cost, &e.currency)),
                        ui::DIM
                    )
                ),
            );
        }
    }
    if let Some(j) = &s.job {
        match &j.error {
            None if !j.done => row(
                "Working on",
                format!("{} · {:.0}%", fmt::job(&j.kind), j.progress * 100.0),
            ),
            Some(e) => row("Last job", ui::paint(explain(e).0, ui::WARN)),
            _ => {}
        }
    }
    if s.dev_fee.enabled {
        row(
            "Dev fee",
            match fmt::dev_fee_session(&s) {
                Some(x) => ui::paint(x, ui::WARN),
                None => format!(
                    "{}% of mining time · 15 min every ~25 h of mining",
                    s.dev_fee.percent
                ),
            },
        );
    }
    if let (Some(b), false) = (&s.start_blocker, s.is_active()) {
        let (m, h) = explain(b);
        row(
            "Cannot start",
            format!(
                "{}{}",
                ui::paint(m, ui::WARN),
                h.map(|h| format!(" → {}", ui::paint(h, ui::CMD)))
                    .unwrap_or_default()
            ),
        );
    }
    if let Some(o) = info["owner"].as_str() {
        row("Engine", format!("{o} · pid {}", info["pid"]));
    }
    let service = autostart::is_installed(autostart::AGENT_LABEL, autostart::Kind::Service);
    row(
        "At startup",
        if service {
            "starts with the computer (erebor service)"
        } else {
            "manual · mine always: erebor service on"
        },
    );
    Ok(())
}

/// CSV from the running engine, or straight from the database when none runs.
pub(super) fn export(dir: &Path, range: i64) -> Result<(), Fail> {
    let csv = match ipc::call(dir, "export_csv", &json!({ "rangeSecs": range })) {
        Ok(v) => v.as_str().unwrap_or_default().to_string(),
        Err(e) if e == "agent_unreachable" => {
            let demo = AppConfig::load(&dir.join("config.json")).demo_mode;
            let db = dir.join(if demo { "erebor-demo.db" } else { "erebor.db" });
            let to = erebor_core::now_unix() + 1;
            erebor_core::store::Store::open(&db)
                .and_then(|s| s.export_csv(to - range, to))
                .map_err(|e| Fail::from(e.to_string()))?
        }
        Err(e) => return Err(e.into()),
    };
    print!("{csv}");
    Ok(())
}

pub(super) fn logs(dir: &Path, follow: bool, json: bool) -> Result<(), Fail> {
    let get = || -> Result<Vec<String>, Fail> {
        Ok(call(dir, "get_logs", Value::Null)?
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect())
    };
    let mut seen = get()?;
    if json && !follow {
        print_json(&seen);
        return Ok(());
    }
    if seen.is_empty() {
        eprintln!(
            "{}",
            ui::paint("The log is empty: it fills while the miner runs.", ui::DIM)
        );
    }
    for l in &seen {
        println!("{l}");
    }
    if !follow {
        return Ok(());
    }
    loop {
        std::thread::sleep(Duration::from_secs(1));
        let now = get()?;
        // The log is a ring buffer: print what follows the last line already shown.
        let new = match seen.last().and_then(|l| now.iter().rposition(|x| x == l)) {
            Some(i) => &now[i + 1..],
            None => &now[..],
        };
        for l in new {
            println!("{l}");
        }
        seen = now;
    }
}
