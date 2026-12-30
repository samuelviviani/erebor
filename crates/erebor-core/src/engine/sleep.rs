//! Hibernating this computer: outside its hours, or when asked. It stops mining, wakes by
//! itself when the hours start again, and takes up what it was doing.

use super::*;
use crate::hibernate;

/// Nobody used it, and it has been on, for this long: only then it hibernates by itself.
const UNUSED: Duration = Duration::from_secs(600);
/// Warning before it does, with time to cancel; shorter when the person asked for it (the
/// other computers still have to hear about it, or they would call it a failure).
const WARN: Duration = Duration::from_secs(60);
const ASKED: Duration = Duration::from_secs(10);
/// Hours that start again sooner than this aren't worth it.
const WORTH: u64 = 15 * 60;
/// Still on this long after the order: it didn't work.
const FAILED: Duration = Duration::from_secs(180);
/// Just awake, the network takes a few seconds to be back: a miner started before it quits.
const SETTLE: Duration = Duration::from_secs(15);
/// The clock jumped by this much between two ticks (s): the computer was asleep.
const SLEPT: i64 = 60;

pub(super) struct Sleep {
    /// When it hibernates, and whether the hours decided it.
    at: Option<(Instant, bool)>,
    /// Told to hibernate, not off yet.
    pub(super) sent: Option<Instant>,
    /// Mining when it hibernated (and whether the schedule had started it): goes on after.
    resume: Option<bool>,
    /// Woke at, until `SETTLE` has passed: nothing starts by itself before.
    pub(super) woke: Option<Instant>,
    /// Cancelled or failed: not again by itself until the hours come round.
    off: bool,
    pub(super) awake_since: Instant,
    /// Wall clock at the last tick.
    pub(super) wall: i64,
    /// Whether the hours want it hibernated, polled like idle time.
    due: (Option<Instant>, bool),
    keep: hibernate::KeepAwake,
    pub(super) run: fn(Option<u64>) -> Result<(), String>,
    pub(super) blocker: fn() -> Option<&'static str>,
}

impl Default for Sleep {
    fn default() -> Self {
        Self {
            at: None,
            sent: None,
            resume: None,
            woke: None,
            off: false,
            awake_since: Instant::now(),
            wall: now_unix(),
            due: (None, false),
            keep: Default::default(),
            run: hibernate::hibernate,
            blocker: hibernate::blocker,
        }
    }
}

impl Engine {
    /// Hibernate in a moment (`cancel_hibernate` until then).
    pub fn hibernate_now(&mut self) -> Result<(), String> {
        if self.config.demo_mode {
            return Err("hibernate_unavailable".into());
        }
        if let Some(b) = (self.sleep.blocker)() {
            return Err(b.into());
        }
        self.sleep.at = Some((Instant::now() + ASKED, false));
        Ok(())
    }

    pub fn cancel_hibernate(&mut self) {
        if let Some((_, by_schedule)) = self.sleep.at.take() {
            self.sleep.off |= by_schedule;
        }
    }

    /// Seconds until it hibernates; 0 while it is going off.
    pub(super) fn hibernate_in_secs(&self) -> Option<u64> {
        let left = |(t, _): (Instant, bool)| {
            t.saturating_duration_since(Instant::now())
                .as_secs_f64()
                .ceil() as u64
        };
        self.sleep.sent.map(|_| 0).or(self.sleep.at.map(left))
    }

    /// Whether this system says when somebody uses it (or that nobody is at it).
    pub fn sees_use(&self) -> bool {
        (self.idle_source)().is_some() || hibernate::nobody_here()
    }

    pub(super) fn sleep_tick(&mut self) {
        let now = now_unix();
        if now - std::mem::replace(&mut self.sleep.wall, now) > SLEPT {
            self.woke();
        }
        if self.sleep.woke.is_some_and(|t| t.elapsed() >= SETTLE) {
            self.sleep.woke = None;
            self.take_up();
        }
        self.sleep
            .keep
            .set(self.state == RunState::Running && !self.config.demo_mode);
        if self.sleep.sent.is_some_and(|t| t.elapsed() > FAILED) {
            self.hibernate_failed();
        }
        if self.sleep.sent.is_some() {
            return;
        }
        let due = self.hibernate_due();
        match self.sleep.at {
            Some((_, true)) if !due => self.sleep.at = None, // somebody is back
            Some((t, _)) if Instant::now() >= t => self.fall_asleep(),
            None if due => {
                if (self.sleep.blocker)().is_some() {
                    self.hibernate_failed();
                } else {
                    self.sleep.at = Some((Instant::now() + WARN, true));
                    self.alert(Level::Info, "hibernating_soon", None);
                }
            }
            _ => {}
        }
    }

    /// Outside its hours, with nothing to do and nobody at it.
    fn hibernate_due(&mut self) -> bool {
        let s = &self.config.schedule;
        if !s.enabled || !s.hibernate || self.config.demo_mode {
            return false;
        }
        if s.is_active_now() {
            self.sleep.off = false;
            return false;
        }
        if self.sleep.off
            || self.is_active()
            || self.held.is_some()
            || self.resume_at.is_some()
            || self.restart_at.is_some()
            || self.rules_off_until.is_some()
            || self.job_running()
            || self.sleep.awake_since.elapsed() < UNUSED
        {
            return false;
        }
        if self.sleep.due.0.is_none_or(|t| t.elapsed() >= IDLE_POLL) {
            // Not told whether somebody uses it: unused only if nobody is logged in at it.
            let unused = match (self.idle_source)() {
                Some(secs) => secs >= UNUSED.as_secs(),
                None => hibernate::nobody_here(),
            };
            let due = unused
                && self
                    .config
                    .schedule
                    .next_start(chrono::Local::now())
                    .is_some_and(|s| s >= WORTH);
            self.sleep.due = (Some(Instant::now()), due);
        }
        self.sleep.due.1
    }

    pub(super) fn fall_asleep(&mut self) {
        let s = &self.config.schedule;
        let wake = (s.enabled && s.hibernate)
            .then(|| s.next_start(chrono::Local::now()))
            .flatten();
        self.sleep.at = None;
        self.sleep.due = (None, false);
        let pending = self.resume_at.map(|(_, by_schedule)| by_schedule);
        if self.is_active() || self.held.is_some() || pending.is_some() {
            self.sleep.resume = Some(pending.unwrap_or(self.started_by_schedule));
            self.stop("hibernate");
        }
        self.sleep.sent = Some(Instant::now());
        // Whether it worked is seen by the clock: the order can return before or after.
        let run = self.sleep.run;
        std::thread::spawn(move || run(wake));
    }

    fn woke(&mut self) {
        self.sleep.awake_since = Instant::now();
        self.sleep.at = None;
        self.sleep.due = (None, false);
        self.sleep.sent = None;
        self.sleep.woke = Some(Instant::now());
    }

    fn hibernate_failed(&mut self) {
        self.sleep.sent = None;
        self.sleep.off = true;
        self.alert(Level::Warning, "hibernate_failed", None);
        self.take_up();
    }

    fn take_up(&mut self) {
        if let Some(by_schedule) = self.sleep.resume.take() {
            if let Err(e) = self.start(by_schedule) {
                self.alert(Level::Error, "restart_failed", Some(e));
            }
        }
    }
}
