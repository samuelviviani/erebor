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
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSScreen, NSWindow, NSWindowCollectionBehavior};
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    /// Points; the height follows the content (`panel fit`).
    const WIDTH: f64 = 360.0;
    const GAP: f64 = 6.0;
    /// `NSPopUpMenuWindowLevel`: over everything a menu would be over.
    const MENU_LEVEL: isize = 101;

    /// Where the panel hangs, in AppKit's points: one space for every screen, y upwards.
    /// (Tauri's physical pixels multiply each screen by its own scale: with a Retina and a
    /// normal screen side by side they disagree, and the panel landed mid-screen.)
    #[derive(Clone, Copy, Debug, PartialEq)]
    pub(super) struct Anchor {
        /// Centre of the icon.
        pub center: f64,
        /// Bottom of the menu bar.
        pub top: f64,
        /// The screen's edges.
        pub left: f64,
        pub right: f64,
        pub bottom: f64,
    }

    static ANCHOR: Mutex<Option<Anchor>> = Mutex::new(None);
    /// When it last hid on losing focus: a click on the icon itself does that first, and
    /// must close the panel, not open it again.
    static HIDDEN_AT: Mutex<Option<Instant>> = Mutex::new(None);

    /// The panel's frame under the icon, inside the screen: (x, y, height).
    pub(super) fn frame(a: Anchor, height: f64) -> (f64, f64, f64) {
        let margin = 8.0;
        let x = (a.center - WIDTH / 2.0)
            .min(a.right - WIDTH - margin)
            .max(a.left + margin);
        let top = a.top - GAP;
        let h = height.min(top - a.bottom - margin).max(120.0);
        (x, top - h, h)
    }

    /// The icon just clicked: the pointer is on it, so it says which screen; the icon's own
    /// frame gives the exact centre when it is on that same screen.
    fn anchor(app: &AppHandle) -> Option<Anchor> {
        let mtm = MainThreadMarker::new()?;
        let p = NSEvent::mouseLocation();
        let screen = NSScreen::screens(mtm).into_iter().find(|s| {
            let f = s.frame();
            p.x >= f.origin.x
                && p.x <= f.origin.x + f.size.width
                && p.y >= f.origin.y
                && p.y <= f.origin.y + f.size.height
        })?;
        let (all, free) = (screen.frame(), screen.visibleFrame());
        let icon = app.tray_by_id("main").and_then(|t| {
            t.with_inner_tray_icon(|t| {
                let mtm = MainThreadMarker::new()?;
                let f = t.ns_status_item()?.button(mtm)?.window()?.frame();
                Some((f.origin.x, f.size.width, f.size.height))
            })
            .ok()
            .flatten()
        });
        // Some screens keep no room for the menu bar (it hides itself, or belongs to a
        // full-screen app): then the icon, as tall as the bar, says where it ends.
        let bar = icon.map_or(24.0, |(_, _, h)| h);
        Some(Anchor {
            center: icon
                .filter(|(x, w, _)| p.x >= x - 4.0 && p.x <= x + w + 4.0)
                .map_or(p.x, |(x, w, _)| x + w / 2.0),
            top: (free.origin.y + free.size.height).min(all.origin.y + all.size.height - bar),
            left: all.origin.x,
            right: all.origin.x + all.size.width,
            bottom: free.origin.y,
        })
    }

    /// Left click on the menu bar icon.
    pub fn toggle(app: &AppHandle) {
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
        *ANCHOR.lock().unwrap() = anchor(app);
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
        let w = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::default())
            .title("Erebor")
            .inner_size(WIDTH, 440.0)
            .resizable(false)
            .decorations(false)
            // The page draws the panel, solid and in the app's theme, with its round corners.
            .transparent(true)
            .shadow(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .accept_first_mouse(true)
            .visible(false)
            .build()?;
        with_ns(&w, |ns| {
            ns.setLevel(MENU_LEVEL);
            // On the desktop in front, a full-screen app's too.
            ns.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::Stationary,
            );
        });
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

    fn with_ns(w: &tauri::WebviewWindow, f: impl FnOnce(&NSWindow)) {
        // AppKit only on the main thread, where clicks and `panel` commands already are.
        if MainThreadMarker::new().is_none() {
            return;
        }
        if let Ok(p) = w.ns_window() {
            // SAFETY: Tauri's own NSWindow, alive as long as `w`, used on the main thread.
            if let Some(ns) = unsafe { p.cast::<NSWindow>().as_ref() } {
                f(ns);
            }
        }
    }

    /// Under the icon, inside the screen; `height` in points when the content says it.
    pub fn place(w: &tauri::WebviewWindow, height: Option<f64>) {
        let Some(a) = *ANCHOR.lock().unwrap() else {
            return;
        };
        with_ns(w, |ns| {
            let (x, y, h) = frame(a, height.unwrap_or_else(|| ns.frame().size.height));
            ns.setFrame_display(NSRect::new(NSPoint::new(x, y), NSSize::new(WIDTH, h)), true);
        });
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::mac::{frame, Anchor};

    #[test]
    fn the_panel_hangs_under_the_icon_and_stays_on_its_screen() {
        // The second screen, to the right of the first and higher up.
        let a = Anchor {
            center: 2800.0,
            top: 1415.0,
            left: 1440.0,
            right: 4000.0,
            bottom: 0.0,
        };
        assert_eq!(frame(a, 400.0), (2620.0, 1009.0, 400.0));
        // Near the edge it moves in; taller than the screen it stops at its bottom.
        assert_eq!(
            frame(
                Anchor {
                    center: 3990.0,
                    ..a
                },
                400.0
            )
            .0,
            3632.0
        );
        assert_eq!(frame(a, 5000.0), (2620.0, 8.0, 1401.0));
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
