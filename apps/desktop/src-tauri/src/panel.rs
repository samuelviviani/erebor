//! macOS menu bar panel: a click on the pickaxe opens a small window under it, with the
//! same React app in "tray" view (`src/TrayPanel.tsx`) and the same engine behind it.
//! It is made on the first click and hides when it loses focus, like a native menu extra.
//! Elsewhere (Linux AppIndicator gets no clicks) the tray keeps its native menu.

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

const LABEL: &str = "tray";

#[cfg(target_os = "macos")]
pub use mac::toggle;

#[cfg(target_os = "macos")]
mod mac {
    use super::LABEL;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    /// Points; the height follows the content (`panel fit`).
    const WIDTH: f64 = 340.0;

    /// Where the panel hangs: centre of the icon and bottom of the menu bar (physical
    /// px), the screen's scale and its left/right edges.
    #[derive(Clone, Copy)]
    struct Anchor {
        center: f64,
        top: f64,
        scale: f64,
        left: f64,
        right: f64,
    }

    static ANCHOR: Mutex<Option<Anchor>> = Mutex::new(None);
    /// When it last hid on losing focus: a click on the icon itself does that first, and
    /// must close the panel, not open it again.
    static HIDDEN_AT: Mutex<Option<Instant>> = Mutex::new(None);

    /// Left click on the menu bar icon.
    pub fn toggle(app: &AppHandle, rect: tauri::Rect) {
        if let Some(w) = app.get_webview_window(LABEL) {
            if w.is_visible().unwrap_or(false) {
                let _ = w.hide();
                return;
            }
        }
        if HIDDEN_AT
            .lock()
            .unwrap()
            .is_some_and(|t| t.elapsed() < Duration::from_millis(300))
        {
            return;
        }
        let guess = app
            .primary_monitor()
            .ok()
            .flatten()
            .map_or(2.0, |m| m.scale_factor());
        let pos = rect.position.to_physical::<f64>(guess);
        let size = rect.size.to_physical::<f64>(guess);
        let icon = pos.x + size.width / 2.0;
        // The icon's rect sent with the click is now and then off (the panel then landed
        // mid-screen); the pointer is on the icon at that moment, so it decides the screen,
        // and the icon's centre is used only when it agrees with the pointer. The panel
        // hangs from the bottom of the menu bar: the top of the screen's work area.
        let cursor = app.cursor_position().ok();
        let (cx, cy) = cursor.map_or((icon, pos.y), |c| (c.x, c.y));
        let monitor = app.monitor_from_point(cx, cy).ok().flatten();
        let (scale, left, right, bar) =
            monitor.map_or((guess, f64::MIN, f64::MAX, pos.y + size.height), |m| {
                let (p, s, wa) = (m.position(), m.size(), m.work_area());
                let bar = wa.position.y as f64;
                (
                    m.scale_factor(),
                    p.x as f64,
                    p.x as f64 + s.width as f64,
                    bar,
                )
            });
        let center = match cursor {
            Some(c) if (icon - c.x).abs() > 48.0 * scale => c.x,
            _ => icon,
        };
        *ANCHOR.lock().unwrap() = Some(Anchor {
            center,
            top: bar,
            scale,
            left,
            right,
        });
        let w = match app.get_webview_window(LABEL) {
            Some(w) => w,
            None => match build(app) {
                Ok(w) => w,
                Err(e) => {
                    eprintln!("menu bar panel unavailable: {e}");
                    return;
                }
            },
        };
        place(&w, None);
        let _ = w.show();
        // Placed again once shown: a window ordered front can be moved by the system.
        place(&w, None);
        let _ = w.set_focus();
    }

    fn build(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
        use tauri::utils::config::WindowEffectsConfig;
        use tauri::window::{Effect, EffectState};
        let w = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::default())
            .title("Erebor")
            .inner_size(WIDTH, 440.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .accept_first_mouse(true)
            .visible(false)
            // The menu material: translucent, light or dark with the system.
            .effects(WindowEffectsConfig {
                effects: vec![Effect::Popover],
                state: Some(EffectState::Active),
                radius: Some(12.0),
                color: None,
                interactive: false,
            })
            .build()?;
        let w2 = w.clone();
        w.on_window_event(move |ev| match ev {
            tauri::WindowEvent::Focused(false) => {
                let _ = w2.hide();
                *HIDDEN_AT.lock().unwrap() = Some(Instant::now());
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = w2.hide();
            }
            _ => {}
        });
        Ok(w)
    }

    /// Under the icon, inside the screen; `height` in points when the content says it.
    pub fn place(w: &tauri::WebviewWindow, height: Option<f64>) {
        let Some(a) = *ANCHOR.lock().unwrap() else {
            return;
        };
        if let Some(h) = height {
            let _ = w.set_size(tauri::LogicalSize::new(WIDTH, h.clamp(120.0, 720.0)));
        }
        let width = WIDTH * a.scale;
        let margin = 8.0 * a.scale;
        let x = (a.center - width / 2.0)
            .min(a.right - width - margin)
            .max(a.left + margin);
        let _ = w.set_position(tauri::PhysicalPosition::new(x, a.top + 6.0 * a.scale));
    }
}

/// What the panel asks of the app: fit its content (`height`, points), hide, open a
/// page of the main window (`page`, `id` for a device), quit.
#[tauri::command]
pub fn panel(
    app: AppHandle,
    action: String,
    height: Option<f64>,
    page: Option<String>,
    id: Option<String>,
) {
    let w = app.get_webview_window(LABEL);
    match action.as_str() {
        #[cfg(target_os = "macos")]
        "fit" => {
            if let Some(w) = &w {
                mac::place(w, height);
            }
        }
        "hide" => {
            if let Some(w) = &w {
                let _ = w.hide();
            }
        }
        "open" => {
            if let Some(w) = &w {
                let _ = w.hide();
            }
            crate::show_main(&app);
            if let Some(page) = page {
                let _ = app.emit_to("main", "navigate", json!({ "page": page, "id": id }));
            }
        }
        "quit" => app.exit(0),
        _ => {}
    }
    let _ = height; // only "fit" on macOS reads it
}
