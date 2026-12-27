//! The pickaxe in the menu bar or the system tray, and its menu.

use super::*;

/// The three modes the tray offers (custom stays in the app).
const MODES: [&str; 3] = ["eco", "balanced", "performance"];

/// Tray: a pickaxe in the menu bar. On macOS a click opens the panel (`panel.rs`) and
/// the right click only offers to quit; elsewhere the menu is all there is, so it also says
/// the state, the other devices and the mode.
pub fn tray(app: &tauri::App, st: Arc<AppState>) -> tauri::Result<()> {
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
                parts.push(format!("{what}: ≈ {}", erebor_core::coins::money(v, cur)));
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

/// Same format as the app (`hashrate` in src/lib/format.ts).
fn hashrate(h: f64) -> String {
    for (unit, div) in [("TH/s", 1e12), ("GH/s", 1e9), ("MH/s", 1e6), ("kH/s", 1e3)] {
        if h >= div {
            return format!("{:.2} {unit}", h / div);
        }
    }
    format!("{h:.0} H/s")
}
