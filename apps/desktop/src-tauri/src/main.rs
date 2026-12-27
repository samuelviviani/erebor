// Release builds on Windows: no extra console window (the GUI shows mining status).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Tauri shell. Every GUI command goes through `call` to `erebor_core::rpc`, the same
//! dispatcher the `erebor` command line uses. No shell commands, no arbitrary process
//! execution: the only executables ever started are the miners installed from the
//! pinned manifest or explicitly selected by the user (and, on request, the OS tools
//! that register Erebor to start at login).

mod panel;

use erebor_core::autostart::{self, Kind, APP_LABEL};
use erebor_core::config::AppConfig;
use erebor_core::controller::LocalCall;
use erebor_core::engine::{self, Engine};
use erebor_core::ipc;
use erebor_core::remote::{self, RemoteConfig};
use erebor_core::rpc::{self, Shared};
use erebor_core::sim::Hub;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Manager, State};

/// Where the engine lives: our own, or the `erebor` background agent already running
/// here (it holds the data folder lock), reached over its local socket. Either way there
/// is one engine and one source of state.
enum Backend {
    Local(Shared),
    Agent(PathBuf),
}

/// The device controller: the agent's, always on, when it runs one (newer agents);
/// else our own, running while the app is open.
enum Devices {
    Own(Hub),
    Agent(PathBuf),
}

impl Devices {
    fn call(&self, cmd: &str, args: &Value) -> R<Value> {
        match self {
            Devices::Own(hub) => hub.call(cmd, args),
            Devices::Agent(dir) => ipc::call(dir, cmd, args),
        }
    }
}

struct AppState {
    backend: Backend,
    /// While we own the engine, `erebor` (CLI/TUI) controls it through this socket.
    _ipc: Option<ipc::Server>,
    /// Devices managed from here (this PC included); in demo mode a simulated set.
    fleet: Devices,
    remote: Arc<Mutex<Option<remote::server::Server>>>,
}

type R<T> = Result<T, Value>;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| Value::String(e.to_string()))?
}

/// Same dispatch as `call`, for the tray menu (already off the UI thread).
fn rpc_call(st: &AppState, cmd: &str, args: Value) -> R<Value> {
    match &st.backend {
        Backend::Local(e) => rpc::call(e, cmd, &args),
        Backend::Agent(dir) => ipc::call(dir, cmd, &args),
    }
}

/// Status and config for the tray and the notifier, which both look every 5 s: one read
/// serves both (a second asker within 4.9 s gets the same one).
fn status_and_config(st: &AppState) -> (Value, Value) {
    static LAST: std::sync::Mutex<Option<(std::time::Instant, Value, Value)>> =
        std::sync::Mutex::new(None);
    let mut last = erebor_core::lock(&LAST);
    if let Some((at, s, c)) = &*last {
        if at.elapsed() < std::time::Duration::from_millis(4900) {
            return (s.clone(), c.clone());
        }
    }
    let s = rpc_call(st, "get_status", Value::Null).unwrap_or_default();
    let c = rpc_call(st, "get_config", Value::Null).unwrap_or_default();
    *last = Some((std::time::Instant::now(), s.clone(), c.clone()));
    (s, c)
}

/// What the tray shows now, per line: a line is rewritten only when its text changes.
#[derive(Default)]
struct Shown(std::collections::HashMap<String, String>);

impl Shown {
    fn changed(&mut self, key: &str, text: &str) -> bool {
        if self.0.get(key).is_some_and(|t| t == text) {
            return false;
        }
        self.0.insert(key.to_string(), text.to_string());
        true
    }
}

/// The person's choice to keep Erebor out of the Dock (`hide_from_dock`), as last read.
static HIDE_FROM_DOCK: AtomicBool = AtomicBool::new(false);

/// The Dock follows the setting as soon as it changes, whoever changed it.
fn follow_dock_setting(app: &tauri::AppHandle, config: &Value) {
    let Some(hide) = config["hideFromDock"].as_bool() else {
        return;
    };
    if HIDE_FROM_DOCK.swap(hide, Ordering::SeqCst) == hide {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) {
            let focused = w.is_focused().unwrap_or(false);
            in_dock(app, true);
            // Leaving the Dock sends the window behind the others: back where it was.
            if focused {
                let _ = w.set_focus();
            }
        }
    }
}

/// macOS: in the Dock (and in ⌘Tab) only while the main window is open, and never when the
/// person hid it from there. Otherwise Erebor goes on from the menu bar alone.
fn in_dock(app: &tauri::AppHandle, yes: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if yes && !HIDE_FROM_DOCK.load(Ordering::SeqCst) {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    });
    #[cfg(not(target_os = "macos"))]
    let _ = (app, yes);
}

/// Bring the window back (tray, second launch, dock icon).
fn show_main(app: &tauri::AppHandle) {
    in_dock(app, true);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        // The pages poll only while shown (`lib/visible.ts`): hiding to the tray doesn't
        // change the page's visibility on every system.
        let _ = tauri::Emitter::emit(&w, "window-visible", true);
    }
}

/// The launch hand-off: the main window says it has loaded its data, the launch window
/// that it has no update to apply. Once both have (either order) the launch window
/// closes, and its closing shows the main window (`setup`), already filled in.
#[tauri::command]
fn launch_ready(app: tauri::AppHandle, window: tauri::Window) {
    static MAIN: AtomicBool = AtomicBool::new(false);
    static SPLASH: AtomicBool = AtomicBool::new(false);
    match window.label() {
        "main" => MAIN.store(true, Ordering::SeqCst),
        "splash" => SPLASH.store(true, Ordering::SeqCst),
        _ => return,
    }
    if MAIN.load(Ordering::SeqCst) && SPLASH.load(Ordering::SeqCst) {
        if let Some(s) = app.get_webview_window("splash") {
            let _ = s.close();
        }
    }
}

/// The three modes the tray offers (custom stays in the app).
const MODES: [&str; 3] = ["eco", "balanced", "performance"];

/// Tray: a pickaxe in the menu bar. On macOS a click opens the panel (`panel.rs`) and
/// the right click only offers to quit; elsewhere the menu is all there is, so it also says
/// the state, the other devices and the mode.
fn tray(app: &tauri::App, st: Arc<AppState>) -> tauri::Result<()> {
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
    use tauri::tray::TrayIconBuilder;
    let item = |id: &str, text: &str, on: bool| MenuItem::with_id(app, id, text, on, None::<&str>);
    // Read-only lines and the items whose text follows the state.
    let state_line = item("state", "Not mining", false)?;
    let fleet_line = item("fleet", "", false)?;
    // Like the macOS panel, where there is no panel (Linux tray icons get no clicks): the
    // estimate for the day, then one line per device.
    let money_line = item("money", "", false)?;
    let toggle = item("toggle", "Start mining", true)?;
    let names = ["Eco", "Balanced", "Performance"];
    let modes = MODES
        .iter()
        .zip(names)
        .map(|(id, name)| {
            CheckMenuItem::with_id(app, format!("mode_{id}"), name, true, false, None::<&str>)
        })
        .collect::<tauri::Result<Vec<_>>>()?;
    let mode = Submenu::with_items(app, "Mode", true, &[&modes[0], &modes[1], &modes[2]])?;
    let menu = Menu::with_items(
        app,
        &[
            &state_line,
            &PredefinedMenuItem::separator(app)?,
            &toggle,
            &item("stop60", "Stop for 1 hour", true)?,
            &item("stop180", "Stop for 3 hours", true)?,
            &mode,
            &PredefinedMenuItem::separator(app)?,
            &item("open", "Open Erebor", true)?,
            &item("settings", "App settings", true)?,
            &item("quit", "Quit Erebor", true)?,
        ],
    )?;
    let live = st.clone();
    let mut b = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("Erebor");
    // A line-drawn pickaxe: black as a template image on macOS (the system tints it for
    // light and dark menu bars), white on Linux top bars; the app icon on Windows.
    #[cfg(target_os = "macos")]
    {
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
        b = b
            .icon(tauri::include_image!("icons/tray-template.png"))
            .icon_as_template(true)
            .menu(&Menu::with_items(
                app,
                &[&item("quit", "Quit Erebor", true)?],
            )?)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, ev| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = ev
                {
                    panel::toggle(tray.app_handle());
                }
            });
    }
    #[cfg(target_os = "linux")]
    {
        b = b.icon(tauri::include_image!("icons/tray-light.png"));
    }
    #[cfg(windows)]
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.on_menu_event(move |app, ev| {
        let id = ev.id().as_ref().to_string();
        match id.as_str() {
            "open" => show_main(app),
            "settings" => {
                show_main(app);
                let _ = tauri::Emitter::emit_to(
                    app,
                    "main",
                    "navigate",
                    serde_json::json!({ "page": "settings", "id": null }),
                );
            }
            "quit" => app.exit(0),
            _ => {
                let st = st.clone();
                std::thread::spawn(move || {
                    let _ = match id.as_str() {
                        "stop60" => rpc_call(&st, "stop_for", serde_json::json!({"minutes": 60})),
                        "stop180" => rpc_call(&st, "stop_for", serde_json::json!({"minutes": 180})),
                        m if m.starts_with("mode_") => set_mode(&st, &m[5..]),
                        _ => {
                            let s = rpc_call(&st, "get_status", Value::Null).unwrap_or_default();
                            let on = matches!(s["state"].as_str(), Some("running" | "paused"))
                                || !s["held"].is_null();
                            rpc_call(
                                &st,
                                if on { "stop_mining" } else { "start_mining" },
                                Value::Null,
                            )
                        }
                    };
                });
            }
        }
    })
    .build(app)?;
    let Some(tray) = app.tray_by_id("main") else {
        return Ok(());
    };
    // The speed beside the icon in the macOS menu bar (and in the tooltip elsewhere),
    // so a glance is enough to know it is mining; the menu lines follow the state.
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let mut fleet_shown = false;
        let mut device_lines: Vec<tauri::menu::MenuItem<tauri::Wry>> = Vec::new();
        let mut shown = Shown::default();
        loop {
            let (s, c) = status_and_config(&live);
            let h = s["stats"]["hashrate10s"]
                .as_f64()
                .or_else(|| s["stats"]["hashrate60s"].as_f64())
                .filter(|h| *h > 0.0 && s["state"] == "running");
            let label = h.map(hashrate);
            if shown.changed("title", label.as_deref().unwrap_or_default()) {
                #[cfg(target_os = "macos")]
                let _ = tray.set_title(label.as_deref());
                let _ = tray.set_tooltip(Some(match &label {
                    Some(l) => format!("Erebor · {l}"),
                    None => "Erebor".to_string(),
                }));
            }
            // The rest is the menu's, which macOS doesn't show: the panel says it.
            if cfg!(target_os = "macos") {
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }

            let on =
                matches!(s["state"].as_str(), Some("running" | "paused")) || !s["held"].is_null();
            let state = if !s["held"].is_null() {
                "Waiting".to_string()
            } else if let Some(secs) = s["resumeInSecs"].as_u64() {
                let m = secs.div_ceil(60);
                format!("Resumes in {m} min")
            } else {
                match s["state"].as_str() {
                    Some("running") => match &label {
                        Some(h) => format!("Mining · {h}"),
                        None => "Mining".to_string(),
                    },
                    Some("paused") => "Mining paused".to_string(),
                    Some("error") => "Mining stopped by an error".to_string(),
                    _ => "Not mining".to_string(),
                }
            };
            if shown.changed("state", &state) {
                let _ = state_line.set_text(state);
            }
            let toggle_text = if on {
                "Stop mining".to_string()
            } else {
                "Start mining".to_string()
            };
            if shown.changed("toggle", &toggle_text) {
                let _ = toggle.set_text(toggle_text);
            }
            let preset = c["performance"][mode_field(&s)]
                .as_str()
                .unwrap_or_default();
            if shown.changed("mode", preset) {
                for (m, id) in modes.iter().zip(MODES) {
                    let _ = m.set_checked(preset == id);
                }
            }

            // The other devices, when there are any.
            let f = live
                .fleet
                .call("fleet_list", &Value::Null)
                .unwrap_or_default();
            let o = &f["overview"];
            let others = f["devices"]
                .as_array()
                .is_some_and(|d| d.iter().any(|d| d["kind"] != "local_pc"));
            if others {
                let (on, all, mining) = (
                    o["online"].as_u64(),
                    o["total"].as_u64(),
                    o["mining"].as_u64(),
                );
                let (on, all, mining) = (on.unwrap_or(0), all.unwrap_or(0), mining.unwrap_or(0));
                let text = format!("Devices: {on}/{all} online · {mining} mining");
                if shown.changed("fleet", &text) {
                    let _ = fleet_line.set_text(text);
                }
            }
            if others != fleet_shown {
                fleet_shown = others;
                let _ = if others {
                    menu.insert(&fleet_line, 1).and(menu.insert(&money_line, 2))
                } else {
                    menu.remove(&fleet_line).and(menu.remove(&money_line))
                };
            }
            // The day's estimate (net when the electricity is known), the speed and draw.
            let m = &o["money"][0];
            let (net, rev) = (m["netDay"].as_f64(), m["revenueDay"].as_f64());
            let cur = m["currency"].as_str().unwrap_or("EUR");
            let mut parts = Vec::new();
            if let Some(v) = net.or(rev) {
                let what = if net.is_some() {
                    "Net 24h"
                } else {
                    "Revenue 24h"
                };
                parts.push(format!("{what}: {}", erebor_core::coins::money(v, cur)));
            }
            if let [h] = o["hashrate"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
            {
                if let Some(v) = h["hashrate"].as_f64() {
                    parts.push(hashrate(v));
                }
            }
            if let Some(w) = o["powerW"].as_f64().filter(|w| *w > 0.0) {
                parts.push(format!("{w:.0} W"));
            }
            let money = parts.join(" · ");
            if shown.changed("money", &money) {
                let _ = money_line.set_text(money);
            }
            // One line per device: name, speed or state, hottest sensor.
            let rows: Vec<String> = if others {
                f["devices"]
                    .as_array()
                    .map(|d| {
                        d.iter()
                            .map(|r| {
                                let name = r["name"].as_str().unwrap_or("?");
                                let what = if r["conn"] != "online" {
                                    "unreachable".to_string()
                                } else if let Some(h) = r["hashrate"].as_f64().filter(|h| *h > 0.0)
                                {
                                    hashrate(h)
                                } else {
                                    "stopped".to_string()
                                };
                                match r["tempC"].as_f64() {
                                    Some(t) if r["conn"] == "online" => {
                                        format!("   {name} — {what} · {t:.0} °C")
                                    }
                                    _ => format!("   {name} — {what}"),
                                }
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            if rows.len() != device_lines.len() {
                for (i, d) in device_lines.drain(..).enumerate() {
                    let _ = menu.remove(&d);
                    shown.0.remove(&format!("device_{i}"));
                }
                for (i, _) in rows.iter().enumerate() {
                    if let Ok(d) = tauri::menu::MenuItem::with_id(
                        &handle,
                        format!("device_{i}"),
                        "",
                        false,
                        None::<&str>,
                    ) {
                        let _ = menu.insert(&d, 3 + i);
                        device_lines.push(d);
                    }
                }
            }
            for (i, (d, text)) in device_lines.iter().zip(&rows).enumerate() {
                if shown.changed(&format!("device_{i}"), text) {
                    let _ = d.set_text(text);
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(5));
        }
    });
    Ok(())
}

/// The mode the tray shows and sets: the graphics card's while a GPU coin is mined
/// (the miner runs with the processor off), else the processor's.
fn mode_field(status: &Value) -> &'static str {
    if status["coin"]["device"] == "gpu" {
        "gpuPreset"
    } else {
        "preset"
    }
}

/// Mode picked in the tray: saved like the app's mode selector does (a running miner
/// restarts with it).
fn set_mode(st: &AppState, mode: &str) -> R<Value> {
    if !MODES.contains(&mode) {
        return Err(Value::from("invalid_mode"));
    }
    let status = rpc_call(st, "get_status", Value::Null)?;
    let mut config = rpc_call(st, "get_config", Value::Null)?;
    config["performance"][mode_field(&status)] = Value::from(mode);
    rpc_call(st, "update_config", serde_json::json!({ "config": config }))
}

/// System notifications for problems (warnings and errors) on this PC and on the other
/// devices, also while the window sits in the tray, plus the monthly summary. While the
/// window is in front the app's own toasts say the same, so nothing is sent. Not in demo
/// mode.
fn notifier(app: tauri::AppHandle, st: Arc<AppState>, data_dir: PathBuf) {
    use erebor_core::config::Notify;
    use erebor_core::{controller::LOCAL_ID, notify};
    use tauri_plugin_notification::NotificationExt;
    std::thread::spawn(move || {
        // The first read sets the baseline: nothing from before the launch is repeated.
        let (mut last_alert, mut last_event) = (None::<u64>, None::<i64>);
        // The same problem of the same device at most once every 30 minutes.
        let mut sent: std::collections::HashMap<String, std::time::Instant> = Default::default();
        let problem = |v: &Value| matches!(v["level"].as_str(), Some("warning" | "error"));
        loop {
            std::thread::sleep(std::time::Duration::from_secs(5));
            let (status, config) = status_and_config(&st);
            follow_dock_setting(&app, &config);
            if status["demo"] == true {
                (last_alert, last_event) = (None, None);
                continue;
            }
            let n: Notify = serde_json::from_value(config["notify"].clone()).unwrap_or_default();
            let in_front = app.get_webview_window("main").is_some_and(|w| {
                w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false)
            });
            let show = |title: String, body: String| {
                if n.desktop && !in_front {
                    let _ = app.notification().builder().title(title).body(body).show();
                }
            };
            // Not sent for this device and problem in the last 30 minutes (then marked).
            let mut due = |key: String| {
                let thirty = std::time::Duration::from_secs(1800);
                if sent.get(&key).is_some_and(|t| t.elapsed() < thirty) {
                    return false;
                }
                sent.insert(key, std::time::Instant::now());
                true
            };

            let alerts = status["alerts"].as_array().cloned().unwrap_or_default();
            let max = alerts.iter().filter_map(|a| a["id"].as_u64()).max();
            if let Some(last) = last_alert {
                for a in alerts
                    .iter()
                    .filter(|a| a["id"].as_u64() > Some(last))
                    .filter(|a| problem(a) || notify::is_news(a["code"].as_str().unwrap_or("")))
                {
                    let code = a["code"].as_str().unwrap_or_default();
                    // What Erebor fixes by itself stays in the app's list.
                    if let Some((title, body)) = notify::message(code, a["detail"].as_str()) {
                        if due(format!("{LOCAL_ID}:{code}")) {
                            show(title, body);
                        }
                    }
                }
            }
            last_alert = max.max(last_alert).or(Some(0));

            // Not a repeat of anything on screen: shown even with the window in front.
            let summary = |title: String, body: String| {
                if n.desktop {
                    let _ = app.notification().builder().title(title).body(body).show();
                }
            };
            monthly_summary(&st, &data_dir, &config, &n, &summary);

            // Other devices; this PC's own alerts already came from its engine above.
            let since = last_event.unwrap_or(0);
            let Ok(events) = st.fleet.call(
                "fleet_events",
                &serde_json::json!({"sinceId": since, "limit": 50}),
            ) else {
                continue;
            };
            let events = events.as_array().cloned().unwrap_or_default();
            if last_event.is_some() {
                for e in events
                    .iter()
                    .rev()
                    .filter(|e| problem(e) && e["deviceId"] != LOCAL_ID)
                {
                    let name = e["deviceName"].as_str().unwrap_or_default();
                    let code = e["code"].as_str().unwrap_or_default();
                    let Some((headline, body)) = notify::device_message(code, e["detail"].as_str())
                    else {
                        continue;
                    };
                    let title = format!("{name} · {headline}");
                    let key = format!("{}:{code}", e["deviceId"].as_str().unwrap_or_default());
                    if !due(key) {
                        continue;
                    }
                    show(title, body);
                }
            }
            last_event = Some(
                events
                    .iter()
                    .filter_map(|e| e["id"].as_i64())
                    .fold(since, i64::max),
            );
        }
    });
}

/// Once a month, the first time Erebor runs in it: what last month mined, what the
/// electricity cost and what is left (a system notification). Remembered in
/// `<data dir>/summary-month`, so it is sent once even across restarts.
fn monthly_summary(
    st: &AppState,
    data_dir: &std::path::Path,
    config: &Value,
    n: &erebor_core::config::Notify,
    show: &dyn Fn(String, String),
) {
    use erebor_core::notify;
    if !n.monthly_summary {
        return;
    }
    let (label, name, from, to) = notify::last_month();
    let marker = data_dir.join("summary-month");
    if std::fs::read_to_string(&marker).is_ok_and(|m| m.trim() == label) {
        return;
    }
    let args = serde_json::json!({"rangeSecs": to - from, "to": to});
    let Ok(report) = rpc_call(st, "get_stats", args) else {
        return;
    };
    let _ = std::fs::write(&marker, &label);
    let currency = config["energy"]["currency"].as_str().unwrap_or("EUR");
    if let Some(body) = notify::month_summary(&name, &report["earnings"], currency) {
        show("Erebor".into(), body);
    }
}

/// Same format as the app (`hashrate` in src/lib/format.ts).
fn hashrate(h: f64) -> String {
    for (unit, div) in [("TH/s", 1e12), ("GH/s", 1e9), ("MH/s", 1e6), ("kH/s", 1e3)] {
        if h >= div {
            return format!("{:.2} {unit}", h / div);
        }
    }
    format!("{h:.0} H/s")
}

#[tauri::command]
async fn call(
    app: tauri::AppHandle,
    s: State<'_, Arc<AppState>>,
    cmd: String,
    args: Option<Value>,
) -> R<Value> {
    let st = s.inner().clone();
    blocking(move || {
        let args = args.unwrap_or(Value::Null);
        if cmd == "desktop_pair" {
            // Set to manage the others only: nothing to manage on it from elsewhere.
            let config = rpc_call(&st, "get_config", Value::Null)?;
            if serde_json::from_value::<AppConfig>(config).is_ok_and(|c| !c.mines_here()) {
                return Err("mining_off_here".into());
            }
            return match &st.backend {
                Backend::Local(engine) => {
                    remote::server::setup(engine, &st.remote).map_err(Value::from)
                }
                Backend::Agent(dir) => ipc::call(dir, "remote_setup", &Value::Null).map_err(|e| {
                    if e == "unknown_command" || e == "remote_setup_unavailable" {
                        Value::from("remote_setup_update_required")
                    } else {
                        e
                    }
                }),
            };
        }
        if cmd.starts_with("fleet_") {
            return st.fleet.call(&cmd, &args);
        }
        let r = rpc_call(&st, &cmd, args)?;
        // Both answer with the new settings.
        if cmd == "update_config" || cmd == "delete_all_data" {
            follow_dock_setting(&app, &r);
        }
        Ok(r)
    })
    .await
}

/// Whether Erebor opens at login.
#[tauri::command]
fn login_item() -> bool {
    autostart::is_installed(APP_LABEL, Kind::Login)
}

/// Open Erebor at login (this executable).
#[tauri::command]
fn set_login_item(enabled: bool) -> R<()> {
    let r = if enabled {
        let exe = std::env::current_exe().map_err(|e| Value::String(e.to_string()))?;
        autostart::install(APP_LABEL, &exe, &[], Kind::Login)
    } else {
        autostart::uninstall(APP_LABEL, Kind::Login)
    };
    r.map_err(Value::String)
}

/// The opening size (1168×704) shrunk to the screen's free area
/// on small laptops, so the window never opens with its edges off screen.
fn fit_to_screen(w: &tauri::WebviewWindow) {
    let (Ok(Some(m)), Ok(size)) = (w.current_monitor(), w.outer_size()) else {
        return;
    };
    let area = m.work_area().size;
    if size.width > area.width || size.height > area.height {
        let fit =
            tauri::PhysicalSize::new(size.width.min(area.width), size.height.min(area.height));
        let _ = w.set_size(fit);
        let _ = w.center();
    }
}

fn main() {
    let app = tauri::Builder::default()
        // A second launch (Start menu, desktop icon) shows the running app instead.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Position is remembered between launches (the menu bar panel hangs under its
        // icon instead, the launch window opens centred). Size is not: macOS restores it
        // past the minimum, so a window once shrunk opened squashed; it always opens at
        // the size in tauri.conf.json. Visibility neither: the launch window shows the
        // main one.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::SIZE
                        - tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .with_denylist(&["tray", "splash"])
                .build(),
        )
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let backend = match Engine::new(dir.clone(), engine::default_factory()) {
                Ok(engine) => {
                    // Also after an app update that interrupted mining.
                    let start = engine.config().start_on_launch | engine.take_resume_after_update();
                    let engine = Arc::new(Mutex::new(engine));
                    engine::spawn_loops(engine.clone());
                    if start {
                        let _ = engine.lock().unwrap().start(false);
                    }
                    Backend::Local(engine)
                }
                Err(e)
                    if e == "engine_busy"
                        && ipc::call(&dir, "agent_info", &Value::Null).is_ok() =>
                {
                    Backend::Agent(dir.clone())
                }
                Err(e) => return Err(e.into()),
            };
            let cfg = RemoteConfig::load(&dir);
            let remote = Arc::new(Mutex::new(match &backend {
                Backend::Local(e) if cfg.enabled => match remote::server::serve(e.clone(), &cfg) {
                    Ok(server) => Some(server),
                    Err(e) => {
                        eprintln!("remote control unavailable: {e}");
                        None
                    }
                },
                _ => None,
            }));
            let ipc = match &backend {
                Backend::Local(e) => {
                    let mut host = ipc::Host::new(e.clone(), "desktop", None);
                    let (engine, server) = (e.clone(), remote.clone());
                    host.remote_setup = Some(Arc::new(move || {
                        remote::server::setup(&engine, &server).map_err(Value::from)
                    }));
                    ipc::serve(host).ok()
                }
                _ => None,
            };
            // This PC in the device list, through the same backend as the rest of the app.
            let local: LocalCall = match &backend {
                Backend::Local(e) => {
                    let e = e.clone();
                    Arc::new(move |c, a| rpc::call(&e, c, a))
                }
                Backend::Agent(d) => {
                    let d = d.clone();
                    Arc::new(move |c, a| ipc::call(&d, c, a))
                }
            };
            let agent_fleet = matches!(&backend, Backend::Agent(d)
                if ipc::call(d, "agent_info", &Value::Null).is_ok_and(|i| i["fleet"] == true));
            let fleet = if agent_fleet {
                Devices::Agent(dir.clone())
            } else {
                Devices::Own(Hub::new(&dir, local))
            };
            let st = Arc::new(AppState {
                backend,
                _ipc: ipc,
                fleet,
                remote,
            });
            app.manage(st.clone());
            // Before any window shows, so the icon doesn't come and go in the Dock.
            if rpc_call(&st, "get_config", Value::Null).is_ok_and(|c| c["hideFromDock"] == true) {
                HIDE_FROM_DOCK.store(true, Ordering::SeqCst);
                in_dock(app.handle(), false);
            }
            if let Some(w) = app.get_webview_window("main") {
                fit_to_screen(&w);
            }
            // The launch window (src/Splash.tsx) checks for an update while the main one
            // loads hidden, then closes (`launch_ready`): the main window shows then, also
            // when it is closed by hand, so Erebor never starts with no window in sight.
            if let Some(splash) = app.get_webview_window("splash") {
                let h = app.handle().clone();
                splash.on_window_event(move |ev| {
                    if let tauri::WindowEvent::Destroyed = ev {
                        show_main(&h);
                    }
                });
            }
            notifier(app.handle().clone(), st.clone(), dir.clone());
            // Like a chat app: closing the window keeps Erebor (and mining) running in
            // the tray; "Quit" there exits. Without a tray (Linux without an indicator
            // service) closing still quits, so nothing is left running out of sight.
            match tray(app, st) {
                Ok(()) => {
                    if let Some(w) = app.get_webview_window("main") {
                        let w2 = w.clone();
                        w.on_window_event(move |ev| {
                            if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                                api.prevent_close();
                                let _ = w2.hide();
                                let _ = tauri::Emitter::emit(&w2, "window-visible", false);
                                in_dock(w2.app_handle(), false);
                            }
                        });
                    }
                }
                Err(e) => eprintln!("tray unavailable, closing the window quits: {e}"),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            call,
            login_item,
            set_login_item,
            launch_ready,
            panel::panel
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Erebor");

    app.run(|handle, event| {
        // macOS: clicking the Dock icon brings the hidden window back.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main(handle);
        }
        // Quitting (tray "Quit", Cmd+Q) always stops mining: nothing keeps mining once
        // Erebor is gone; `erebor agent` is the explicit way to mine without the app.
        if let tauri::RunEvent::Exit = event {
            if let Some(s) = handle.try_state::<Arc<AppState>>() {
                // Controllers hear goodbye: quitting isn't an outage to alert about.
                drop(erebor_core::lock(&s.remote).take());
                if let Backend::Local(e) = &s.backend {
                    erebor_core::engine::lock(e).stop("app_exit");
                }
            }
        }
    });
}
