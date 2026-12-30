//! The graphics cards' power limit through the NVIDIA driver, which takes one only from
//! an administrator (the miner's own `--gpu-plimit` runs as the user and is ignored).
//!
//! - Linux: once, with the user's consent, an administrator installs a tiny root-owned
//!   helper that can do one thing (set every NVIDIA card's limit to some watts, or back to
//!   stock) and a sudoers rule letting this user run only that helper without a password.
//!   From then on Erebor sets the limit when a run starts and restores stock when it ends.
//!   Asked from the app (pkexec, the system's password window) or `erebor gpu allow`.
//! - Windows: applied on request through the UAC prompt; it lasts until a restart.
//! - macOS: no NVIDIA cards, nothing to do.

use std::path::Path;

/// The root-owned helper; the sudoers rule names only it.
pub const HELPER: &str = "/usr/local/libexec/erebor-gpu-power";

/// Run as root with the user name as `$1` (never pasted into the script): writes the
/// helper and the rule, the rule checked by `visudo` before it takes effect. In sudoers the
/// last match wins and files are read in name order: `zz-` keeps a user's own "ALL" rule
/// from asking the password again (up to 1.0.0 the file had no prefix).
const INSTALL: &str = r#"set -eu
u="$1"
h=/usr/local/libexec/erebor-gpu-power
s=/etc/sudoers.d/zz-erebor-gpu-power
mkdir -p /usr/local/libexec
cat > "$h.tmp" <<'HELPER'
#!/bin/sh
# Erebor: the one thing it may do as administrator without a password: set every NVIDIA
# card's power limit to the given watts, or each back to its stock limit ("default").
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
case "${1:-}" in
  default)
    for i in $(nvidia-smi --query-gpu=index --format=csv,noheader); do
      d=$(nvidia-smi -i "$i" --query-gpu=power.default_limit --format=csv,noheader,nounits)
      nvidia-smi -i "$i" -pl "${d%%.*}" >/dev/null
    done ;;
  ''|*[!0-9]*) echo "usage: erebor-gpu-power <watts>|default" >&2; exit 2 ;;
  *) nvidia-smi -pl "$1" >/dev/null ;;
esac
HELPER
chown root:root "$h.tmp"
chmod 0755 "$h.tmp"
mv "$h.tmp" "$h"
printf '%s ALL=(root) NOPASSWD: %s\n' "$u" "$h" > "$s.tmp"
chmod 0440 "$s.tmp"
if command -v visudo >/dev/null 2>&1; then visudo -cf "$s.tmp" >/dev/null; fi
mv "$s.tmp" "$s"
rm -f /etc/sudoers.d/erebor-gpu-power
"#;

/// A plain Unix user name: the only outside value that reaches the install, as `$1`.
fn valid_user(u: &str) -> bool {
    let mut c = u.chars();
    c.next().is_some_and(|f| f.is_ascii_lowercase() || f == '_')
        && u.len() <= 32
        && c.all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == '_' || x == '-')
}

pub(crate) fn user() -> Result<String, String> {
    let u = std::env::var("USER")
        .or_else(|_| std::env::var("LOGNAME"))
        .unwrap_or_default();
    valid_user(&u)
        .then_some(u)
        .ok_or_else(|| "gpu_power_user".into())
}

/// Whether Erebor may set the limit itself (Linux, after `allow`). Runs the helper without
/// arguments (it changes nothing and exits 2): `sudo -l` also says yes to a rule that would
/// ask the password, and without `-k` a password just typed in this terminal hides it.
pub fn allowed() -> bool {
    cfg!(target_os = "linux")
        && Path::new(HELPER).exists()
        && crate::command("sudo")
            .args(["-k", "-n", HELPER])
            .output()
            .is_ok_and(|o| o.status.code() == Some(2))
}

/// Whether a power limit has no effect on these cards until the user allows Erebor to set
/// it: Linux, an NVIDIA card, not root and no helper yet.
pub fn needs_allow(gpu_names: &[String]) -> bool {
    #[cfg(unix)]
    // SAFETY: no arguments, cannot fail.
    if unsafe { libc::geteuid() } == 0 {
        return false;
    }
    cfg!(target_os = "linux")
        && gpu_names
            .iter()
            .any(|n| n.to_ascii_uppercase().contains("NVIDIA"))
        && !allowed()
}

/// Install the helper and the rule as administrator. `prompt`: "pkexec" (the system's
/// password window, from the app) or "sudo" (a terminal, `erebor gpu allow`).
pub fn allow(prompt: &str) -> Result<(), String> {
    if !cfg!(target_os = "linux") {
        return Err("linux_only".into());
    }
    let u = user()?;
    let mut cmd = crate::command(prompt);
    cmd.args(["/bin/sh", "-c", INSTALL, "sh", &u]);
    let status = if prompt == "sudo" {
        cmd.status() // the terminal asks for the password
    } else {
        cmd.output().map(|o| o.status)
    }
    .map_err(|e| e.to_string())?;
    match status.code() {
        // Another rule on this computer may still win over Erebor's: said now, not as a
        // limit that is ignored later.
        Some(0) if allowed() => Ok(()),
        // pkexec: 126 the window was dismissed, 127 not authorised.
        Some(126 | 127) => Err("cancelled".into()),
        _ => Err("gpu_power_allow_failed".into()),
    }
}

/// Set every NVIDIA card's limit to `watts`, or back to stock (`None`). Linux only, and
/// only once allowed: never prompts.
pub fn set(watts: Option<u32>) -> Result<(), String> {
    if !cfg!(target_os = "linux") || !Path::new(HELPER).exists() {
        return Err("gpu_power_not_allowed".into());
    }
    let arg = watts.map_or("default".to_string(), |w| w.to_string());
    let out = crate::command("sudo")
        .args(["-n", HELPER, &arg])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err("gpu_power_not_allowed".into())
    }
}

/// Windows: set every NVIDIA card's limit now through the UAC prompt (until a restart).
pub fn set_elevated(watts: u32) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("windows_only".into());
    }
    let ps = format!(
        "$p = Start-Process nvidia-smi -Verb RunAs -Wait -PassThru -WindowStyle Hidden \
         -ArgumentList '-pl','{watts}'; exit $p.ExitCode"
    );
    let out = crate::command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else if String::from_utf8_lossy(&out.stderr).contains("cancel") {
        Err("cancelled".into())
    } else {
        Err("gpu_power_allow_failed".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_user_names_reach_the_install() {
        for ok in ["samuel", "marco", "_svc", "user-1"] {
            assert!(valid_user(ok), "{ok}");
        }
        for bad in [
            "",
            "Root",
            "a b",
            "x;rm",
            "$(id)",
            "1abc",
            "a/b",
            &"a".repeat(33),
        ] {
            assert!(!valid_user(bad), "{bad}");
        }
    }

    #[test]
    fn the_helper_takes_only_watts_or_default() {
        // The rule names the helper alone, and the helper takes digits or "default".
        assert!(INSTALL.contains("ALL=(root) NOPASSWD: %s"));
        assert!(INSTALL.contains("''|*[!0-9]*) echo"));
        assert!(INSTALL.contains("visudo -cf"));
        // `allowed` tells "it ran" (2) from "sudo refused" (1); the rule is read last.
        assert!(INSTALL.contains("exit 2 ;;"));
        assert!(INSTALL.contains("s=/etc/sudoers.d/zz-erebor-gpu-power"));
        // The name comes in as an argument, never as script text.
        assert!(INSTALL.contains("u=\"$1\""));
    }

    #[cfg(unix)]
    #[test]
    fn install_script_parses() {
        let ok = std::process::Command::new("sh")
            .args(["-n", "-c", INSTALL])
            .status()
            .unwrap()
            .success();
        assert!(ok);
    }
}
