//! Notifications for problems that need the person (warnings and errors Erebor can't
//! fix by itself): the texts, shared by the desktop app's system notifications, the
//! pushes to paired phones, the Telegram bot and the webhook the user may set up.
//! Outgoing only: nothing listens.

use crate::config::Notify;
use std::time::Duration;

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
pub fn message(lang: &str, code: &str, detail: Option<&str>) -> Option<(String, String)> {
    let it = lang == "it";
    let d = detail.unwrap_or("");
    let (title, body): (&str, String) = match (code, it) {
        // Erebor deals with these by itself.
        (
            "miner_crashed" | "hashrate_dropped" | "pool_failover" | "pool_primary_retry"
            | "switch_failed_restarting" | "miner_update_failed",
            _,
        ) => return None,
        ("restart_failed", true) => (
            "Il mining si è fermato",
            "Il miner non riesce a ripartire da solo. Apri Erebor per vedere il motivo.".into(),
        ),
        ("restart_failed", false) => (
            "Mining has stopped",
            "The miner can't start again by itself. Open Erebor to see why.".into(),
        ),
        ("blocked_by_antivirus", true) => (
            "L'antivirus ha bloccato il miner",
            "Succede a tutti i programmi di mining, anche quelli ufficiali. Apri Erebor: ti spiega perché e lo sblocca con un clic.".into(),
        ),
        ("blocked_by_antivirus", false) => (
            "Your antivirus blocked the miner",
            "It happens to every mining program, official ones included. Open Erebor: it explains why and unblocks it in one click.".into(),
        ),
        ("stopped_overheat", true) => (
            "Mining fermato: troppo caldo",
            format!("Il computer è arrivato a {d}. Lascialo raffreddare, poi riavvia il mining da Erebor."),
        ),
        ("stopped_overheat", false) => (
            "Mining stopped: too hot",
            format!("The computer reached {d}. Let it cool down, then start mining again from Erebor."),
        ),
        ("temperature_high", true) => (
            "Il computer è molto caldo",
            format!("È a {d}. Controlla che ventole e prese d'aria siano libere."),
        ),
        ("temperature_high", false) => (
            "The computer is very hot",
            format!("It is at {d}. Check that the fans and air vents are clear."),
        ),
        ("hashrate_low", true) => (
            "Mina più lentamente del solito",
            match percent(d) {
                Some(p) => format!("Da mezz'ora va al {p}% della sua velocità abituale. Può dipendere dal calore, dallo schermo acceso o da altri programmi che usano la scheda video."),
                None => "Da mezz'ora va più piano del solito. Può dipendere dal calore, dallo schermo acceso o da altri programmi che usano la scheda video.".into(),
            },
        ),
        ("hashrate_low", false) => (
            "Mining slower than usual",
            match percent(d) {
                Some(p) => format!("For half an hour it has run at {p}% of its normal speed. Heat, the screen being on or other programs using the graphics card can cause it."),
                None => "For half an hour it has run slower than normal. Heat, the screen being on or other programs using the graphics card can cause it.".into(),
            },
        ),
        ("hashrate_doubtful", true) => (
            "Una moneta rende meno del previsto",
            format!("{d} della velocità tipica di questa scheda. Controlla i clock impostati fuori da Erebor, poi rimisurala."),
        ),
        ("hashrate_doubtful", false) => (
            "A coin mines slower than expected",
            format!("{d} of what this card usually does. Check the clocks set outside Erebor, then measure it again."),
        ),
        ("other_miner", true) => (
            "Un altro miner usa questo computer",
            format!("{d} è in esecuzione fuori da Erebor: si dividono l'hardware e rendono entrambi meno. Fermalo se non ti serve."),
        ),
        ("other_miner", false) => (
            "Another miner is using this computer",
            format!("{d} runs outside Erebor: they share the hardware and both earn less. Stop it if you don't need it."),
        ),
        ("gpu_limit_ignored", it) => {
            // "180 W / 200 W": Erebor's limit, the one the driver enforces.
            let (w, l) = d.split_once(" / ").unwrap_or((d, ""));
            let n = w.trim_end_matches(" W");
            if it {
                (
                    "Il limite di potenza non è applicato",
                    format!("Hai impostato {w}, ma la scheda lavora a {l}: il driver non l'ha applicato (serve l'amministratore) o un altro programma l'ha cambiato. Applicalo tu, da amministratore: nvidia-smi -pl {n}"),
                )
            } else {
                (
                    "The power limit isn't applied",
                    format!("You set {w}, but the card runs at {l}: the driver didn't apply it (it needs an administrator) or another program changed it. Apply it yourself, as administrator: nvidia-smi -pl {n}"),
                )
            }
        }
        ("gpu_power_capped", it) => {
            // "160 W / 200 W": the limit now, the card's stock one.
            let (l, s) = d.split_once(" / ").unwrap_or((d, ""));
            let s = s.trim_end_matches(" W");
            if it {
                (
                    "La scheda video è limitata",
                    format!("Lavora a {l} invece dei {s} W di fabbrica, per un limite messo fuori da Erebor: rende meno. Se non l'hai voluto, da amministratore: nvidia-smi -pl {s}"),
                )
            } else {
                (
                    "The graphics card is held back",
                    format!("It runs at {l} instead of its stock {s} W, a limit set outside Erebor: it earns less. If you didn't mean it, as administrator: nvidia-smi -pl {s}"),
                )
            }
        }
        ("miner_api_unreachable", true) => (
            "Il miner non risponde",
            "Erebor non riesce più a leggerne i dati. Se continua, ferma e riavvia il mining.".into(),
        ),
        ("miner_api_unreachable", false) => (
            "The miner isn't responding",
            "Erebor can't read its figures any more. If it goes on, stop and start mining again.".into(),
        ),
        ("miner_install_failed", true) => (
            "Il miner non si è installato",
            "Serviva per la moneta scelta e il mining resta fermo. Controlla la connessione e riprova da Erebor.".into(),
        ),
        ("miner_install_failed", false) => (
            "The miner didn't install",
            "The chosen coin needs it, so mining stays stopped. Check the connection and try again from Erebor.".into(),
        ),
        ("storage_error", true) => (
            "Erebor non riesce a salvare",
            "I dati di mining non vengono salvati su questo computer. Controlla che il disco non sia pieno.".into(),
        ),
        ("storage_error", false) => (
            "Erebor can't save",
            "Mining data isn't being saved on this computer. Check that the disk isn't full.".into(),
        ),
        ("schedule_start_failed", true) => (
            "Il mining programmato non è partito",
            "All'orario impostato il mining non si è avviato. Apri Erebor per vedere il motivo.".into(),
        ),
        ("schedule_start_failed", false) => (
            "Scheduled mining didn't start",
            "Mining didn't start at the time you set. Open Erebor to see why.".into(),
        ),
        ("test", true) => (
            "Notifiche attive",
            "Riceverai qui gli avvisi che richiedono la tua attenzione.".into(),
        ),
        ("test", false) => (
            "Notifications are on",
            "Problems that need your attention will show up here.".into(),
        ),
        // A code this version doesn't know: still something a person understands.
        (_, true) => (
            "Erebor ha bisogno di un controllo",
            "Qualcosa non va con il mining. Apri Erebor per i dettagli.".into(),
        ),
        (_, false) => (
            "Erebor needs a look",
            "Something isn't right with mining. Open Erebor for the details.".into(),
        ),
    };
    Some((title.into(), body))
}

/// Another device's alert (`controller` events), like `message`: the caller puts the
/// device's name in the title.
pub fn device_message(lang: &str, code: &str, detail: Option<&str>) -> Option<(String, String)> {
    let it = lang == "it";
    let d = detail.unwrap_or("");
    let (title, body): (&str, String) = match (code, it) {
        ("device_offline", true) => (
            "Non risponde più",
            "Potrebbe essere spento o senza rete. Il mining su di esso non dipende da questo computer.".into(),
        ),
        ("device_offline", false) => (
            "Not answering any more",
            "It may be off or offline. Mining on it doesn't depend on this computer.".into(),
        ),
        ("auth_failed", true) => (
            "Non accetta più questo computer",
            "L'abbinamento è stato revocato o la chiave è cambiata: abbinalo di nuovo da Dispositivi.".into(),
        ),
        ("auth_failed", false) => (
            "No longer accepts this computer",
            "The pairing was revoked or its key changed: pair it again from Devices.".into(),
        ),
        ("miner_stopped", true) => (
            "Il mining si è fermato",
            "Non è stato fermato da qui. Aprilo in Erebor per vedere il motivo.".into(),
        ),
        ("miner_stopped", false) => (
            "Mining has stopped",
            "It wasn't stopped from here. Open it in Erebor to see why.".into(),
        ),
        ("power_high", true) => (
            "Consuma più del solito",
            format!("Assorbe {d}. Controlla le impostazioni di potenza."),
        ),
        ("power_high", false) => (
            "Drawing more power than usual",
            format!("It draws {d}. Check its power settings."),
        ),
        ("rejected_high", true) => (
            "Molte share rifiutate",
            "Il pool scarta una parte del lavoro: controlla pool e connessione.".into(),
        ),
        ("rejected_high", false) => (
            "Many rejected shares",
            "The pool is discarding part of the work: check the pool and the connection.".into(),
        ),
        ("pool_unreachable", true) => (
            "Il pool non risponde",
            "Senza pool il lavoro non viene pagato: controlla la connessione o il pool scelto.".into(),
        ),
        ("pool_unreachable", false) => (
            "The pool isn't answering",
            "Work isn't paid without a pool: check the connection or the chosen pool.".into(),
        ),
        _ => return message(lang, code, detail),
    };
    Some((title.into(), body))
}

/// One message for a burst of device problems (`(device name, code, detail)`): the device's
/// own text when there is one, else each problem with the devices it hit (first 8 names).
pub fn device_digest(
    lang: &str,
    items: &[(String, String, Option<String>)],
) -> Option<(String, String)> {
    let known: Vec<_> = items
        .iter()
        .filter_map(|(name, code, detail)| {
            device_message(lang, code, detail.as_deref()).map(|m| (name, code, m))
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
            let title = if lang == "it" {
                format!(
                    "Erebor · {} problemi su {} dispositivi",
                    known.len(),
                    devices.len()
                )
            } else {
                format!(
                    "Erebor · {} problems on {} devices",
                    known.len(),
                    devices.len()
                )
            };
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

/// Now inside the user's quiet hours (local time)?
pub fn quiet_now(n: &Notify) -> bool {
    use chrono::Timelike;
    let now = chrono::Local::now();
    n.is_quiet((now.hour() * 60 + now.minute()) as u16)
}

/// The previous calendar month (local time): label `YYYY-MM`, its name in `lang`, and
/// its start and end as unix seconds.
pub fn last_month(lang: &str) -> (String, String, i64, i64) {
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
    let name = month_name(lang, m as usize - 1);
    (
        format!("{y}-{m:02}"),
        format!("{name} {y}"),
        start(y, m),
        start(now.year(), now.month()),
    )
}

fn month_name(lang: &str, m: usize) -> &'static str {
    const IT: [&str; 12] = [
        "Gennaio",
        "Febbraio",
        "Marzo",
        "Aprile",
        "Maggio",
        "Giugno",
        "Luglio",
        "Agosto",
        "Settembre",
        "Ottobre",
        "Novembre",
        "Dicembre",
    ];
    const EN: [&str; 12] = [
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
    if lang == "it" {
        IT[m]
    } else {
        EN[m]
    }
}

/// One line about a month of mining from `get_stats` (`earnings`), or `None` when nothing
/// was mined. Amounts are the engine's estimates; the pool balance is the real figure.
pub fn month_summary(
    lang: &str,
    month: &str,
    earnings: &serde_json::Value,
    currency: &str,
) -> Option<String> {
    let e = earnings;
    if e["miningSecs"].as_f64().unwrap_or(0.0) <= 0.0 {
        return None;
    }
    let sym = if currency == "USD" { "$" } else { "€" };
    let money = |k: &str| e[k].as_f64().map(|v| format!("{v:.2} {sym}"));
    let sats = (e["netBtc"].as_f64().unwrap_or(0.0) * 1e8).round() as i64;
    let it = lang == "it";
    let mut s = if it {
        format!("{month}: minati {sats} sat")
    } else {
        format!("{month}: mined {sats} sat")
    };
    if let Some(v) = money("netValue") {
        s += &format!(" ({v})");
    }
    if let Some(c) = money("energyCost") {
        s += &if it {
            format!(", corrente {c}")
        } else {
            format!(", electricity {c}")
        };
    }
    if let Some(n) = money("netProfit") {
        s += &if it {
            format!(", netto {n}")
        } else {
            format!(", net {n}")
        };
    }
    Some(s)
}

/// Push to phones through Expo's push service (it forwards to Apple/Google). Only the
/// title and body travel: the same short texts as the system notifications, no address or
/// amount.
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

pub fn expo(tokens: &[String], title: &str, body: &str) -> Result<(), String> {
    if tokens.is_empty() {
        return Ok(());
    }
    let msgs: Vec<_> = tokens
        .iter()
        .map(|to| serde_json::json!({"to": to, "title": title, "body": body, "sound": "default"}))
        .collect();
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build()
        .post("https://exp.host/--/api/v2/push/send")
        .send_json(serde_json::Value::from(msgs))
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_of_device_problems_is_one_message() {
        let it = |n: &str, c: &str| (n.to_string(), c.to_string(), None);
        let (t, b) = device_digest("en", &[it("A-01", "device_offline")]).unwrap();
        assert_eq!(t, "A-01 · Not answering any more");
        assert!(b.contains("may be off"));
        let mut many: Vec<_> = (1..=11)
            .map(|i| it(&format!("A-{i:02}"), "device_offline"))
            .collect();
        many.push(it("B-01", "rejected_high"));
        let (t, b) = device_digest("en", &many).unwrap();
        assert_eq!(t, "Erebor · 12 problems on 12 devices");
        assert!(
            b.starts_with("Not answering any more (11): A-01, A-02"),
            "{b}"
        );
        assert!(b.contains("A-08 (+3)") && !b.contains("A-09"), "{b}");
        assert!(b.contains("Many rejected shares (1): B-01"), "{b}");
        assert_eq!(device_digest("en", &[]), None);
    }

    #[test]
    fn messages_follow_the_language() {
        let (t, b) = message("it", "hashrate_low", Some("40% of normal")).unwrap();
        assert_eq!(t, "Mina più lentamente del solito");
        assert!(b.contains("al 40%") && !b.contains("normal"), "{b}");
        // Raw errors stay out of the notification.
        let (_, b) = message("en", "restart_failed", Some("spawn failed: os error 2")).unwrap();
        assert!(!b.contains("os error"));
        // What Erebor fixes by itself is not pushed.
        assert_eq!(message("it", "miner_crashed", Some("exit 1")), None);
        assert_eq!(message("en", "switch_failed_restarting", None), None);
        assert!(message("en", "new_code", Some("x"))
            .unwrap()
            .1
            .contains("Open Erebor"));
        let e = serde_json::json!({"miningSecs": 3600.0, "netBtc": 0.00012345, "netValue": 7.5,
            "energyCost": 2.25, "netProfit": 5.25});
        assert_eq!(
            month_summary("it", "Ottobre 2026", &e, "EUR").unwrap(),
            "Ottobre 2026: minati 12345 sat (7.50 €), corrente 2.25 €, netto 5.25 €"
        );
        assert_eq!(
            month_summary("en", "May", &serde_json::json!({"miningSecs": 0}), "EUR"),
            None
        );
        let q = Notify {
            quiet: true,
            quiet_start: 23 * 60,
            quiet_end: 7 * 60,
            ..Default::default()
        };
        assert!(
            q.is_quiet(23 * 60)
                && q.is_quiet(3 * 60)
                && !q.is_quiet(7 * 60)
                && !q.is_quiet(12 * 60)
        );
        assert_eq!(
            device_message("it", "temperature_high", Some("92 °C"))
                .unwrap()
                .1,
            "È a 92 °C. Controlla che ventole e prese d'aria siano libere."
        );
        let (_, b) = device_message("en", "device_offline", Some("connection refused")).unwrap();
        assert!(!b.contains("refused"));
    }

    #[test]
    fn outside_problems_say_what_to_do() {
        let (_, b) = message("it", "gpu_power_capped", Some("160 W / 200 W")).unwrap();
        assert!(
            b.contains("160 W") && b.contains("nvidia-smi -pl 200"),
            "{b}"
        );
        let (t, b) = message("en", "other_miner", Some("SRBMiner-MULTI (25826)")).unwrap();
        assert!(t.contains("Another miner") && b.contains("SRBMiner-MULTI (25826)"));
    }
}
