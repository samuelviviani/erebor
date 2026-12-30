//! Notifications for problems that need the person (warnings and errors Erebor can't
//! fix by itself): the texts, shared by the desktop app's system notifications, the
//! Telegram bot and the webhook the user may set up.
//! Outgoing only: nothing listens.

use crate::config::Notify;
use std::time::Duration;

/// The same problem of the same computer is sent again only after this long.
pub const REPEAT: Duration = Duration::from_secs(6 * 3600);

/// What counts as the same message: the code; a payout with its amount, each is news.
pub fn repeat_key(code: &str, detail: Option<&str>) -> String {
    if is_news(code) {
        format!("{code}:{}", detail.unwrap_or(""))
    } else {
        code.into()
    }
}

/// "40% of normal" → "40".
fn percent(d: &str) -> Option<&str> {
    let end = d.find('%')?;
    let start = d[..end]
        .rfind(|c: char| !c.is_ascii_digit())
        .map_or(0, |i| i + 1);
    (start < end).then(|| &d[start..end])
}

/// A problem of this computer as a person reads it in a notification: a short title and
/// one or two plain sentences (what happened, what Erebor does or what to do). `None` when
/// Erebor handles it by itself (the miner restarted, a backup pool, a retry later): the
/// app's list still shows it, nothing is pushed. Raw errors never go in, the app has them.
pub fn message(code: &str, detail: Option<&str>) -> Option<(String, String)> {
    let d = detail.unwrap_or("");
    let (title, body): (&str, String) = match code {
        // Erebor deals with these by itself.
        "miner_crashed" | "hashrate_dropped" | "pool_failover" | "pool_primary_retry"
        | "switch_failed_restarting" | "miner_update_failed" => return None,
        "restart_failed" => (
            "Mining has stopped",
            "The miner can't start again by itself. Open Erebor to see why.".into(),
        ),
        "blocked_by_antivirus" => (
            "Your antivirus blocked the miner",
            "It happens to every mining program, official ones included. Open Erebor: it explains why and unblocks it in one click.".into(),
        ),
        "stopped_overheat" => (
            "Mining stopped: too hot",
            format!("The computer reached {d}. Let it cool down, then start mining again from Erebor."),
        ),
        "temperature_high" => (
            "The computer is very hot",
            format!("It is at {d}. Check that the fans and air vents are clear."),
        ),
        "hashrate_low" => (
            "Mining slower than usual",
            match percent(d) {
                Some(p) => format!("For half an hour it has run at {p}% of its normal speed. Heat, the screen being on or other programs using the graphics card can cause it."),
                None => "For half an hour it has run slower than normal. Heat, the screen being on or other programs using the graphics card can cause it.".into(),
            },
        ),
        "hashrate_doubtful" => (
            "A coin mines slower than expected",
            format!("{d} of what this card usually does. Check the clocks set outside Erebor, then measure it again."),
        ),
        "other_miner" => (
            "Another miner is using this computer",
            format!("{d} runs outside Erebor: they share the hardware and both earn less. Stop it if you don't need it."),
        ),
        "gpu_limit_ignored" => {
            // "180 W / 200 W": Erebor's limit, the one the driver enforces.
            let (w, l) = d.split_once(" / ").unwrap_or((d, ""));
            let n = w.trim_end_matches(" W");
            (
                "The power limit isn't applied",
                format!("You set {w}, but the card runs at {l}: the driver didn't apply it (it needs an administrator) or another program changed it. Apply it yourself, as administrator: nvidia-smi -pl {n}"),
            )
        }
        "gpu_power_capped" => {
            // "160 W / 200 W": the limit now, the card's stock one.
            let (l, s) = d.split_once(" / ").unwrap_or((d, ""));
            let s = s.trim_end_matches(" W");
            (
                "The graphics card is held back",
                format!("It runs at {l} instead of its stock {s} W, a limit set outside Erebor: it earns less. If you didn't mean it, as administrator: nvidia-smi -pl {s}"),
            )
        }
        "miner_api_unreachable" => (
            "The miner isn't responding",
            "Erebor can't read its figures any more. If it goes on, stop and start mining again.".into(),
        ),
        "miner_install_failed" => (
            "The miner didn't install",
            "The chosen coin needs it, so mining stays stopped. Check the connection and try again from Erebor.".into(),
        ),
        "storage_error" => (
            "Erebor can't save",
            "Mining data isn't being saved on this computer. Check that the disk isn't full.".into(),
        ),
        "schedule_start_failed" => (
            "Scheduled mining didn't start",
            "Mining didn't start at the time you set. Open Erebor to see why.".into(),
        ),
        "hibernating_soon" => (
            "This computer goes to sleep in a minute",
            "Its mining hours are over. Move the mouse or open Erebor to keep it on.".into(),
        ),
        "hibernate_failed" => (
            "The computer didn't go to sleep",
            "It stays on until its next mining hours. Open Erebor to see why.".into(),
        ),
        // "0.00076 BTC · unMineable": the amount, and who holds it.
        "payout_reached" => (
            "Your next payout is ready",
            format!("The pool confirms your balance reached its minimum: {d}. The payment itself is still to come."),
        ),
        "payout_reached_estimate" => (
            "You may have reached the minimum payout",
            format!("By Erebor's estimate: {d}. Check your balance there before withdrawing."),
        ),
        "payout_sent" => (
            "The pool sent you a payment",
            format!("{d}. It can take a while to show up in your wallet."),
        ),
        "test" => (
            "Notifications are on",
            "Problems that need your attention will show up here.".into(),
        ),
        // A code this version doesn't know: still something a person understands.
        _ => (
            "Erebor needs a look",
            "Something isn't right with mining. Open Erebor for the details.".into(),
        ),
    };
    Some((title.into(), body))
}

/// Another device's alert (`controller` events), like `message`: the caller puts the
/// device's name in the title.
pub fn device_message(code: &str, detail: Option<&str>) -> Option<(String, String)> {
    let d = detail.unwrap_or("");
    let (title, body): (&str, String) = match code {
        "device_offline" => (
            "Not answering any more",
            "It may be off or offline. Mining on it doesn't depend on this computer.".into(),
        ),
        "auth_failed" => (
            "No longer accepts this computer",
            "The pairing was revoked or its key changed: pair it again from Devices.".into(),
        ),
        "miner_stopped" => (
            "Mining has stopped",
            "It wasn't stopped from here. Open it in Erebor to see why.".into(),
        ),
        "power_high" => (
            "Drawing more power than usual",
            format!("It draws {d}. Check its power settings."),
        ),
        "rejected_high" => (
            "Many rejected shares",
            "The pool is discarding part of the work: check the pool and the connection.".into(),
        ),
        "pool_unreachable" => (
            "The pool isn't answering",
            "Work isn't paid without a pool: check the connection or the chosen pool.".into(),
        ),
        _ => return message(code, detail),
    };
    Some((title.into(), body))
}

/// One message for a burst of device problems (`(device name, code, detail)`): the device's
/// own text when there is one, else each problem with the devices it hit (first 8 names).
pub fn device_digest(items: &[(String, String, Option<String>)]) -> Option<(String, String)> {
    let known: Vec<_> = items
        .iter()
        .filter_map(|(name, code, detail)| {
            device_message(code, detail.as_deref()).map(|m| (name, code, m))
        })
        .collect();
    match known.as_slice() {
        [] => None,
        [(name, _, (headline, body))] => Some((format!("{name} · {headline}"), body.clone())),
        _ => {
            let mut codes: Vec<(&String, &String, Vec<&String>)> = vec![];
            for (name, code, (headline, _)) in &known {
                match codes.iter_mut().find(|c| c.0 == *code) {
                    Some(c) => c.2.push(name),
                    None => codes.push((code, headline, vec![name])),
                }
            }
            let devices: std::collections::HashSet<_> = known.iter().map(|k| k.0).collect();
            let title = format!(
                "Erebor · {} problems on {} devices",
                known.len(),
                devices.len()
            );
            let body = codes
                .iter()
                .map(|(_, headline, names)| {
                    let shown: Vec<&str> = names.iter().take(8).map(|n| n.as_str()).collect();
                    let more = names.len().saturating_sub(8);
                    let more = if more > 0 {
                        format!(" (+{more})")
                    } else {
                        String::new()
                    };
                    format!("{headline} ({}): {}{more}", names.len(), shown.join(", "))
                })
                .collect::<Vec<_>>()
                .join("\n");
            Some((title, body))
        }
    }
}

/// The previous calendar month (local time): label `YYYY-MM`, its name, and
/// its start and end as unix seconds.
pub fn last_month() -> (String, String, i64, i64) {
    use chrono::{Datelike, Local, TimeZone};
    let now = Local::now();
    let (y, m) = if now.month() == 1 {
        (now.year() - 1, 12)
    } else {
        (now.year(), now.month() - 1)
    };
    let start = |y: i32, m: u32| {
        Local
            .with_ymd_and_hms(y, m, 1, 0, 0, 0)
            .earliest()
            .map_or(0, |d| d.timestamp())
    };
    let name = MONTHS[m as usize - 1];
    (
        format!("{y}-{m:02}"),
        format!("{name} {y}"),
        start(y, m),
        start(now.year(), now.month()),
    )
}

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

/// One line about a month of mining from `get_stats` (`earnings`), or `None` when nothing
/// was mined. "≈" unless the pool credited it all.
pub fn month_summary(month: &str, earnings: &serde_json::Value, currency: &str) -> Option<String> {
    let e = earnings;
    if e["miningSecs"].as_f64().unwrap_or(0.0) <= 0.0 {
        return None;
    }
    let money = |k: &str| e[k].as_f64().map(|v| crate::coins::money(v, currency));
    let net = e["netBtc"].as_f64().unwrap_or(0.0);
    let sats = (net * 1e8).round() as i64;
    let about = if e["confirmedBtc"].as_f64().unwrap_or(0.0) >= net * 0.99 {
        ""
    } else {
        "≈ "
    };
    let mut s = format!("{month}: mined {about}{sats} sat");
    for (before, key, after) in [
        (" (", "netValue", ")"),
        (", electricity ", "energyCost", ""),
        (", net ", "netProfit", ""),
    ] {
        if let Some(v) = money(key) {
            s += &format!("{before}{v}{after}");
        }
    }
    Some(s)
}

/// Worth a notification although it is not a problem: a payout, the computer going off.
pub fn is_news(code: &str) -> bool {
    code.starts_with("payout_") || code == "hibernating_soon"
}

/// A Telegram bot or a webhook is set up.
pub fn has_channels(n: &Notify) -> bool {
    (!n.telegram_token.is_empty() && !n.telegram_chat.is_empty()) || !n.webhook.is_empty()
}

/// Send to the Telegram bot and the webhook that are set up. `event` goes into the
/// webhook's JSON as is (device, code, level…), next to `title` and `body`.
pub fn send(n: &Notify, title: &str, body: &str, event: &serde_json::Value) -> Result<(), String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();
    let mut result = Ok(());
    let mut keep = |e: Option<String>| {
        if let (Some(e), Ok(())) = (e, &result) {
            result = Err(e);
        }
    };
    if !n.telegram_token.is_empty() && !n.telegram_chat.is_empty() {
        let url = format!(
            "https://api.telegram.org/bot{}/sendMessage",
            n.telegram_token
        );
        let r = agent.post(&url).send_json(serde_json::json!({
            "chat_id": n.telegram_chat,
            "text": format!("{title}\n{body}"),
        }));
        keep(r.err().map(telegram_error));
    }
    if !n.webhook.is_empty() {
        let mut msg = serde_json::json!({"source": "erebor", "title": title, "body": body});
        if let (Some(m), Some(e)) = (msg.as_object_mut(), event.as_object()) {
            m.extend(e.clone());
        }
        keep(
            agent
                .post(&n.webhook)
                .send_json(msg)
                .err()
                .map(|e| match e {
                    ureq::Error::Status(c, _) => format!("webhook: HTTP {c}"),
                    ureq::Error::Transport(_) => "webhook_unreachable".into(),
                }),
        );
    }
    result
}

/// An error code the UI translates, or Telegram's own reason. Never ureq's text: it holds
/// the URL, and so the bot token.
fn telegram_error(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401 | 404, _) => "telegram_token".into(),
        ureq::Error::Status(c, r) => {
            let why = r
                .into_json::<serde_json::Value>()
                .ok()
                .and_then(|v| v["description"].as_str().map(String::from))
                .unwrap_or_else(|| format!("HTTP {c}"));
            if why.contains("chat not found") || why.contains("bot can't initiate") {
                "telegram_chat".into()
            } else {
                format!("Telegram: {why}")
            }
        }
        ureq::Error::Transport(_) => "telegram_unreachable".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_of_device_problems_is_one_message() {
        let it = |n: &str, c: &str| (n.to_string(), c.to_string(), None);
        let (t, b) = device_digest(&[it("A-01", "device_offline")]).unwrap();
        assert_eq!(t, "A-01 · Not answering any more");
        assert!(b.contains("may be off"));
        let mut many: Vec<_> = (1..=11)
            .map(|i| it(&format!("A-{i:02}"), "device_offline"))
            .collect();
        many.push(it("B-01", "rejected_high"));
        let (t, b) = device_digest(&many).unwrap();
        assert_eq!(t, "Erebor · 12 problems on 12 devices");
        assert!(
            b.starts_with("Not answering any more (11): A-01, A-02"),
            "{b}"
        );
        assert!(b.contains("A-08 (+3)") && !b.contains("A-09"), "{b}");
        assert!(b.contains("Many rejected shares (1): B-01"), "{b}");
        assert_eq!(device_digest(&[]), None);
    }

    #[test]
    fn messages_are_plain_and_never_raw_errors() {
        let (t, b) = message("hashrate_low", Some("40% of normal")).unwrap();
        assert_eq!(t, "Mining slower than usual");
        assert!(b.contains("at 40%") && !b.contains("40% of normal"), "{b}");
        // Raw errors stay out of the notification.
        let (_, b) = message("restart_failed", Some("spawn failed: os error 2")).unwrap();
        assert!(!b.contains("os error"));
        // What Erebor fixes by itself is not pushed.
        assert_eq!(message("miner_crashed", Some("exit 1")), None);
        assert_eq!(message("switch_failed_restarting", None), None);
        assert!(message("new_code", Some("x"))
            .unwrap()
            .1
            .contains("Open Erebor"));
        let e = serde_json::json!({"miningSecs": 3600.0, "netBtc": 0.00012345, "netValue": 7.5,
            "energyCost": 2.25, "netProfit": 5.25});
        assert_eq!(
            month_summary("October 2026", &e, "EUR").unwrap(),
            "October 2026: mined ≈ 12345 sat (€7.50), electricity €2.25, net €5.25"
        );
        assert_eq!(
            month_summary("May", &serde_json::json!({"miningSecs": 0}), "EUR"),
            None
        );
        assert_eq!(
            device_message("temperature_high", Some("92 °C")).unwrap().1,
            "It is at 92 °C. Check that the fans and air vents are clear."
        );
        let (_, b) = device_message("device_offline", Some("connection refused")).unwrap();
        assert!(!b.contains("refused"));
    }

    #[test]
    fn outside_problems_say_what_to_do() {
        let (_, b) = message("gpu_power_capped", Some("160 W / 200 W")).unwrap();
        assert!(
            b.contains("160 W") && b.contains("nvidia-smi -pl 200"),
            "{b}"
        );
        let (t, b) = message("other_miner", Some("SRBMiner-MULTI (25826)")).unwrap();
        assert!(t.contains("Another miner") && b.contains("SRBMiner-MULTI (25826)"));
    }
}
