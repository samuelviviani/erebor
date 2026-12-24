//! The Devices view: every device this installation manages (`fleet_list`), problems
//! first, with bulk start/stop/restart. Same registry and operations as `erebor devices`.
//!
//! The data comes from the agent's always-on controller over the local socket; when the
//! desktop app owns the engine (no controller on the socket) the view opens the registry
//! itself and polls it in the background, as the CLI does.

use crate::look::{self, Figure};
use crate::{dim, fmt, hero_height, plain, ACCENT, DIM, FG, OK};
use erebor_core::controller::{self, Conn, DeviceKind, DeviceRow, Fleet, Mining, OpResult};
use erebor_core::ipc;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Cell, Paragraph, Row, Table, TableState};
use ratatui::Frame;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Sort {
    Issue,
    Name,
    Hashrate,
    Temp,
    Net,
}

impl Sort {
    fn next(self) -> Self {
        match self {
            Sort::Issue => Sort::Name,
            Sort::Name => Sort::Hashrate,
            Sort::Hashrate => Sort::Temp,
            Sort::Temp => Sort::Net,
            Sort::Net => Sort::Issue,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Sort::Issue => "problems first",
            Sort::Name => "name",
            Sort::Hashrate => "hashrate",
            Sort::Temp => "temperature",
            Sort::Net => "net/day",
        }
    }
}

enum Src {
    Agent,
    Local(Arc<Fleet>),
}

pub struct Devices {
    pub rows: Vec<DeviceRow>,
    pub overview: Value,
    /// Index into `visible()`.
    pub cursor: usize,
    pub marked: BTreeSet<String>,
    pub sort: Sort,
    pub filter: String,
    /// Typing a filter: keys go to `filter`.
    pub filtering: bool,
    /// A bulk action waiting for `y`: (action, ids).
    pub confirm: Option<(&'static str, Vec<String>)>,
    pub error: Option<String>,
    src: Option<Src>,
}

impl Default for Devices {
    fn default() -> Self {
        Self {
            rows: vec![],
            overview: Value::Null,
            cursor: 0,
            marked: BTreeSet::new(),
            sort: Sort::Issue,
            filter: String::new(),
            filtering: false,
            confirm: None,
            error: None,
            src: None,
        }
    }
}

fn issue_rank(r: &DeviceRow) -> u8 {
    match r.issue.as_ref().map(|i| i.level.as_str()) {
        Some("err") => 0,
        Some(_) => 1,
        None => 2,
    }
}

impl Devices {
    fn call(&mut self, dir: &Path, cmd: &str, args: &Value) -> Result<Value, String> {
        if self.src.is_none() {
            let info = ipc::call(dir, "agent_info", &Value::Null).map_err(code)?;
            self.src = Some(if info["fleet"] == true {
                Src::Agent
            } else {
                let d = dir.to_path_buf();
                let local: controller::LocalCall = Arc::new(move |c, a| ipc::call(&d, c, a));
                let f = Fleet::open(dir, Some(local))?;
                let bg = f.clone();
                // ponytail: polls every device each 10 s, as `erebor devices` does once;
                // only while the desktop app owns the engine (the agent streams instead).
                std::thread::spawn(move || loop {
                    bg.refresh_once();
                    std::thread::sleep(Duration::from_secs(10));
                });
                Src::Local(f)
            });
        }
        match self.src.as_ref() {
            Some(Src::Agent) => ipc::call(dir, cmd, args).map_err(code),
            Some(Src::Local(f)) => controller::call(f, cmd, args).map_err(code),
            None => unreachable!(),
        }
    }

    pub fn refresh(&mut self, dir: &Path) {
        match self.call(dir, "fleet_list", &Value::Null) {
            Ok(v) => {
                self.rows = serde_json::from_value(v["devices"].clone()).unwrap_or_default();
                self.overview = v["overview"].clone();
                self.error = None;
                let ids: BTreeSet<&str> = self.rows.iter().map(|r| r.id.as_str()).collect();
                self.marked.retain(|m| ids.contains(m.as_str()));
            }
            Err(e) => self.error = Some(e),
        }
    }

    /// The rows shown: filtered, then sorted.
    pub fn visible(&self) -> Vec<&DeviceRow> {
        let q = self.filter.to_lowercase();
        let mut v: Vec<&DeviceRow> = self
            .rows
            .iter()
            .filter(|r| {
                q.is_empty()
                    || [
                        Some(r.name.as_str()),
                        Some(r.address.as_str()),
                        r.algo.as_deref(),
                        r.coin.as_deref(),
                        Some(kind(r.kind)),
                    ]
                    .into_iter()
                    .flatten()
                    .any(|s| s.to_lowercase().contains(&q))
            })
            .collect();
        let desc = |a: Option<f64>, b: Option<f64>| {
            b.unwrap_or(f64::MIN).total_cmp(&a.unwrap_or(f64::MIN))
        };
        v.sort_by(|a, b| {
            match self.sort {
                Sort::Issue => issue_rank(a).cmp(&issue_rank(b)),
                Sort::Name => std::cmp::Ordering::Equal,
                Sort::Hashrate => desc(a.hashrate, b.hashrate),
                Sort::Temp => desc(a.temp_c.map(f64::from), b.temp_c.map(f64::from)),
                Sort::Net => desc(a.net_day, b.net_day),
            }
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        v
    }

    /// What an action applies to: the marked devices, else the one under the cursor.
    pub fn targets(&self) -> Vec<String> {
        if !self.marked.is_empty() {
            return self.marked.iter().cloned().collect();
        }
        self.visible()
            .get(self.cursor)
            .map(|r| vec![r.id.clone()])
            .unwrap_or_default()
    }

    pub fn move_by(&mut self, d: isize) {
        let n = self.visible().len();
        self.cursor = (self.cursor as isize + d).clamp(0, n.saturating_sub(1) as isize) as usize;
    }

    pub fn toggle_mark(&mut self) {
        if let Some(id) = self.visible().get(self.cursor).map(|r| r.id.clone()) {
            if !self.marked.remove(&id) {
                self.marked.insert(id);
            }
        }
        self.move_by(1);
    }

    /// Mark every visible device, or clear the marks when all already are.
    pub fn mark_all(&mut self) {
        let ids: BTreeSet<String> = self.visible().iter().map(|r| r.id.clone()).collect();
        if ids.is_subset(&self.marked) {
            self.marked.clear();
        } else {
            self.marked.extend(ids);
        }
    }

    pub fn cycle_sort(&mut self) {
        self.sort = self.sort.next();
        self.cursor = 0;
    }

    /// Start right away; stop and restart of more than one device ask for `y` first.
    pub fn request(&mut self, dir: &Path, action: &'static str) -> Option<(String, bool)> {
        let ids = self.targets();
        if ids.is_empty() {
            return None;
        }
        if ids.len() > 1 && action != "start" {
            self.confirm = Some((action, ids));
            return None;
        }
        Some(self.run(dir, action, ids))
    }

    pub fn run(&mut self, dir: &Path, action: &str, ids: Vec<String>) -> (String, bool) {
        let r = self
            .call(dir, "fleet_mining", &json!({"ids": ids, "action": action}))
            .and_then(|v| serde_json::from_value::<Vec<OpResult>>(v).map_err(|e| e.to_string()));
        let out = match r {
            Ok(res) => summary(action, &res),
            Err(e) => (format!("{action}: {}", fmt::explain(&e).0), true),
        };
        self.refresh(dir);
        out
    }
}

fn code(v: Value) -> String {
    v.as_str().map_or_else(|| v.to_string(), str::to_string)
}

/// "restart: 11 done · 1 failed (rig-07: unreachable)".
pub fn summary(action: &str, res: &[OpResult]) -> (String, bool) {
    let n = |s: &str| res.iter().filter(|r| r.state == s).count();
    let failed: Vec<&OpResult> = res
        .iter()
        .filter(|r| r.state != "completed" && r.state != "skipped")
        .collect();
    let mut s = format!("{action}: {} done", n("completed"));
    if n("skipped") > 0 {
        s += &format!(" · {} skipped", n("skipped"));
    }
    if let Some(f) = failed.first() {
        s += &format!(
            " · {} failed ({}: {}{})",
            failed.len(),
            f.name,
            fmt::explain(f.error.as_deref().unwrap_or(&f.state)).0,
            if failed.len() > 1 { ", …" } else { "" }
        );
    }
    (s, !failed.is_empty())
}

pub fn kind(k: DeviceKind) -> &'static str {
    match k {
        DeviceKind::LocalPc => "this PC",
        DeviceKind::RemotePc => "PC",
        DeviceKind::Server => "server",
        DeviceKind::GpuRig => "GPU rig",
        DeviceKind::CpuRig => "CPU rig",
    }
}

fn state(r: &DeviceRow) -> (&'static str, Color) {
    match r.conn {
        Conn::Online => match r.mining {
            Mining::Mining => ("mining", OK),
            Mining::Error => ("error", Color::Red),
            Mining::Starting => ("starting", Color::Yellow),
            Mining::Stopping => ("stopping", Color::Yellow),
            Mining::Maintenance => ("maintenance", Color::Yellow),
            Mining::Idle => ("idle", DIM),
        },
        Conn::Connecting => ("connecting", Color::Yellow),
        Conn::Unauthorized => ("unauthorized", Color::Red),
        Conn::Unreachable => ("unreachable", Color::Red),
        Conn::Offline => ("offline", DIM),
    }
}

/// The issue column: what needs looking at, with its reading.
/// `true` when it is an error (red), else a warning. Shared with `erebor devices`.
pub fn issue(r: &DeviceRow) -> Option<(String, bool)> {
    let i = r.issue.as_ref()?;
    let v = i.value;
    let text = match i.code.as_str() {
        "hot" => format!("hot {}", fmt::temp(v.map(|t| t as f32))),
        "rejected" => format!("rejects {:.1}%", v.unwrap_or(0.0)),
        "loss" => format!("loss {:.2} {}/day", v.unwrap_or(0.0), r.currency),
        "mining_error" => "miner error".into(),
        "conn" => "not connected".into(),
        c => c.replace('_', " "),
    };
    Some((text, i.level == "err"))
}

fn opt(v: Option<String>) -> String {
    v.unwrap_or_else(|| "—".into())
}

pub fn draw(f: &mut Frame, area: Rect, d: &Devices) {
    let rows = d.visible();
    let [top, _, table, detail] = Layout::vertical([
        Constraint::Length(hero_height(area)),
        Constraint::Length(1),
        Constraint::Min(3),
        Constraint::Length(4),
    ])
    .areas(area);

    // Totals: devices, mining, power, per-algorithm hashrate, money.
    let o = &d.overview;
    let problems = d.rows.iter().filter(|r| r.issue.is_some()).count();
    let mut l1 = vec![
        plain(format!(" {} devices", o["total"].as_u64().unwrap_or(0)), FG),
        dim(format!(
            " · {} online · {} mining",
            o["online"].as_u64().unwrap_or(0),
            o["mining"].as_u64().unwrap_or(0)
        )),
        dim(format!(" · {:.0} W", o["powerW"].as_f64().unwrap_or(0.0))),
    ];
    if problems > 0 {
        l1.push(plain(
            format!("   ⚠ {problems} need attention"),
            Color::Yellow,
        ));
    }
    let figures: Vec<Figure> = o["money"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            // Without an energy price, what they bring in.
            let net = m["netDay"].as_f64();
            let n = net.or(m["revenueDay"].as_f64())?;
            Some(Figure {
                number: format!("{n:+.2}"),
                unit: format!(
                    "{}/day{}",
                    m["currency"].as_str().unwrap_or(""),
                    if net.is_some() { " net" } else { "" }
                ),
                color: if n < 0.0 { Color::Red } else { FG },
            })
        })
        .collect();
    let mut l2 = vec![dim(" ")];
    l2.extend(
        o["hashrate"]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|h| {
                [
                    plain(fmt::hashrate(h["hashrate"].as_f64()), FG),
                    dim(format!(
                        " {} ×{}   ",
                        h["algo"].as_str().unwrap_or(""),
                        h["devices"]
                    )),
                ]
            }),
    );
    look::hero(f, top, Line::from(l1), &figures, Line::from(l2));

    if let Some(e) = &d.error {
        let (m, h) = fmt::explain(e);
        let lines = vec![
            Line::styled(format!(" {m}."), Style::new().fg(Color::Red)),
            Line::styled(format!(" {}", h.unwrap_or("")), Style::new().fg(FG)),
        ];
        f.render_widget(Paragraph::new(lines), table);
        return;
    }
    if d.overview.is_null() {
        f.render_widget(Paragraph::new(dim(" Reading the devices…")), table);
        return;
    }
    if d.rows.len() <= 1 {
        let lines = vec![
            Line::raw(""),
            Line::styled(
                " Only this computer so far. Manage your others from here:",
                Style::new().fg(FG),
            ),
            Line::styled(
                "   erebor devices add --code CODE     a computer (run `erebor agent setup` on it)",
                Style::new().fg(DIM),
            ),
            Line::styled(
                "   erebor sim --pair     a simulated farm to try it",
                Style::new().fg(DIM),
            ),
        ];
        f.render_widget(Paragraph::new(lines), table);
        return;
    }

    // Narrow terminal: kind and algorithm go (the detail below still shows them).
    let wide = area.width >= 110;
    let keep = |i: usize| wide || !matches!(i, 2 | 5);
    let pick = |v: Vec<Cell<'static>>| -> Vec<Cell<'static>> {
        v.into_iter()
            .enumerate()
            .filter(|(i, _)| keep(*i))
            .map(|(_, c)| c)
            .collect()
    };
    let head = Row::new(pick(
        [
            "", "NAME", "KIND", "STATE", "HASHRATE", "ALGO", "TEMP", "POWER", "NET/DAY", "ISSUE",
        ]
        .map(Cell::from)
        .to_vec(),
    ))
    .style(Style::new().fg(DIM));
    let body = rows.iter().map(|r| {
        let (st, sc) = state(r);
        let (iss, err) = issue(r).unwrap_or_default();
        let ic = if err { Color::Red } else { Color::Yellow };
        let mark = if d.marked.contains(&r.id) { "✓" } else { " " };
        Row::new(pick(vec![
            Cell::from(plain(format!(" {mark}"), ACCENT)),
            Cell::from(r.name.clone()),
            Cell::from(dim(kind(r.kind))),
            Cell::from(plain(format!("● {st}"), sc)),
            Cell::from(plain(opt(r.hashrate.map(|h| fmt::hashrate(Some(h)))), FG)),
            Cell::from(dim(opt(r.algo.clone()))),
            Cell::from(plain(
                opt(r.temp_c.map(|t| format!("{t:.0}°C"))),
                match (r.temp_c, r.max_temp_c) {
                    (Some(t), Some(m)) if t >= m => Color::Red,
                    (Some(t), Some(m)) if t >= m - 10.0 => Color::Yellow,
                    _ => FG,
                },
            )),
            Cell::from(plain(opt(r.power_w.map(|w| format!("{w:.0} W"))), FG)),
            Cell::from(plain(
                opt(r.net_day.map(|n| format!("{n:.2}"))),
                if r.net_day.is_some_and(|n| n < 0.0) {
                    Color::Red
                } else {
                    FG
                },
            )),
            Cell::from(plain(iss, ic)),
        ]))
    });
    let widths: Vec<Constraint> = [
        Constraint::Length(2),
        Constraint::Fill(1),
        Constraint::Length(7),
        Constraint::Length(14),
        Constraint::Length(11),
        Constraint::Length(10),
        Constraint::Length(5),
        Constraint::Length(7),
        Constraint::Length(8),
        Constraint::Fill(1),
    ]
    .into_iter()
    .enumerate()
    .filter(|(i, _)| keep(*i))
    .map(|(_, c)| c)
    .collect();
    let mut ts =
        TableState::default().with_selected(Some(d.cursor.min(rows.len().saturating_sub(1))));
    f.render_stateful_widget(
        Table::new(body, widths)
            .header(head)
            .column_spacing(1)
            .highlight_symbol(Span::styled("▌", Style::new().fg(ACCENT)))
            .row_highlight_style(Style::new().add_modifier(Modifier::BOLD)),
        table,
        &mut ts,
    );

    // The device under the cursor, in full.
    let note = format!(
        "{}sort: {}{}{}",
        if d.marked.is_empty() {
            String::new()
        } else {
            format!("{} marked · ", d.marked.len())
        },
        d.sort.label(),
        if d.filter.is_empty() && !d.filtering {
            String::new()
        } else {
            format!(
                " · filter: {}{}",
                d.filter,
                if d.filtering { "▏" } else { "" }
            )
        },
        if rows.len() < d.rows.len() {
            format!(" · {} of {}", rows.len(), d.rows.len())
        } else {
            String::new()
        }
    );
    let mut lines = vec![];
    let mut name = "";
    if let Some(r) = rows.get(d.cursor) {
        name = &r.name;
        lines.push(Line::from(vec![dim(format!(
            " {} · {} · {}{}",
            r.address,
            r.hardware,
            opt(r.os.clone()),
            r.version
                .as_ref()
                .map(|v| format!(" · erebor {v}"))
                .unwrap_or_default()
        ))]));
        lines.push(Line::from(vec![
            dim(" "),
            plain(
                format!(
                    "{} · {} · {}",
                    opt(r.coin.clone()),
                    opt(r.algo.clone()),
                    opt(r.pool.clone())
                ),
                FG,
            ),
            dim(format!(
                "  shares {} ✓ {} ✗{}",
                r.accepted,
                r.rejected,
                if r.simulated { " · simulated" } else { "" }
            )),
        ]));
        if let Some(e) = &r.error {
            let (m, h) = fmt::explain(e);
            lines[1] = Line::styled(
                format!(" ✗ {m}{}", h.map(|h| format!(" → {h}")).unwrap_or_default()),
                Style::new().fg(Color::Red),
            );
        }
    }
    f.render_widget(
        Paragraph::new(lines).block(look::card(name, &note, area.width)),
        detail,
    );
}
