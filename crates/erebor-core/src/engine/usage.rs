//! Anonymous usage counts for the project: how many computers run Erebor, how many mine,
//! what and for how long. What is sent is `Report`, all of it.
//!
//! No identifier goes with it, not even a random one: the computer itself says when a report
//! is its first ever, of the day or of the month, so counting those counts computers, and two
//! reports can't be told to come from the same one. Never a wallet, a worker or a name.
//! Only official release builds send it, and never the demo.

use super::*;
use crate::store::Mined;

const URL: &str = "https://samuelviviani.com/api/erebor/t/";
/// One report per computer in this time: the site counts who mines now over the same span.
const PERIOD_SECS: i64 = 900;
/// Work done while the site couldn't be reached is sent later, up to this old.
const MAX_BACKLOG_SECS: i64 = 7 * 86_400;

/// What was already said (`usage.json` in the data folder; it stays on this computer).
#[derive(Debug, Clone, Default, PartialEq, Serialize, serde::Deserialize)]
#[serde(default)]
pub(super) struct Sent {
    /// Work up to here is counted.
    pub(super) to: i64,
    day: String,
    month: String,
    mined_day: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    version: &'static str,
    os: &'static str,
    /// The graphics cards that can mine.
    pub(super) gpus: Vec<CardUse>,
    pub(super) mining: bool,
    /// The first report ever, of the (UTC) day, of the month, and the day's first with work.
    pub(super) install: bool,
    pub(super) day: bool,
    pub(super) month: bool,
    pub(super) mined_day: bool,
    /// Work since the report before.
    pub(super) mined: Vec<Mined>,
}

/// A card's model and, while it mines, what was measured over the last 5 minutes (`READINGS`)
/// on one coin. Never a table's figure: what the driver or the miner doesn't say is left out.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(super) struct CardUse {
    pub(super) model: String,
    pub(super) coin: Option<&'static str>,
    /// H/s.
    pub(super) hashrate: Option<f64>,
    pub(super) watts: Option<f64>,
    pub(super) temp: Option<f64>,
}

impl Engine {
    fn cards_in_use(&self) -> Vec<CardUse> {
        let can_mine =
            |vendor: &str, name: &str| hardware::is_mining_gpu(&format!("{vendor} {name}"));
        // Every reading must be of this coin, and none of a power limit being tried.
        let steady = self.state == RunState::Running
            && self.coin.device == Device::Gpu
            && self.tune.is_none()
            && (self.coin_since).is_some_and(|t| t.elapsed() >= TICK * READINGS as u32);
        let mean = |i: usize, of: fn(&GpuSample) -> Option<f64>| {
            let all = self.readings.iter().filter_map(|r| r.gpus.get(i));
            let v: Vec<f64> = all.filter(|g| g.hash > Some(0.0)).filter_map(of).collect();
            (steady && !v.is_empty()).then(|| v.iter().sum::<f64>() / v.len() as f64)
        };
        let live = self.live.gpus.iter().enumerate();
        let cards: Vec<CardUse> = live
            .filter(|(_, g)| can_mine(&g.vendor, &g.name))
            .map(|(i, g)| {
                let hashrate = mean(i, |g| g.hash);
                CardUse {
                    model: g.name.clone(),
                    coin: hashrate.map(|_| self.coin.id),
                    hashrate,
                    watts: mean(i, |g| g.power),
                    temp: mean(i, |g| g.temp.map(f64::from)),
                }
            })
            .collect();
        if !cards.is_empty() {
            return cards;
        }
        // No live readings on this system: the models alone.
        (self.gpu_names.iter())
            .filter(|n| can_mine("", n))
            .map(|n| CardUse {
                model: n.clone(),
                coin: None,
                hashrate: None,
                watts: None,
                temp: None,
            })
            .collect()
    }

    /// The report due now, if any, and what to remember once it is received.
    pub(super) fn usage_report(&self, sent: Option<&Sent>, now: i64) -> Option<(Report, Sent)> {
        // A clock set back must not silence it.
        let waiting = |s: &Sent| (0..PERIOD_SECS).contains(&(now - s.to));
        if self.config.demo_mode || sent.is_some_and(waiting) {
            return None;
        }
        let install = sent.is_none();
        // What was mined before the first report is never sent.
        let old = sent.cloned().unwrap_or(Sent {
            to: now,
            ..Sent::default()
        });
        let from = old.to.clamp(now - MAX_BACKLOG_SECS, now);
        let mined = self.store.mined(from, now).ok()?;
        let date = chrono::DateTime::from_timestamp(now, 0)?;
        let today = date.format("%Y-%m-%d").to_string();
        let month = date.format("%Y-%m").to_string();
        let report = Report {
            version: env!("CARGO_PKG_VERSION"),
            os: std::env::consts::OS,
            gpus: self.cards_in_use(),
            mining: self.state == RunState::Running,
            install,
            day: old.day != today,
            month: old.month != month,
            mined_day: !mined.is_empty() && old.mined_day != today,
            mined,
        };
        let next = Sent {
            to: now,
            mined_day: if report.mined_day {
                today.clone()
            } else {
                old.mined_day
            },
            day: today,
            month,
        };
        Some((report, next))
    }
}

/// Sends the report when due, outside the engine lock. A failure is silent and tried again
/// after `PERIOD_SECS`: mining never depends on it.
/// ponytail: an answer lost after the site stored the report counts that one twice.
pub(super) fn spawn(engine: Arc<Mutex<Engine>>) {
    let official = devfee::build_wallet().or(devfee::build_btc_wallet());
    if cfg!(debug_assertions) || official.is_none() {
        return;
    }
    let path = lock(&engine).data_dir.join("usage.json");
    let read = std::fs::read_to_string(&path).ok();
    // Kept in memory too: a folder that can't be written never repeats a report.
    let sent: Option<Sent> = read.map(|s| serde_json::from_str(&s).unwrap_or_default());
    let state = Mutex::new((sent, None::<Instant>));
    jobs::every(Duration::from_secs(60), "usage", move || {
        let mut s = crate::lock(&state);
        if s.1.is_some_and(|retry| Instant::now() < retry) {
            return;
        }
        let due = lock(&engine).usage_report(s.0.as_ref(), now_unix());
        let Some((report, next)) = due else { return };
        s.1 = Some(Instant::now() + Duration::from_secs(PERIOD_SECS as u64));
        if crate::http_agent().post(URL).send_json(&report).is_ok() {
            s.1 = None;
            let _ = std::fs::write(&path, serde_json::to_string(&next).unwrap_or_default());
            s.0 = Some(next);
        }
    });
}
