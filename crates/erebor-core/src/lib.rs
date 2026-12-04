//! Erebor core library. Independent from the GUI so it can be tested headless.

pub mod asic;
pub mod asic_sim;
pub mod asic_write;
pub mod autostart;
pub mod coins;
pub mod config;
pub mod controller;
pub mod cpuminer;
pub mod devfee;
pub mod earnings;
pub mod energy;
pub mod engine;
pub mod fleet;
pub mod gpu_power;
pub mod hardware;
pub mod install;
pub mod ipc;
pub mod lolminer;
pub mod miner;
pub mod notify;
pub mod pools;
pub mod remote;
pub mod rpc;
pub mod sim;
pub mod srbminer;
pub mod store;
// `sysinfo` everywhere but iOS, where it doesn't build (the phone runs no engine).
#[cfg(not(target_os = "ios"))]
pub(crate) use ::sysinfo as sys;
#[cfg(target_os = "ios")]
#[path = "sys_ios.rs"]
pub(crate) mod sys;
pub mod update;
pub mod wallet;
pub mod xmrig;

/// `Command` for a helper program that never opens a console window on Windows: the GUI
/// polls tools like nvidia-smi every few seconds, and each one would flash a terminal.
pub fn command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// HTTP client for public APIs (markets, pools): 10 s timeout, Erebor user agent.
pub(crate) fn http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(concat!("Erebor/", env!("CARGO_PKG_VERSION")))
        .build()
}

pub(crate) fn get_json(a: &ureq::Agent, url: &str) -> Result<serde_json::Value, String> {
    a.get(url)
        .call()
        .map_err(|e| e.to_string())?
        .into_json()
        .map_err(|e| e.to_string())
}

/// A mutex's guard, also after a panic elsewhere poisoned it: reading, stopping or
/// alerting must never depend on an unrelated bug.
pub fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

pub fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The desktop app's data folder (Tauri `app_data_dir`): app, CLI and agent share settings,
/// statistics and installed miners. Only one of them runs the engine at a time.
pub fn default_data_dir() -> std::path::PathBuf {
    use std::path::PathBuf;
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let home = env("HOME").unwrap_or_default();
    let base = if cfg!(windows) {
        env("APPDATA").unwrap_or_default()
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        env("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"))
    };
    base.join(autostart::APP_LABEL)
}
