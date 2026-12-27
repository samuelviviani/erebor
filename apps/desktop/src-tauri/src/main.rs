// Release builds on Windows: no extra console window (the GUI shows mining status).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Tauri shell. Every GUI command goes through `call` to `erebor_core::rpc`, the same
//! dispatcher the `erebor` command line uses. No shell commands, no arbitrary process
//! execution: the only executables ever started are the miners installed from the
//! pinned manifest or explicitly selected by the user (and, on request, the OS tools
//! that register Erebor to start at login).

mod notifier;
mod panel;
mod tray;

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
            notifier::notifier(app.handle().clone(), st.clone(), dir.clone());
            // Like a chat app: closing the window keeps Erebor (and mining) running in
            // the tray; "Quit" there exits. Without a tray (Linux without an indicator
            // service) closing still quits, so nothing is left running out of sight.
            match tray::tray(app, st) {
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
