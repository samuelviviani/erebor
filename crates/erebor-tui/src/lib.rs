//! Erebor terminal dashboard. Reads and controls the engine through the local socket
//! (`erebor_core::ipc`): the same state the desktop app and the CLI see.
//!
//! Three views, `1` `2` `3` or Tab: this computer (live numbers, hashrate chart, coin and
//! power without leaving), Devices (every managed machine, problems first, bulk actions)
//! and the full Log. Quitting never stops mining; stopping is always an explicit key.

pub mod devices;
mod draw;
pub mod fmt;
mod look;

use chrono::Datelike;
use devices::Devices;
pub use draw::draw;
use draw::*;
use erebor_core::config::{AppConfig, Preset, AUTO_COIN};
use erebor_core::fleet::Snapshot;
use erebor_core::ipc::{self, Action};
use look::Figure;
use ratatui::crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span};
use ratatui::widgets::canvas::{self, Canvas};
use ratatui::widgets::{Clear, Paragraph, Wrap};
use ratatui::Frame;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{Duration, Instant};

const REFRESH: Duration = Duration::from_secs(1);
/// The device list changes slower and may cost a poll of every device.
const FLEET_REFRESH: Duration = Duration::from_secs(3);
// The terminal's own background and text, light or dark; the rest from the 256 colors, which
// also work where 24-bit ones don't (older terminals, SSH).
const FG: Color = Color::Reset;
const DIM: Color = Color::Indexed(245);
const LINE: Color = Color::Indexed(240);
const ACCENT: Color = Color::Indexed(69); // the app's blue
const OK: Color = Color::Green;
/// What is picked: a tab, a line of a list.
const PICKED: Style = Style::new()
    .fg(Color::Indexed(231))
    .bg(ACCENT)
    .add_modifier(Modifier::BOLD);

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum View {
    Computer,
    Devices,
    Log,
}

/// The coin chooser (`c`): Auto first, then what this computer can mine, best first.
struct Picker {
    /// (coin id, label, why it cannot be mined here).
    items: Vec<(String, String, Option<String>)>,
    cursor: usize,
}

pub struct App {
    dir: PathBuf,
    view: View,
    snap: Option<Snapshot>,
    cfg: Option<AppConfig>,
    /// Why the agent could not be read (error code).
    unreachable: Option<String>,
    logs: Vec<String>,
    /// Hashrate of the last 5 minutes (engine `readings`), oldest first.
    hash: Vec<Option<f64>>,
    /// Lines scrolled up from the newest log line.
    scroll: usize,
    msg: Option<(String, bool)>,
    help: bool,
    picker: Option<Picker>,
    devices: Devices,
    fleet_at: Option<Instant>,
    /// Since when it snows, in the Christmas season.
    snow: Option<Instant>,
}

enum Flow {
    Continue,
    Quit,
}

impl App {
    pub fn new(dir: PathBuf) -> Self {
        let today = chrono::Local::now();
        Self {
            dir,
            view: View::Computer,
            snap: None,
            cfg: None,
            unreachable: None,
            logs: vec![],
            hash: vec![],
            scroll: 0,
            msg: None,
            help: false,
            picker: None,
            devices: Devices::default(),
            fleet_at: None,
            snow: look::is_snow_season(today.month(), today.day()).then(Instant::now),
        }
    }

    fn refresh(&mut self) {
        match ipc::snapshot(&self.dir) {
            Ok(s) => {
                self.snap = Some(s);
                self.unreachable = None;
                let get = |c| ipc::call(&self.dir, c, &Value::Null).ok();
                if let Some(Value::Array(l)) = get("get_logs") {
                    self.logs = l
                        .into_iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect();
                }
                if let Some(Value::Array(r)) = get("readings").map(|v| v["readings"].clone()) {
                    self.hash = r.iter().map(|s| s["hash"].as_f64()).collect();
                }
                self.cfg = get("get_config").and_then(|v| serde_json::from_value(v).ok());
            }
            Err(e) => {
                self.snap = None;
                self.unreachable = Some(e.as_str().unwrap_or("agent_error").to_string());
            }
        }
        // Devices: read on first sight of the view, then every few seconds while shown.
        let due = self.fleet_at.is_none_or(|t| t.elapsed() >= FLEET_REFRESH);
        if self.view == View::Devices && self.unreachable.is_none() && due {
            self.devices.refresh(&self.dir);
            self.fleet_at = Some(Instant::now());
        }
    }

    fn act(&mut self, a: Action) {
        let (done, already, verb) = match a {
            Action::Start => ("Mining started", "running", "start"),
            Action::Stop => ("Mining stopped", "stopped", "stop"),
            Action::Pause => ("Mining paused", "paused", "pause"),
            Action::Resume => ("Mining resumed", "running", "resume"),
            Action::Restart => ("Mining restarted", "running", "restart"),
        };
        self.msg = Some(match ipc::control(&self.dir, a) {
            Ok(o) if o.changed => (done.to_string(), false),
            Ok(_) => (format!("Mining is already {already}"), false),
            Err(e) => (failed(verb, &e), true),
        });
        self.refresh();
    }

    /// Save a changed configuration through the engine (it validates it).
    fn save(&mut self, c: &AppConfig, done: String) {
        self.msg = Some(
            match ipc::call(&self.dir, "update_config", &json!({ "config": c })) {
                Ok(_) => (done, false),
                Err(e) => (failed("save", &e), true),
            },
        );
        self.refresh();
    }

    /// `e`: eco → balanced → max → eco, on the processor and the graphics card alike.
    fn cycle_power(&mut self) {
        let Some(mut c) = self.cfg.clone() else {
            return;
        };
        let gpu = self.mines_on_gpu();
        let p = &mut c.performance;
        // The level shown is the one of the part that mines.
        p.set_level(match if gpu { p.gpu_preset } else { p.preset } {
            Preset::Eco => Preset::Balanced,
            Preset::Balanced => Preset::Performance,
            Preset::Performance | Preset::Custom => Preset::Eco,
        });
        let done = format!("Power: {}", fmt::preset(p.preset));
        self.save(&c, done);
    }

    /// Whether the coin mining now (or next) runs on the graphics card.
    fn mines_on_gpu(&self) -> bool {
        self.snap
            .as_ref()
            .and_then(|s| erebor_core::coins::find(&s.coin))
            .is_some_and(|c| c.device == erebor_core::coins::Device::Gpu)
    }

    fn open_picker(&mut self) {
        let opts = match ipc::call(&self.dir, "coin_options", &Value::Null) {
            Ok(Value::Array(o)) => o,
            Ok(_) => vec![],
            Err(e) => {
                self.msg = Some((failed("list coins", &e), true));
                return;
            }
        };
        let cur = self.currency();
        let mut opts: Vec<&Value> = opts.iter().collect();
        let value = |o: &Value| fmt::day_value(o).unwrap_or(f64::MIN);
        opts.sort_by(|a, b| {
            a["blocker"]
                .is_string()
                .cmp(&b["blocker"].is_string())
                .then(value(b).total_cmp(&value(a)))
        });
        let mut items = vec![(
            AUTO_COIN.to_string(),
            format!("{:<11} the most profitable, switching by itself", "Auto"),
            None,
        )];
        items.extend(opts.iter().map(|o| {
            let c = &o["coin"];
            let est = fmt::day_value(o).map_or(String::new(), |v| format!("{v:.2} {cur}/day"));
            (
                c["id"].as_str().unwrap_or("").to_string(),
                format!(
                    "{:<11} {:<18} {:<11} {:<4} {:>11} {:>14}",
                    c["id"].as_str().unwrap_or(""),
                    c["name"].as_str().unwrap_or(""),
                    c["algo"].as_str().unwrap_or(""),
                    c["device"].as_str().unwrap_or("").to_uppercase(),
                    o["hashrate"]
                        .as_f64()
                        .map_or(String::new(), |h| fmt::hashrate(Some(h))),
                    est
                ),
                o["blocker"].as_str().map(|b| fmt::explain(b).0),
            )
        }));
        let now = self.cfg.as_ref().map_or(AUTO_COIN, |c| c.coin.as_str());
        let cursor = items.iter().position(|i| i.0 == now).unwrap_or(0);
        self.picker = Some(Picker { items, cursor });
    }

    fn pick(&mut self) {
        let Some(p) = self.picker.take() else { return };
        let (id, _, blocker) = &p.items[p.cursor];
        if let Some(b) = blocker {
            self.msg = Some((format!("{id}: {b}"), true));
            self.picker = Some(p);
            return;
        }
        let Some(mut c) = self.cfg.clone() else {
            return;
        };
        c.coin = id.clone();
        let label = if id == AUTO_COIN { "auto" } else { id };
        self.save(&c, format!("Coin: {label} (running mining switches now)"));
    }

    fn currency(&self) -> String {
        self.cfg
            .as_ref()
            .map_or("EUR".into(), |c| c.energy.currency.clone())
    }

    fn switch(&mut self, v: View) {
        self.view = v;
        self.msg = None;
        if v == View::Devices {
            self.fleet_at = None; // read right after the view is drawn
        }
    }

    fn on_key(&mut self, code: KeyCode, mods: KeyModifiers) -> Flow {
        if code == KeyCode::Char('c') && mods.contains(KeyModifiers::CONTROL) {
            return Flow::Quit;
        }
        if self.help {
            self.help = false;
            return Flow::Continue;
        }
        if let Some(p) = &mut self.picker {
            match code {
                KeyCode::Up | KeyCode::Char('k') => p.cursor = p.cursor.saturating_sub(1),
                KeyCode::Down | KeyCode::Char('j') => {
                    p.cursor = (p.cursor + 1).min(p.items.len() - 1)
                }
                KeyCode::Enter => self.pick(),
                _ => self.picker = None,
            }
            return Flow::Continue;
        }
        let d = &mut self.devices;
        if let Some((action, ids)) = d.confirm.take() {
            if matches!(code, KeyCode::Char('y' | 'Y')) {
                self.msg = Some(d.run(&self.dir, action, ids));
            } else {
                self.msg = Some(("Cancelled: nothing was changed".into(), false));
            }
            return Flow::Continue;
        }
        if d.filtering {
            match code {
                KeyCode::Enter => d.filtering = false,
                KeyCode::Esc => {
                    d.filtering = false;
                    d.filter.clear();
                }
                KeyCode::Backspace => {
                    d.filter.pop();
                }
                KeyCode::Char(ch) => d.filter.push(ch),
                _ => {}
            }
            d.cursor = 0;
            return Flow::Continue;
        }
        match code {
            KeyCode::Esc if self.view == View::Devices && !self.devices.filter.is_empty() => {
                self.devices.filter.clear()
            }
            KeyCode::Char('q' | 'Q') | KeyCode::Esc => return Flow::Quit,
            KeyCode::Char('?' | 'h') => self.help = true,
            KeyCode::Char('1') => self.switch(View::Computer),
            KeyCode::Char('2') => self.switch(View::Devices),
            KeyCode::Char('3') => self.switch(View::Log),
            KeyCode::Tab => self.switch(match self.view {
                View::Computer => View::Devices,
                View::Devices => View::Log,
                View::Log => View::Computer,
            }),
            _ => match self.view {
                View::Devices => self.devices_key(code),
                _ => self.computer_key(code),
            },
        }
        Flow::Continue
    }

    fn computer_key(&mut self, code: KeyCode) {
        match code {
            KeyCode::Char('s' | 'S') => self.act(Action::Start),
            KeyCode::Char('x' | 'X') => self.act(Action::Stop),
            KeyCode::Char('r' | 'R') => self.act(Action::Restart),
            KeyCode::Char('p' | 'P') => {
                let paused = self.snap.as_ref().is_some_and(|s| s.state == "paused");
                self.act(if paused {
                    Action::Resume
                } else {
                    Action::Pause
                })
            }
            KeyCode::Char('c') => self.open_picker(),
            KeyCode::Char('e') => self.cycle_power(),
            KeyCode::Up => self.scroll = self.scroll.saturating_add(1),
            KeyCode::Down => self.scroll = self.scroll.saturating_sub(1),
            KeyCode::PageUp => self.scroll = self.scroll.saturating_add(10),
            KeyCode::PageDown => self.scroll = self.scroll.saturating_sub(10),
            KeyCode::Home => self.scroll = self.logs.len(),
            KeyCode::End => self.scroll = 0,
            _ => {}
        }
    }

    fn devices_key(&mut self, code: KeyCode) {
        let d = &mut self.devices;
        match code {
            KeyCode::Up | KeyCode::Char('k') => d.move_by(-1),
            KeyCode::Down | KeyCode::Char('j') => d.move_by(1),
            KeyCode::PageUp => d.move_by(-10),
            KeyCode::PageDown => d.move_by(10),
            KeyCode::Home => d.cursor = 0,
            KeyCode::End => d.move_by(isize::MAX / 2),
            KeyCode::Char(' ') => d.toggle_mark(),
            KeyCode::Char('a') => d.mark_all(),
            KeyCode::Char('o') => d.cycle_sort(),
            KeyCode::Char('/') => d.filtering = true,
            KeyCode::Char(c @ ('s' | 'x' | 'r')) => {
                let action = match c {
                    's' => "start",
                    'x' => "stop",
                    _ => "restart",
                };
                self.msg = d.request(&self.dir, action);
            }
            _ => {}
        }
    }
}

fn failed(verb: &str, e: &Value) -> String {
    let (m, h) = fmt::explain(e.as_str().unwrap_or("error"));
    let h = h.map(|h| format!(" → {h}")).unwrap_or_default();
    format!("Could not {verb}: {m}{h}")
}

/// Open the dashboard; returns when the user quits (mining keeps its state).
pub fn run(dir: PathBuf) -> Result<(), String> {
    let mut term = ratatui::try_init().map_err(|e| format!("terminal: {e}"))?;
    let mut app = App::new(dir);
    let res = (|| -> std::io::Result<()> {
        app.refresh();
        let mut last = Instant::now();
        loop {
            term.draw(|f| draw(f, &app))?;
            if event::poll(Duration::from_millis(200))? {
                // Resize events need nothing else: the next draw uses the new size.
                if let Event::Key(k) = event::read()? {
                    if k.kind == KeyEventKind::Press {
                        if let Flow::Quit = app.on_key(k.code, k.modifiers) {
                            return Ok(());
                        }
                        // Seen at once, before anything is read again.
                        continue;
                    }
                }
            }
            if last.elapsed() >= REFRESH {
                app.refresh();
                last = Instant::now();
            }
        }
    })();
    ratatui::restore();
    res.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests;
