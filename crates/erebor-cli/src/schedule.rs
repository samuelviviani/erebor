//! `erebor schedule`: the hours it mines in, and whether the computer sleeps outside them.

use super::*;
use anstream::println;
use erebor_core::config::Schedule;

const DAYS: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

#[derive(clap::Args, Debug)]
pub(crate) struct ScheduleArgs {
    /// When it mines, e.g. 22:00-07:00 · on · off. Without it: how it is set now.
    hours: Option<String>,
    /// all, weekdays, weekend, mon-fri or sat,sun: the days those hours start on.
    #[arg(long)]
    days: Option<String>,
    /// Outside those hours the computer sleeps, and wakes by itself when they start.
    #[arg(long, conflicts_with = "no_sleep")]
    sleep: bool,
    /// Outside those hours the computer stays on.
    #[arg(long)]
    no_sleep: bool,
}

impl ScheduleArgs {
    pub(crate) fn changes(&self) -> bool {
        self.hours.is_some() || self.days.is_some() || self.sleep || self.no_sleep
    }
}

/// "22:00" or "22", in minutes from midnight.
fn minute(s: &str) -> Option<u16> {
    let (h, m) = s.trim().split_once(':').unwrap_or((s.trim(), "0"));
    let (h, m): (u16, u16) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn hours(s: &str) -> Option<(u16, u16)> {
    let (a, b) = s.split_once(['-', '–'])?;
    let (a, b) = (minute(a)?, minute(b)?);
    (a != b).then_some((a, b))
}

fn days(s: &str) -> Option<[bool; 7]> {
    let day = |d: &str| {
        let d = d.trim().to_lowercase();
        DAYS.iter().position(|x| d.len() >= 3 && d.starts_with(x))
    };
    let mut out = [false; 7];
    for part in s.split(',') {
        let (from, to) = match part.trim() {
            "all" => (0, 6),
            "weekdays" => (0, 4),
            "weekend" => (5, 6),
            p => match p.split_once('-') {
                Some((a, b)) => (day(a)?, day(b)?),
                None => (day(p)?, day(p)?),
            },
        };
        let mut d = from;
        out[d] = true;
        while d != to {
            d = (d + 1) % 7;
            out[d] = true;
        }
    }
    Some(out)
}

fn clock(m: u16) -> String {
    format!("{:02}:{:02}", m / 60, m % 60)
}

fn days_text(d: &[bool; 7]) -> String {
    match d {
        [true, true, true, true, true, true, true] => "every day".into(),
        [true, true, true, true, true, false, false] => "Monday to Friday".into(),
        _ => DAYS
            .iter()
            .zip(d)
            .filter(|(_, on)| **on)
            .map(|(n, _)| *n)
            .collect::<Vec<_>>()
            .join(", "),
    }
}

pub(super) fn schedule(dir: &Path, a: ScheduleArgs, json: bool) -> Result<(), Fail> {
    let s = if a.changes() {
        let mut c = load_config_live(dir)?;
        let s = &mut c.schedule;
        match a.hours.as_deref() {
            Some("on") => s.enabled = true,
            Some("off") => s.enabled = false,
            Some(h) => {
                (s.start_minute, s.end_minute) = hours(h).ok_or("invalid_hours".to_string())?;
                s.enabled = true;
            }
            None => {}
        }
        if let Some(d) = &a.days {
            s.days = days(d).ok_or("invalid_days".to_string())?;
        }
        if a.sleep {
            admin::sleep(json)?;
            s.hibernate = true;
        } else if a.no_sleep {
            s.hibernate = false;
        }
        save_config(dir, &c)?.schedule
    } else {
        load_config(dir)?.schedule
    };
    if json {
        print_json(&s);
        return Ok(());
    }
    show(&s);
    Ok(())
}

fn show(s: &Schedule) {
    if !s.enabled {
        row("Schedule", ui::paint("off", ui::DIM));
        println!(
            "\n  {}",
            ui::paint("erebor schedule 22:00-07:00 --sleep", ui::CMD)
        );
        return;
    }
    let (from, to) = (clock(s.start_minute), clock(s.end_minute));
    row("Mines", format!("{from} – {to} · {}", days_text(&s.days)));
    row(
        "Outside them",
        if s.hibernate {
            "sleeps after 10 minutes unused, wakes by itself"
        } else {
            "stays on"
        },
    );
    if s.is_active_now() {
        row("Now", format!("its hours, until {to}"));
    } else if let Some(t) = s.next_start_text() {
        row("Now", format!("waits until {}", t));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_hours_and_days_as_people_write_them() {
        assert_eq!(hours("22:00-07:00"), Some((1320, 420)));
        assert_eq!(hours("22-7"), Some((1320, 420)));
        assert_eq!(hours("9:30 - 17"), Some((570, 1020)));
        for bad in ["", "22:00", "24:00-7:00", "7:60-8:00", "8-8", "a-b"] {
            assert_eq!(hours(bad), None, "{bad}");
        }
        let (t, f) = (true, false);
        assert_eq!(days("all"), Some([t; 7]));
        assert_eq!(days("mon-fri"), days("weekdays"));
        assert_eq!(days("sat,sun"), days("weekend"));
        assert_eq!(days("Friday-mon"), Some([t, f, f, f, t, t, t]));
        for bad in ["", "x", "mon-", "mo", "mon,xyz"] {
            assert_eq!(days(bad), None, "{bad}");
        }
    }
}
