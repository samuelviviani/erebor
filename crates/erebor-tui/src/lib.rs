//! Erebor terminal dashboard. Reads and controls the engine through the local socket
//! (`erebor_core::ipc`): the same state the desktop app and the CLI see.
//!
//! Three views, `1` `2` `3` or Tab: this computer (live numbers, hashrate chart, coin and
//! power without leaving), Devices (every managed machine, problems first, bulk actions)
//! and the full Log. Quitting never stops mining; stopping is always an explicit key.

pub mod devices;
pub mod fmt;
mod look;

use chrono::Datelike;
use devices::Devices;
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

fn dim(s: impl Into<String>) -> Span<'static> {
    Span::styled(s.into(), Style::new().fg(DIM))
}

fn plain(s: impl Into<String>, color: Color) -> Span<'static> {
    Span::styled(s.into(), Style::new().fg(color))
}

fn kv(label: &str, value: Vec<Span<'static>>) -> Line<'static> {
    let mut v = vec![dim(format!(" {label:<10}"))];
    v.extend(value);
    Line::from(v)
}

fn state_color(state: &str) -> Color {
    match state {
        "running" => OK,
        "paused" => Color::Yellow,
        "error" => Color::Red,
        _ => DIM,
    }
}

fn temp_span(t: Option<f32>, limit: f32) -> Span<'static> {
    let color = match t {
        None => DIM,
        Some(t) if t >= limit - 5.0 => Color::Red,
        Some(t) if t >= limit - 15.0 => Color::Yellow,
        Some(_) => OK,
    };
    plain(fmt::temp(t), color)
}

/// The rows a view's hero takes: big figures when the rest still fits under them.
fn hero_height(body: Rect) -> u16 {
    match body.height {
        26.. => look::HERO + 2,
        18.. => look::HERO,
        _ => 2,
    }
}

pub fn draw(f: &mut Frame, app: &App) {
    let area = f.area();
    let [tabs, _, body, notice, keys] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Min(0),
        Constraint::Length(1),
        Constraint::Length(1),
    ])
    .areas(area);

    draw_tabs(f, tabs, app);
    match (&app.snap, app.view) {
        (None, _) => {
            let code = app.unreachable.as_deref().unwrap_or("connecting");
            let (m, h) = fmt::explain(code);
            let lines = vec![
                status_line(app),
                Line::raw(""),
                Line::styled(format!(" {m}."), Style::new().fg(Color::Red)),
                Line::raw(""),
                Line::raw(format!(" {}", h.unwrap_or("check: erebor doctor"))),
                Line::styled(" Retrying every second…", Style::new().fg(DIM)),
            ];
            f.render_widget(Paragraph::new(lines), body);
        }
        (Some(s), View::Computer) => draw_computer(f, body, s, app),
        (Some(_), View::Devices) => devices::draw(f, body, &app.devices),
        (Some(_), View::Log) => {
            let [status, log] =
                Layout::vertical([Constraint::Length(2), Constraint::Min(0)]).areas(body);
            f.render_widget(Paragraph::new(status_line(app)), status);
            draw_log(f, log, app, "Log");
        }
    }
    let hero = hero_height(body);
    if let Some(since) = app.snow.filter(|_| hero >= look::HERO) {
        let sky = Rect::new(area.x, tabs.bottom(), area.width, 1 + hero);
        look::snowfall(f, sky, since.elapsed().as_secs_f64());
    }

    f.render_widget(Paragraph::new(notice_line(app)), notice);
    draw_keys(f, keys, app);

    if let Some(p) = &app.picker {
        draw_picker(f, area, p, &app.currency());
    }
    if app.help {
        draw_help(f, area);
    }
}

/// The last action's result, else what is wrong, else nothing.
fn notice_line(app: &App) -> Line<'static> {
    let s = app.snap.as_ref();
    let hint = |h: Option<&str>| h.map(|h| format!(" → {h}")).unwrap_or_default();
    if let Some((action, ids)) = &app.devices.confirm {
        return Line::styled(
            format!(
                " ? {action} {} devices: y to confirm, any key cancels",
                ids.len()
            ),
            Style::new().fg(ACCENT).add_modifier(Modifier::BOLD),
        );
    }
    if let Some((m, err)) = &app.msg {
        return Line::styled(
            format!(" {} {m}", if *err { "✗" } else { "✓" }),
            Style::new().fg(if *err { Color::Red } else { OK }),
        );
    }
    if let Some(e) = s.and_then(|s| s.error.as_deref()) {
        let (m, h) = fmt::explain(e);
        Line::styled(format!(" ✗ {m}{}", hint(h)), Style::new().fg(Color::Red))
    } else if let Some(r) = s.and_then(|s| s.restart_in_secs) {
        Line::styled(
            format!(" ! Miner crashed: restarting in {r} s"),
            Style::new().fg(Color::Yellow),
        )
    } else if let Some(b) = s
        .filter(|s| !s.is_active())
        .and_then(|s| s.start_blocker.as_deref())
    {
        let (m, h) = fmt::explain(b);
        Line::styled(
            format!(" ! Cannot start: {m}{}", hint(h)),
            Style::new().fg(Color::Yellow),
        )
    } else if let Some(j) = s.and_then(|s| s.job.as_ref()).filter(|j| !j.done) {
        Line::styled(
            format!(" … {} {:.0}%", fmt::job(&j.kind), j.progress * 100.0),
            Style::new().fg(FG),
        )
    } else if let Some(r) = s.and_then(|s| s.held.as_deref()) {
        Line::styled(
            format!(" … Mining is {}", fmt::held(r)),
            Style::new().fg(FG),
        )
    } else if let Some((m, h)) = s.and_then(fmt::slowed) {
        Line::styled(format!(" ! {m}{}", hint(h)), Style::new().fg(Color::Yellow))
    } else {
        Line::default()
    }
}

/// The three views.
fn draw_tabs(f: &mut Frame, tabs: Rect, app: &App) {
    let d = &app.devices;
    let problems = d.rows.iter().filter(|r| r.issue.is_some()).count();
    let mut spans = vec![Span::styled(
        " Erebor ",
        Style::new().add_modifier(Modifier::BOLD),
    )];
    let others = if d.rows.is_empty() {
        String::new()
    } else {
        format!(" {}", d.rows.len())
    };
    for (v, key, name) in [
        (View::Computer, "1", "This computer".to_string()),
        (View::Devices, "2", format!("Devices{others}")),
        (View::Log, "3", "Log".to_string()),
    ] {
        let on = app.view == v;
        spans.push(Span::raw("  "));
        spans.push(if on {
            Span::styled(format!(" {key} {name} "), PICKED)
        } else {
            dim(format!(" {key} {name} "))
        });
        if v == View::Devices && problems > 0 {
            spans.push(plain(format!("⚠{problems}"), Color::Yellow));
        }
    }
    let line = Line::from(spans);
    let version = format!("v{} ", env!("CARGO_PKG_VERSION"));
    if line.width() + version.len() + 2 <= tabs.width as usize {
        f.render_widget(
            Paragraph::new(Line::from(dim(version)).right_aligned()),
            tabs,
        );
    }
    f.render_widget(Paragraph::new(line), tabs);
}

/// What this computer is doing.
fn status_line(app: &App) -> Line<'static> {
    let mut left = vec![Span::raw(" ")];
    match &app.snap {
        Some(s) => {
            left.push(Span::styled(
                format!("● {}", fmt::state(&s.state)),
                Style::new()
                    .fg(state_color(&s.state))
                    .add_modifier(Modifier::BOLD),
            ));
            if s.is_active() {
                left.push(plain(format!("  {}", fmt::duration(s.uptime_secs)), FG));
            }
            left.push(plain(format!("   {} ({})", s.coin_name, s.coin), FG));
            left.push(dim(format!(
                " · {}{}",
                s.algo,
                if s.auto_coin { " · auto" } else { "" }
            )));
            if s.demo {
                left.push(plain("   DEMO (simulated)", Color::Yellow));
            }
            if let Some(x) = fmt::dev_fee_session(s) {
                left.push(plain(format!("   {x}"), Color::Yellow));
            }
        }
        None => left.push(Span::styled(
            "● Offline",
            Style::new().fg(Color::Red).add_modifier(Modifier::BOLD),
        )),
    }
    Line::from(left)
}

fn draw_keys(f: &mut Frame, area: Rect, app: &App) {
    let mut keys: Vec<(&str, &str)> = match app.view {
        _ if app.picker.is_some() => vec![("↑↓", "choose"), ("Enter", "mine it"), ("Esc", "back")],
        _ if app.devices.filtering => vec![("Enter", "keep filter"), ("Esc", "clear")],
        View::Devices => vec![
            ("↑↓", "move"),
            ("Space", "mark"),
            ("a", "all"),
            ("S", "start"),
            ("X", "stop"),
            ("R", "restart"),
            ("/", "filter"),
            ("o", "sort"),
        ],
        View::Log => vec![("↑↓", "scroll"), ("Home/End", "oldest/newest")],
        View::Computer => {
            let state = app.snap.as_ref().map_or("offline", |s| s.state.as_str());
            let pause = app
                .snap
                .as_ref()
                .and_then(|s| s.miner.as_ref())
                .is_some_and(|m| m.supports_pause);
            let mut k = match state {
                "running" if pause => vec![("P", "pause"), ("X", "stop"), ("R", "restart")],
                "running" => vec![("X", "stop"), ("R", "restart")],
                "paused" => vec![("P", "resume"), ("X", "stop")],
                "offline" => vec![],
                _ => vec![("S", "start")],
            };
            if state != "offline" {
                k.extend([("C", "coin"), ("E", "power")]);
            }
            k
        }
    };
    if app.picker.is_none() && !app.devices.filtering {
        keys.extend([("Tab", "view"), ("?", "help"), ("Q", "quit")]);
    }
    // Narrow terminal: drop the least needed keys (just before help and quit) until it fits.
    let width = |k: &[(&str, &str)]| -> usize {
        k.iter()
            .map(|(a, b)| a.chars().count() + b.chars().count() + 4)
            .sum()
    };
    while width(&keys) > area.width as usize && keys.len() > 3 {
        keys.remove(keys.len() - 3);
    }
    let mut spans = vec![];
    for (k, l) in keys {
        spans.push(Span::styled(
            format!(" {k}"),
            Style::new().add_modifier(Modifier::BOLD),
        ));
        spans.push(dim(format!(" {l}  ")));
    }
    f.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draw_computer(f: &mut Frame, area: Rect, s: &Snapshot, app: &App) {
    let cfg = app.cfg.clone().unwrap_or_default();
    let active = s.is_active();

    // Mining (left) and money/limits (right).
    let total = s.accepted + s.rejected;
    let mut shares = vec![
        plain(format!("{} ✓", s.accepted), OK),
        plain(
            format!("  {} ✗", s.rejected),
            if s.rejected > 0 { Color::Yellow } else { DIM },
        ),
    ];
    if total > 0 {
        shares.push(dim(format!(
            "  {:.1}% rejected",
            s.rejected as f64 * 100.0 / total as f64
        )));
    }
    let pool = match (&s.pool, s.pool_connected) {
        (Some(p), true) => vec![plain("● ", OK), plain(p.clone(), FG)],
        (Some(p), false) => vec![plain("◌ ", Color::Yellow), plain(p.clone(), FG)],
        (None, _) => vec![plain(format!("{}:{}", cfg.pool.host, cfg.pool.port), FG)],
    };
    let worker = erebor_core::fleet::pool_name(&app.dir);
    let miner = s.miner.as_ref().map_or(fmt::NA.to_string(), |m| {
        format!("{} {}", m.name, m.version.clone().unwrap_or_default())
            .trim()
            .to_string()
    });
    let left = vec![
        kv("Shares", shares),
        kv("Pool", pool),
        kv("Worker", vec![plain(worker, FG)]),
        kv("Miner", vec![plain(miner, FG)]),
        if app.mines_on_gpu() {
            kv(
                "GPU use",
                vec![plain(fmt::gpu_performance(&cfg.performance), FG)],
            )
        } else {
            kv(
                "CPU use",
                vec![plain(fmt::performance(&cfg.performance), FG)],
            )
        },
    ];

    // Hardware: a line each, readings in columns.
    let limit = cfg.safety.max_temp_c;
    let two_cols = area.width >= 76;
    let card_w = if two_cols { area.width / 2 } else { area.width };
    let name_w = (card_w as usize).saturating_sub(30).clamp(4, 26);
    let part = |label: String, name: &str, temp, watts: String, load: String| {
        let name: String = name.chars().take(name_w).collect();
        let t = temp_span(temp, limit);
        Line::from(vec![
            dim(format!(" {label:<7}")),
            Span::raw(format!("{name:<name_w$}")),
            Span::styled(format!("{:>7}", t.content), t.style),
            Span::raw(format!("{watts:>7}{load:>5}")),
        ])
    };
    let mut right = vec![
        Line::from(vec![
            dim(format!(" {:<7}", "Power")),
            Span::raw(fmt::power(s.power_w, &s.power_source)),
        ]),
        part("CPU".into(), "", s.cpu_temp_c, String::new(), String::new()),
    ];
    right.extend(s.gpus.iter().enumerate().map(|(i, g)| {
        part(
            format!("GPU {i}"),
            &g.name,
            g.temp_c,
            g.power_w.map_or(fmt::NA.into(), |w| format!("{w:.0} W")),
            g.util_percent
                .map_or(fmt::NA.into(), |u| format!("{u:.0}%")),
        )
    }));

    let hero_h = hero_height(area);
    let (left_h, right_h) = (left.len() as u16 + 2, right.len() as u16 + 2);
    let cards_h = if two_cols {
        left_h.max(right_h)
    } else {
        left_h + right_h
    };
    let chart_h = match area.height.saturating_sub(hero_h + cards_h) {
        0..5 => 0,
        5..16 => 5,
        16..24 => 8,
        _ => 11,
    };
    let [hero, chart, cards, logs] = Layout::vertical([
        Constraint::Length(hero_h),
        Constraint::Length(chart_h),
        Constraint::Length(cards_h),
        Constraint::Min(0),
    ])
    .areas(area);

    let (figures, money) = figures(s, &cfg);
    look::hero(f, hero, status_line(app), &figures, money);
    if chart_h > 0 {
        draw_chart(f, chart, app, fmt::hashrate(s.hashrate.filter(|_| active)));
    }
    let [l, r] = if two_cols {
        Layout::horizontal([Constraint::Fill(1); 2]).areas(cards)
    } else {
        Layout::vertical([Constraint::Length(left_h), Constraint::Length(right_h)]).areas(cards)
    };
    f.render_widget(
        Paragraph::new(left).block(look::card("Mining", "", l.width)),
        l,
    );
    let stop = format!("stops above {limit:.0} °C");
    f.render_widget(
        Paragraph::new(right).block(look::card("Hardware", &stop, r.width)),
        r,
    );
    draw_log(f, logs, app, "Log");
}

/// The two big figures, what a day leaves and the speed, and the line of money under them.
fn figures(s: &Snapshot, cfg: &AppConfig) -> (Vec<Figure>, Line<'static>) {
    let e = s.earnings.clone().unwrap_or_default();
    let day = if s.is_active() {
        "day"
    } else {
        "day when mining"
    };
    let mut figures = vec![];
    let cash = erebor_core::coins::money;
    let mut money = vec![];
    if let Some(value) = e.value_per_day {
        let (number, unit, color) = match e.net_per_day {
            Some(n) => (n, "net", if n < 0.0 { Color::Red } else { FG }),
            None => (value, "", FG),
        };
        figures.push(Figure {
            number: format!("{number:+.2}"),
            unit: format!("{}/{day} {unit}", e.currency)
                .trim_end()
                .to_string(),
            color,
        });
        if e.net_per_day.is_some() {
            money.push(format!("{}/day earned", cash(value, &e.currency)));
        }
        money.push(match e.energy_cost_per_day {
            Some(c) => format!("{} electricity", cash(c, &e.currency)),
            None if cfg.energy.price_per_kwh.is_none() => "no kWh price set".into(),
            None => "electricity n/a".into(),
        });
        money.extend(fmt::earnings_over(s, 30.0).map(|m| format!("{m}/month")));
    } else {
        money.push("Earnings n/a".into());
    }
    if s.is_active() && s.hashrate.is_some() {
        let h = fmt::hashrate(s.hashrate);
        let (n, unit) = h.split_once(' ').unwrap_or((&h, ""));
        figures.push(Figure {
            number: n.into(),
            unit: unit.into(),
            color: FG,
        });
    }
    (figures, Line::from(dim(format!(" {}", money.join(" · ")))))
}

/// The last 5 minutes: is it steady, did it drop?
fn draw_chart(f: &mut Frame, area: Rect, app: &App, now: String) {
    let known: Vec<f64> = app.hash.iter().flatten().copied().collect();
    let (lo, hi) = known
        .iter()
        .fold((f64::MAX, 0f64), |(a, b), &h| (a.min(h), b.max(h)));
    let note = if known.is_empty() {
        "5 min".to_string()
    } else {
        let h = |v| fmt::hashrate(Some(v));
        let avg = h(known.iter().sum::<f64>() / known.len() as f64);
        if area.width >= 76 {
            format!("5 min · avg {avg} · min {} · max {}", h(lo), h(hi))
        } else {
            format!("5 min · avg {avg}")
        }
    };
    let title = format!("Hashrate {now}");
    let block = look::card(&title, &note, area.width);
    if hi > 0.0 {
        // Room around the line, so what is steady looks steady.
        let pad = (hi - lo).max(hi * 0.04) * 0.5;
        let last = app.hash.len().saturating_sub(1).max(1) as f64;
        f.render_widget(
            Canvas::default()
                .block(block)
                .marker(Marker::Braille)
                .x_bounds([0.0, last])
                .y_bounds([lo - pad, hi + pad])
                .paint(|ctx| {
                    for (i, w) in app.hash.windows(2).enumerate() {
                        // A gap in the readings stays a gap.
                        if let [Some(a), Some(b)] = *w {
                            let x = i as f64;
                            ctx.draw(&canvas::Line::new(x, a, x + 1.0, b, ACCENT));
                        }
                    }
                }),
            area,
        );
    } else {
        f.render_widget(Paragraph::new(dim(" not mining")).block(block), area);
    }
    if app.snow.is_some() {
        look::snow_cap(f, area);
    }
}

fn draw_log(f: &mut Frame, area: Rect, app: &App, title: &str) {
    let [r, logs] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(area);
    let h = logs.height as usize;
    let max_scroll = app.logs.len().saturating_sub(h);
    let end = app.logs.len() - app.scroll.min(max_scroll);
    let lines: Vec<Line> = app.logs[end.saturating_sub(h)..end]
        .iter()
        .map(|l| Line::styled(format!(" {l}"), Style::new().fg(DIM)))
        .collect();
    let title = if app.scroll > 0 {
        format!("{title} · ↑ {} lines back", app.scroll.min(max_scroll))
    } else {
        title.to_string()
    };
    let bold = Style::new().add_modifier(Modifier::BOLD);
    f.render_widget(Paragraph::new(Line::styled(format!(" {title}"), bold)), r);
    f.render_widget(Paragraph::new(lines), logs);
}

fn centered(area: Rect, w: u16, h: u16) -> Rect {
    let (w, h) = (area.width.min(w), area.height.min(h));
    Rect::new(
        area.x + (area.width - w) / 2,
        area.y + (area.height - h) / 2,
        w,
        h,
    )
}

fn draw_picker(f: &mut Frame, area: Rect, p: &Picker, currency: &str) {
    let r = centered(area, 78, (p.items.len() as u16 + 4).max(8));
    let inner = (r.height as usize).saturating_sub(3);
    let first = p.cursor.saturating_sub(inner.saturating_sub(1));
    let mut lines = vec![Line::styled(
        format!(
            " {:<11} {:<18} {:<11} {:<4} {:>11} {:>14}",
            "COIN",
            "NAME",
            "ALGO",
            "DEV",
            "HASHRATE",
            format!("{currency}/DAY")
        ),
        Style::new().fg(DIM),
    )];
    for (i, (_, label, blocker)) in p.items.iter().enumerate().skip(first).take(inner) {
        let style = match (i == p.cursor, blocker.is_some()) {
            (true, _) => PICKED,
            (false, true) => Style::new().fg(DIM),
            (false, false) => Style::new().fg(FG),
        };
        let note = blocker
            .as_ref()
            .filter(|_| i == p.cursor)
            .map(|b| format!("  {b}"))
            .unwrap_or_default();
        lines.push(Line::styled(format!(" {label}{note}"), style));
    }
    f.render_widget(Clear, r);
    f.render_widget(
        Paragraph::new(lines).block(look::card("Coin to mine", "", r.width)),
        r,
    );
}

fn draw_help(f: &mut Frame, area: Rect) {
    let r = centered(area, 72, 26);
    let section = |t: &str| Line::styled(format!(" {t}"), Style::new().fg(DIM));
    let key = |k: &str, v: &str| {
        Line::from(vec![
            Span::styled(format!("   {k:<14}"), Style::new().fg(ACCENT)),
            Span::styled(v.to_string(), Style::new().fg(FG)),
        ])
    };
    let lines = vec![
        section("Everywhere"),
        key("1 2 3 / Tab", "this computer · devices · log"),
        key("Q / Esc", "close the dashboard: mining keeps running"),
        section("This computer"),
        key("S X R", "start · stop · restart mining"),
        key("P", "pause / resume (if the miner supports it)"),
        key("C", "choose the coin (Auto: most profitable)"),
        key("E", "power: eco → balanced → max"),
        key("↑↓ PgUp PgDn", "scroll the log"),
        section("Devices"),
        key("↑↓ j k", "move · PgUp PgDn Home End"),
        key("Space / a", "mark one / all shown (again: none)"),
        key("S X R", "start · stop · restart marked, else current"),
        key("/", "filter by name, algo, coin"),
        key("o", "sort: problems, name, hashrate, temp, net"),
        Line::raw(""),
        section("From the shell: erebor status --all · erebor devices · erebor logs -f"),
        Line::raw(""),
        section("Any key closes this help."),
    ];
    f.render_widget(Clear, r);
    f.render_widget(
        Paragraph::new(lines)
            .wrap(Wrap { trim: false })
            .block(look::card("Help", "", r.width)),
        r,
    );
}

#[cfg(test)]
mod tests;
