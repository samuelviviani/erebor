//! What this computer can earn (`erebor estimate`) and how far the next payout is
//! (`erebor payout`). The figures are the engine's, the same the app shows.

use super::*;
use anstream::println;
use erebor_core::coins::{money, Device};
use erebor_core::engine::{self, Assumptions};
use erebor_core::payouts::coin_amount;

#[derive(clap::Args, Debug, Clone, Default)]
pub(crate) struct EstimateArgs {
    /// What a kWh costs you (default: the price in the settings).
    #[arg(long, value_name = "PRICE")]
    price: Option<f64>,
    /// Hours a day it would mine.
    #[arg(long, value_name = "HOURS")]
    hours: Option<f64>,
    /// Watts of the rest of the computer, if it stays on only to mine.
    #[arg(long, value_name = "WATTS")]
    other_watts: Option<f64>,
    /// USD, EUR, GBP, JPY… (default: the one in the settings).
    #[arg(long, value_name = "CODE")]
    currency: Option<String>,
}

/// From the running engine, else worked out here: nothing is started for it.
fn ask(dir: &Path, a: &Assumptions) -> Result<Value, Fail> {
    let args = json!({"pricePerKwh": a.price_per_kwh, "hoursPerDay": a.hours_per_day,
        "otherWatts": a.other_watts, "noPrice": a.no_price, "currency": a.currency});
    match ipc::call(dir, "discover", &args) {
        Err(e) if e == "agent_unreachable" => Ok(json!(engine::look(dir, a).map_err(Fail::from)?)),
        r => r.map_err(Fail::from),
    }
}

pub(super) fn estimate(dir: &Path, o: EstimateArgs, json: bool) -> Result<(), Fail> {
    let a = Assumptions {
        price_per_kwh: o.price,
        hours_per_day: o.hours,
        other_watts: o.other_watts,
        currency: o.currency.map(|c| c.to_ascii_uppercase()),
        ..Default::default()
    };
    let d = ask(dir, &a)?;
    if json {
        print_json(&d);
    } else {
        print_estimate(&d);
    }
    Ok(())
}

/// The guided setup's first answer. A failure is said and the setup goes on.
pub(crate) fn print_first(dir: &Path, energy: &erebor_core::config::Energy) {
    let a = Assumptions {
        no_price: energy.price_per_kwh.is_none(),
        price_per_kwh: energy.price_per_kwh,
        currency: Some(energy.currency.clone()),
        ..Default::default()
    };
    match ask(dir, &a) {
        Ok(d) => print_estimate(&d),
        Err(e) => row("Estimate", ui::paint(explain(&e.code).0, ui::WARN)),
    }
}

fn known(how: &Value) -> &'static str {
    match how.as_str() {
        Some("measured") => "measured here",
        Some("simulated") => "simulated",
        Some("estimated") => "typical for this model",
        _ => "unknown",
    }
}

/// `d`: an `engine::Discovery`. Also printed by the guided setup.
pub(crate) fn print_estimate(d: &Value) {
    let cur = d["currency"].as_str().unwrap_or("EUR");
    let cash = |v: &Value| v.as_f64().map(|v| money(v, cur));
    if d["demo"] == true {
        row("", ui::paint("DEMO · simulated figures", ui::WARN));
    }
    let gpu = d["device"] == json!(Device::Gpu);
    for c in d["cards"].as_array().into_iter().flatten() {
        let name = c["name"].as_str().unwrap_or("?");
        let note = if c["counted"] == true {
            String::new()
        } else {
            ui::paint("  not counted: no figures for this model", ui::WARN)
        };
        row("Graphics card", format!("{name}{note}"));
    }
    if let Some(why) = d["missing"].as_str() {
        row("Estimate", ui::paint(missing(why), ui::WARN));
        return;
    }
    let best = &d["coins"][0];
    let hours = d["hoursPerDay"].as_f64().unwrap_or(24.0);
    match best["net"].as_f64() {
        Some(net) => {
            let text = format!("{} a month", money(net, cur));
            row(
                "Net",
                ui::paint(text, if net < 0.0 { ui::ERR } else { ui::OK }),
            );
        }
        None => {
            let why = if d["pricePerKwh"].is_null() {
                "unknown until you say what a kWh costs: --price 0.25"
            } else if best["watts"].is_null() {
                "unknown: nothing says what it draws. Give it yourself: --other-watts 120"
            } else {
                "unknown: no exchange rate for this currency right now"
            };
            row("Net", ui::paint(why, ui::WARN));
        }
    }
    row(
        "Mined",
        format!(
            "{} a month after fees · {:.0} sat",
            cash(&best["value"]).unwrap_or(fmt::NA.into()),
            best["btc"].as_f64().unwrap_or(0.0) * 1e8
        ),
    );
    if let Some(cost) = cash(&best["energyCost"]) {
        row("Electricity", format!("{cost} a month"));
    }
    if let Some(w) = best["watts"].as_f64() {
        let part = if best["draw"].is_null() {
            "as you said"
        } else {
            known(&best["draw"])
        };
        let what = if gpu { "graphics cards" } else { "processor" };
        let other = d["otherWatts"].as_f64().unwrap_or(0.0);
        let rest = if best["draw"].is_null() {
            String::new()
        } else if d["wholeComputer"] == true {
            "the whole computer · ".into()
        } else if other > 0.0 {
            format!("{what}, plus {other:.0} W for the rest · ")
        } else {
            format!("{what} only, not the whole computer · ")
        };
        row("Draw", format!("{w:.0} W ({rest}{part})"));
    }
    if let Some(p) = cash(&best["breakEven"]) {
        row("Breaks even at", format!("{p} per kWh"));
    }
    row(
        "Best coin",
        format!(
            "{} · {} ({})",
            best["coin"]["name"].as_str().unwrap_or("?"),
            fmt::hashrate(best["hashrate"].as_f64()),
            known(&best["speed"])
        ),
    );
    let fee = |k: &str| best[k].as_f64().unwrap_or(0.0);
    row(
        "Fees counted",
        format!(
            "pool {}% · miner {}% · Erebor {}%",
            fee("poolFeePercent"),
            fee("minerFeePercent"),
            fee("ereborFeePercent")
        ),
    );
    let tuned = if best["draw"] == "estimated" {
        " The draw is that of a card tuned for mining: untouched, it takes more."
    } else {
        ""
    };
    let old = if d["marketStale"] == true {
        " Prices are over an hour old."
    } else {
        ""
    };
    println!(
        "\n{}",
        ui::paint(
            format!(
                "At today's prices and difficulty, {hours} hours a day for 30 days: they change every day.{tuned}{old}"
            ),
            ui::DIM
        )
    );
}

fn missing(why: &str) -> &'static str {
    match why {
        "loading" => "market data is on its way: try again in a few seconds",
        "offline" => "no market data: check the connection and try again",
        "unknown_gpu" => "this graphics card isn't in the table: mine for a few minutes to measure it",
        "unsupported_gpu" => "this graphics card can't mine any of the coins Erebor supports",
        "not_measured" => {
            "nobody can tell a processor's speed from its name: mine for a few minutes to measure it"
        }
        _ => "this computer can't mine any of the coins Erebor supports",
    }
}

pub(super) fn payout(dir: &Path, balance: Option<f64>, json: bool) -> Result<(), Fail> {
    let mut list = call(dir, "payouts", Value::Null)?;
    if let Some(amount) = balance {
        // The one whose balance only the person can read.
        let by_hand: Vec<&Value> = list
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| p["current"] == true && p["api"] == "none")
            .collect();
        let [p] = by_hand[..] else {
            return Err("payout_known".to_string().into());
        };
        list = call(
            dir,
            "sync_payout",
            json!({"key": p["key"], "amount": amount}),
        )?;
    }
    // A first look at a pool takes a moment.
    let waiting = |l: &Value| {
        l.as_array()
            .into_iter()
            .flatten()
            .any(|p| p["api"] != "none" && p["balance"].is_null() && p["error"].is_null())
    };
    let until = Instant::now() + Duration::from_secs(12);
    while waiting(&list) && Instant::now() < until {
        std::thread::sleep(Duration::from_secs(1));
        list = call(dir, "payouts", Value::Null)?;
    }
    if json {
        print_json(&list);
        return Ok(());
    }
    let list = list.as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        println!("No payout yet: {}", explain("wallet_missing").0);
    }
    for (i, p) in list.iter().enumerate() {
        if i > 0 {
            println!();
        }
        print_payout(p);
    }
    Ok(())
}

fn print_payout(p: &Value) {
    let cur = p["currency"].as_str().unwrap_or("?");
    let coins = |v: f64| format!("{} {cur}", coin_amount(v));
    let worth = |v: f64| {
        p["price"].as_f64().map_or(String::new(), |x| {
            let c = p["priceCurrency"].as_str().unwrap_or("EUR");
            ui::paint(format!(" ≈ {}", money(v * x, c)), ui::DIM)
        })
    };
    let past = if p["current"] == true {
        ""
    } else {
        " · used before"
    };
    row(
        "Payout",
        format!("{} · {cur}{past}", p["name"].as_str().unwrap_or("?")),
    );
    if p["simulated"] == true {
        row("", ui::paint("DEMO · simulated", ui::WARN));
    }
    match (p["balance"].as_f64(), p["estimate"].as_f64()) {
        (Some(b), _) => row(
            "Balance",
            format!("{}{} · from the pool", coins(b), worth(b)),
        ),
        (None, Some(e)) => row(
            "Estimate",
            format!("{}{} · not confirmed by the pool", coins(e), worth(e)),
        ),
        _ => row("Balance", ui::paint("not known yet", ui::DIM)),
    }
    if let Some(u) = p["unconfirmed"].as_f64() {
        row("Unconfirmed", coins(u));
    }
    if !p["error"].is_null() {
        row(
            "",
            ui::paint("the pool didn't answer the last time", ui::WARN),
        );
    }
    if let Some(t) = p["threshold"].as_f64() {
        let what = if p["manual"] == true {
            "least you can withdraw"
        } else {
            "paid by itself from here"
        };
        row("Minimum", format!("{} · {what}", coins(t)));
    }
    if let Some(g) = p["progress"].as_object() {
        let pc = g["percent"].as_f64().unwrap_or(0.0);
        let full = (pc / 5.0).clamp(0.0, 20.0) as usize;
        let bar = format!("{}{}", "█".repeat(full), "░".repeat(20 - full));
        row(
            "Progress",
            format!("{} {pc:.2}%", ui::paint(bar, ui::BRAND)),
        );
        let left = g["remaining"].as_f64().unwrap_or(0.0);
        let when = match g["etaDays"].as_f64() {
            Some(d) if d < 1.0 => "within a day".into(),
            Some(d) if d > 3650.0 => "over ten years at this pace".into(),
            Some(d) => format!("in about {:.0} days", d.round().max(1.0)),
            None => "nothing coming in lately".into(),
        };
        if left > 0.0 {
            row("To go", format!("{} · {when}", coins(left)));
        } else {
            row(
                "",
                if p["balance"].is_null() {
                    "By this estimate the minimum is reached: check the balance on its site.".into()
                } else {
                    ui::ok("Minimum reached. The payment itself is still to come.")
                },
            );
        }
    }
    if let Some(x) = p["payments"].as_array().and_then(|l| l.first()) {
        row(
            "Last payment",
            coins(x["amount"].as_f64().unwrap_or_default()),
        );
    }
    if p["api"] == "none" && p["current"] == true {
        row(
            "",
            ui::paint(
                "Copy the balance from its site: erebor payout --balance <AMOUNT>",
                ui::DIM,
            ),
        );
    }
}
