//! System notifications sent by the app: problems, good news and the monthly summary.
//! The sentences are in `erebor_core::notify`.

use super::*;

/// System notifications for problems (warnings and errors) on this PC and on the other
/// devices, also while the window sits in the tray, plus the monthly summary. While the
/// window is in front the app's own toasts say the same, so nothing is sent. Not in demo
/// mode.
pub fn notifier(app: tauri::AppHandle, st: Arc<AppState>, data_dir: PathBuf) {
    use erebor_core::config::Notify;
    use erebor_core::{controller::LOCAL_ID, notify};
    use tauri_plugin_notification::NotificationExt;
    std::thread::spawn(move || {
        // The first read sets the baseline: nothing from before the launch is repeated.
        let (mut last_alert, mut last_event) = (None::<u64>, None::<i64>);
        // The same problem of the same device at most once every `REPEAT`.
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
            // Not sent for this device and problem lately (then marked).
            let mut due = |key: String| {
                if sent.get(&key).is_some_and(|t| t.elapsed() < notify::REPEAT) {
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
                        let key = notify::repeat_key(code, a["detail"].as_str());
                        if due(format!("{LOCAL_ID}:{key}")) {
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
