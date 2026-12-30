//! Administrator rights, asked for at the moment a step needs them: first what for, then
//! sudo's own password prompt. Scripts and `--json` are never stopped by a question: they
//! get the command to run instead.

use super::*;
use anstream::eprintln;
use erebor_core::gpu_power;

fn can_ask(json: bool) -> bool {
    !json && onboard::interactive()
}

/// Let Erebor set the graphics cards' power limit, if this computer needs the permission
/// and doesn't have it yet. False: the limit has no effect for now.
pub(super) fn gpu_power(json: bool) -> bool {
    let gpus = Monitor::new().detect().gpus;
    let names: Vec<String> = gpus.into_iter().map(|g| g.name).collect();
    if !gpu_power::needs_allow(&names) {
        return true;
    }
    if can_ask(json) {
        eprintln!(
            "The driver takes a power limit only from the administrator. Allow Erebor to set\nit (only that) and it won't ask again."
        );
        if onboard::confirm("Allow it now", true).unwrap_or(false)
            && gpu_power::allow("sudo").is_ok()
        {
            eprintln!("{}", ui::ok("Erebor can set the power limit from now on."));
            return true;
        }
    }
    if !json {
        eprintln!(
            "{}\n  → {}",
            ui::warn("Without the permission the power limit has no effect."),
            ui::paint("erebor gpu allow", ui::CMD)
        );
    }
    false
}

/// Let Erebor put this computer to sleep, asked if it isn't allowed yet. An error when it
/// can't, or the permission wasn't given.
pub(super) fn sleep(json: bool) -> Result<(), Fail> {
    match erebor_core::hibernate::blocker() {
        None => Ok(()),
        Some("hibernate_needs_allow") if can_ask(json) => {
            eprintln!(
                "Sleeping and waking by itself needs the administrator. Allow Erebor to do it\n(only that) and it won't ask again."
            );
            if !onboard::confirm("Allow it now", true).unwrap_or(false) {
                return Err("hibernate_needs_allow".to_string().into());
            }
            erebor_core::hibernate::allow("sudo").map_err(Fail::from)
        }
        Some(b) => Err(b.to_string().into()),
    }
}

/// Let this user's services run before anyone logs in (Linux). `None`: not needed here.
pub(super) fn linger(json: bool) -> Option<bool> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    let user = std::env::var("USER").unwrap_or_default();
    let enable = |cmd: &str, args: &[&str]| {
        std::process::Command::new(cmd)
            .args(args)
            .args(["enable-linger", &user])
            .stderr(if args.is_empty() {
                std::process::Stdio::null()
            } else {
                std::process::Stdio::inherit()
            })
            .status()
            .is_ok_and(|s| s.success())
    };
    // Most systems allow it without a password.
    if enable("loginctl", &[]) {
        return Some(true);
    }
    if can_ask(json) {
        eprintln!("Starting at boot, before anyone logs in, needs the administrator once.");
        if enable("sudo", &["loginctl"]) {
            return Some(true);
        }
    }
    if !json {
        eprintln!(
            "{}\n  → {}",
            ui::warn("For now it starts at login, not at boot. To change that:"),
            ui::paint("sudo loginctl enable-linger \"$USER\"", ui::CMD)
        );
    }
    Some(false)
}
