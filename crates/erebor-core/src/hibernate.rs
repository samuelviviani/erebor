//! Hibernating this computer (memory on disk, power off, fans still) and waking it again.
//!
//! - Linux: like `gpu_power`, an administrator installs once a root-owned helper that can
//!   do one thing: set the clock's alarm, arm Wake-on-LAN and hibernate. Asked from the app
//!   (pkexec) or `erebor hibernate allow`. Without a swap to hibernate to, it suspends to
//!   memory instead (`suspends`).
//! - Windows: hibernating takes no permission, once it is turned on (`powercfg`, one UAC
//!   prompt); a waitable timer wakes it.
//! - macOS: not offered.

use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The root-owned helper; the sudoers rule names only it.
pub const HELPER: &str = "/usr/local/libexec/erebor-hibernate";

/// The clock's alarm counts from now ("+secs"): whether the clock runs on UTC or local
/// time doesn't matter. Exit 2: only asked whether it may run (`allowed`).
const HELPER_BODY: &str = r#"#!/bin/sh
# Erebor: the one thing it may do as administrator without a password: hibernate this
# computer (or suspend it to memory), to wake after the given seconds (0: until someone
# wakes it).
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
case "${1:-}" in
  ''|*[!0-9]*|????????*) echo "usage: erebor-hibernate <seconds> [suspend]" >&2; exit 2 ;;
esac
a=/sys/class/rtc/rtc0/wakealarm
if [ -e "$a" ]; then
  echo 0 > "$a"
  if [ "$1" != 0 ]; then echo "+$1" > "$a"; fi
elif [ "$1" != 0 ]; then
  echo "no clock alarm" >&2; exit 3
fi
for d in /sys/class/net/*; do
  if [ -e "$d/device" ] && [ ! -e "$d/wireless" ]; then
    ethtool -s "${d##*/}" wol g 2>/dev/null || true
  fi
done
if [ "${2:-}" = suspend ]; then
  echo deep > /sys/power/mem_sleep
  exec systemctl suspend
fi
exec systemctl hibernate
"#;

/// Run as root with the user name as `$1` and the helper as `$2`: see `gpu_power::INSTALL`.
const INSTALL: &str = r#"set -eu
u="$1"
h=/usr/local/libexec/erebor-hibernate
s=/etc/sudoers.d/zz-erebor-hibernate
mkdir -p /usr/local/libexec
printf '%s' "$2" > "$h.tmp"
chown root:root "$h.tmp"
chmod 0755 "$h.tmp"
mv "$h.tmp" "$h"
printf '%s ALL=(root) NOPASSWD: %s\n' "$u" "$h" > "$s.tmp"
chmod 0440 "$s.tmp"
if command -v visudo >/dev/null 2>&1; then visudo -cf "$s.tmp" >/dev/null; fi
mv "$s.tmp" "$s"
"#;

fn root() -> bool {
    #[cfg(unix)]
    // SAFETY: no arguments, cannot fail.
    return unsafe { libc::geteuid() } == 0;
    #[cfg(not(unix))]
    false
}

fn allowed() -> bool {
    root()
        || Path::new(HELPER).exists()
            && crate::command("sudo")
                .args(["-k", "-n", HELPER])
                .output()
                .is_ok_and(|o| o.status.code() == Some(2))
}

/// A swap area on disk: compressed memory (zram) is lost with the power.
fn disk_swap(proc_swaps: &str) -> bool {
    proc_swaps
        .lines()
        .skip(1)
        .any(|l| !l.trim().is_empty() && !l.starts_with("/dev/zram"))
}

/// Whether logind can do it. It knows about the kernel, the swap's size and where to resume
/// from ("na"). "no" is a rule against it (Ubuntu's, for hibernation, which it doesn't trust
/// to come back): respected, though the helper could. "challenge" only wants the password.
fn can(what: &str) -> bool {
    crate::command("busctl")
        .args([
            "call",
            "org.freedesktop.login1",
            "/org/freedesktop/login1",
            "org.freedesktop.login1.Manager",
            what,
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .is_some_and(|o| possible(&String::from_utf8_lossy(&o.stdout)))
}

/// logind's answer, as `busctl` prints it: `s "yes"`.
fn possible(answer: &str) -> bool {
    !answer.contains("\"na\"") && !answer.contains("\"no\"")
}

/// Whether nobody is at this computer, where the system can't say how long ago it was
/// used: Linux with no session on its screen and no terminal in use from another one.
pub fn nobody_here() -> bool {
    if !cfg!(target_os = "linux") {
        return false;
    }
    let ask = |args: &[&str]| {
        let out = crate::command("loginctl").args(args).output().ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let Some(list) = ask(&["list-sessions", "--no-legend"]) else {
        return false;
    };
    !list
        .lines()
        .filter_map(|l| l.split_whitespace().next())
        .filter_map(|id| {
            ask(&[
                "show-session",
                id,
                "-p",
                "Seat",
                "-p",
                "Class",
                "-p",
                "TTY",
                "-p",
                "IdleHint",
            ])
        })
        .any(|s| in_use(&s))
}

/// A session somebody may be using, from its `loginctl` properties. The login screen is
/// one of its own class, and a command over SSH has no terminal.
fn in_use(session: &str) -> bool {
    let get = |k: &str| {
        session
            .lines()
            .find_map(|l| l.strip_prefix(k)?.strip_prefix('='))
            .unwrap_or("")
    };
    get("Class") == "user"
        && (!get("Seat").is_empty() || !get("TTY").is_empty() && get("IdleHint") != "yes")
}

/// Linux that can't hibernate (most have no swap for it) but can suspend to memory: a few
/// watts, and what is open is lost with the power. Only the deep kind (S3) stops the fans.
pub fn suspends() -> bool {
    cfg!(target_os = "linux")
        && deep(&std::fs::read_to_string("/sys/power/mem_sleep").unwrap_or_default())
        && !can("CanHibernate")
        && can("CanSuspend")
}

/// "s2idle [deep]": the kinds this computer has, the chosen one in brackets.
fn deep(mem_sleep: &str) -> bool {
    mem_sleep
        .split_whitespace()
        .any(|k| k.trim_matches(['[', ']']) == "deep")
}

/// Why this computer can't hibernate now, as an error code. "hibernate_needs_allow": it
/// can, after `allow`. "hibernate_unsupported": never offered on this system.
pub fn blocker() -> Option<&'static str> {
    #[cfg(windows)]
    return (!win::allowed()).then_some("hibernate_needs_allow");
    #[cfg(not(windows))]
    {
        if !cfg!(target_os = "linux") {
            return Some("hibernate_unsupported");
        }
        if !can("CanHibernate") && !suspends() {
            let swaps = std::fs::read_to_string("/proc/swaps").unwrap_or_default();
            return Some(if disk_swap(&swaps) {
                "hibernate_unavailable"
            } else {
                "hibernate_no_swap"
            });
        }
        (!allowed()).then_some("hibernate_needs_allow")
    }
}

/// Ask an administrator, once. `prompt`: "pkexec" (the app) or "sudo" (a terminal); on
/// Windows always the UAC prompt.
pub fn allow(prompt: &str) -> Result<(), String> {
    let status = if cfg!(windows) {
        let ps = "$p = Start-Process powercfg -Verb RunAs -Wait -PassThru -WindowStyle Hidden \
                  -ArgumentList '/hibernate','on'; exit $p.ExitCode";
        let out = crate::command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps])
            .output()
            .map_err(|e| e.to_string())?;
        if String::from_utf8_lossy(&out.stderr).contains("cancel") {
            return Err("cancelled".into());
        }
        out.status
    } else if cfg!(target_os = "linux") {
        let u = crate::gpu_power::user()?;
        let mut cmd = crate::command(prompt);
        cmd.args(["/bin/sh", "-c", INSTALL, "sh", &u, HELPER_BODY]);
        if prompt == "sudo" {
            cmd.status() // the terminal asks for the password
        } else {
            cmd.output().map(|o| o.status)
        }
        .map_err(|e| e.to_string())?
    } else {
        return Err("hibernate_unsupported".into());
    };
    match status.code() {
        Some(0) => match blocker() {
            None => Ok(()),
            Some("hibernate_needs_allow") => Err("hibernate_allow_failed".into()),
            Some(b) => Err(b.into()),
        },
        // pkexec: 126 the window was dismissed, 127 not authorised.
        Some(126 | 127) => Err("cancelled".into()),
        _ => Err("hibernate_allow_failed".into()),
    }
}

/// Hibernate now, waking by itself after `wake_in` seconds (`None`: until someone wakes
/// it). Never prompts. May return before the computer is off, or once it is back.
pub fn hibernate(wake_in: Option<u64>) -> Result<(), String> {
    #[cfg(windows)]
    let out = {
        win::wake_timer(wake_in)?;
        crate::command("shutdown").arg("/h").output()
    };
    #[cfg(not(windows))]
    let out = {
        if !cfg!(target_os = "linux") {
            return Err("hibernate_unsupported".into());
        }
        let secs = wake_in.unwrap_or(0).to_string();
        let how = if suspends() { "suspend" } else { "hibernate" };
        if root() {
            crate::command("/bin/sh")
                .args(["-c", HELPER_BODY, "sh", &secs, how])
                .output()
        } else {
            crate::command("sudo")
                .args(["-n", HELPER, &secs, how])
                .output()
        }
    };
    let out = out.map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::sync::Mutex;

    #[link(name = "powrprof")]
    extern "system" {
        fn IsPwrHibernateAllowed() -> u8;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn CreateWaitableTimerW(attr: *const c_void, manual: i32, name: *const u16) -> *mut c_void;
        fn SetWaitableTimer(
            timer: *mut c_void,
            due: *const i64,
            period: i32,
            done: *const c_void,
            arg: *const c_void,
            resume: i32,
        ) -> i32;
        fn CancelWaitableTimer(timer: *mut c_void) -> i32;
        fn SetThreadExecutionState(flags: u32) -> u32;
    }

    pub fn allowed() -> bool {
        // SAFETY: no arguments.
        unsafe { IsPwrHibernateAllowed() != 0 }
    }

    /// The one timer of this process, kept open: it lives through hibernation with it.
    static TIMER: Mutex<usize> = Mutex::new(0);

    pub fn wake_timer(secs: Option<u64>) -> Result<(), String> {
        let mut t = crate::lock(&TIMER);
        // SAFETY: plain Win32 calls; the handle comes from CreateWaitableTimerW and is
        // never closed, `due` outlives the call.
        unsafe {
            if *t == 0 {
                *t = CreateWaitableTimerW(std::ptr::null(), 1, std::ptr::null()) as usize;
            }
            if *t == 0 {
                return Err("wake_timer".into());
            }
            let h = *t as *mut c_void;
            let Some(s) = secs else {
                CancelWaitableTimer(h);
                return Ok(());
            };
            // An absolute time (100 ns since 1601): a relative one doesn't count while off.
            let due = (crate::now_unix() + s as i64 + 11_644_473_600) * 10_000_000;
            let ok = SetWaitableTimer(h, &due, 0, std::ptr::null(), std::ptr::null(), 1);
            (ok != 0)
                .then_some(())
                .ok_or_else(|| "wake_timer".to_string())
        }
    }

    pub fn stay_awake() {
        const ES_SYSTEM_REQUIRED: u32 = 1;
        // SAFETY: a constant flag; it only resets the system's idle timer.
        unsafe { SetThreadExecutionState(ES_SYSTEM_REQUIRED) };
    }
}

/// Keeps the system from sleeping by itself while it mines: a computer woken by a timer
/// goes back to sleep within minutes when nobody touches it.
#[derive(Default)]
pub struct KeepAwake {
    tried: bool,
    /// Linux: holds the inhibitor lock until its input closes, so also if Erebor is killed.
    child: Option<Child>,
}

impl KeepAwake {
    /// Called at every tick.
    pub fn set(&mut self, on: bool) {
        if cfg!(test) {
            return;
        }
        #[cfg(windows)]
        if on {
            win::stay_awake();
        }
        if !cfg!(target_os = "linux") || on == self.tried {
            return;
        }
        self.tried = on;
        self.release();
        if on {
            // GNOME's own idle sleep listens to its session, the others to logind.
            let gnome = std::env::var("XDG_CURRENT_DESKTOP")
                .is_ok_and(|d| d.to_uppercase().contains("GNOME"));
            let mut cmd = if gnome {
                let mut c = crate::command("gnome-session-inhibit");
                c.args(["--inhibit", "suspend", "--reason", "Mining", "cat"]);
                c
            } else {
                let mut c = crate::command("systemd-inhibit");
                c.args(["--what=idle", "--who=Erebor", "--why=Mining", "cat"]);
                c
            };
            self.child = cmd
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .ok();
        }
    }

    fn release(&mut self) {
        if let Some(mut c) = self.child.take() {
            drop(c.stdin.take());
            let _ = c.wait();
        }
    }
}

impl Drop for KeepAwake {
    fn drop(&mut self) {
        self.release();
    }
}

/// The wired network card's address, for Wake-on-LAN. `None` on Wi-Fi, which can't be
/// woken. Read at most every 10 minutes (Windows starts a PowerShell).
pub fn mac() -> Option<String> {
    static MAC: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);
    let mut m = crate::lock(&MAC);
    match &*m {
        Some((t, v)) if t.elapsed() < Duration::from_secs(600) => v.clone(),
        _ => {
            let v = read_mac();
            *m = Some((Instant::now(), v.clone()));
            v
        }
    }
}

fn read_mac() -> Option<String> {
    let text = if cfg!(windows) {
        let ps = "Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' -and \
                  $_.MediaType -eq '802.3' } | Select-Object -First 1 -ExpandProperty MacAddress";
        let out = crate::command("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps])
            .output()
            .ok()?;
        String::from_utf8_lossy(&out.stdout).into_owned()
    } else {
        // Empty where there is no /sys (macOS).
        std::fs::read_dir("/sys/class/net")
            .ok()?
            .flatten()
            .map(|d| d.path())
            .filter(|p| p.join("device").exists() && !p.join("wireless").exists())
            .find(|p| std::fs::read_to_string(p.join("operstate")).is_ok_and(|s| s.trim() == "up"))
            .and_then(|p| std::fs::read_to_string(p.join("address")).ok())?
    };
    let text = text.trim().replace('-', ":").to_lowercase();
    parse_mac(&text).map(|_| text)
}

fn parse_mac(s: &str) -> Option<[u8; 6]> {
    let bytes: Vec<u8> = s
        .split(':')
        .map(|p| (p.len() == 2).then(|| u8::from_str_radix(p, 16).ok())?)
        .collect::<Option<_>>()?;
    bytes.try_into().ok().filter(|m| *m != [0; 6])
}

/// The Wake-on-LAN signal: six 0xFF, then the address sixteen times.
fn magic(mac: [u8; 6]) -> Vec<u8> {
    let mut p = vec![0xff; 6];
    p.extend(mac.repeat(16));
    p
}

/// Wake the computer with this address, on this local network. Nothing answers: it shows
/// up again when it has started.
pub fn wake(mac: &str) -> Result<(), String> {
    let packet = magic(parse_mac(mac).ok_or("wake_unknown")?);
    let s = std::net::UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    s.set_broadcast(true).map_err(|e| e.to_string())?;
    // Sent a few times: UDP may lose one.
    for _ in 0..3 {
        s.send_to(&packet, "255.255.255.255:9")
            .map_err(|_| "no_local_network")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wake_signal_repeats_the_address() {
        let m = parse_mac("a4:bb:6d:00:12:ff").unwrap();
        let p = magic(m);
        assert_eq!(p.len(), 102);
        assert_eq!(p[..6], [0xff; 6]);
        assert!(p[6..].chunks(6).all(|c| c == m));
        for bad in [
            "",
            "a4:bb:6d:00:12",
            "a4:bb:6d:00:12:zz",
            "00:00:00:00:00:00",
            "+4:bb:6d:0:12:ff",
        ] {
            assert_eq!(parse_mac(bad), None, "{bad}");
        }
    }

    #[test]
    fn compressed_memory_is_not_a_place_to_hibernate_to() {
        let head = "Filename\tType\tSize\tUsed\tPriority\n";
        assert!(!disk_swap(head));
        assert!(!disk_swap(&format!("{head}/dev/zram0 partition 8 0 100\n")));
        assert!(disk_swap(&format!("{head}/swap.img file 8 0 -2\n")));
    }

    #[test]
    fn a_rule_against_hibernating_is_respected() {
        assert!(possible("s \"yes\"\n"));
        assert!(possible("s \"challenge\"\n"));
        assert!(!possible("s \"no\"\n"));
        assert!(!possible("s \"na\"\n"));
    }

    #[test]
    fn a_login_screen_or_an_idle_terminal_is_nobody() {
        assert!(in_use("Seat=seat0\nTTY=tty2\nClass=user\nIdleHint=yes"));
        assert!(in_use("Seat=\nTTY=pts/0\nClass=user\nIdleHint=no"));
        assert!(!in_use("Seat=\nTTY=pts/0\nClass=user\nIdleHint=yes"));
        assert!(!in_use("Seat=\nTTY=\nClass=user\nIdleHint=no"));
        assert!(!in_use("Seat=seat0\nTTY=tty1\nClass=greeter\nIdleHint=no"));
        assert!(!in_use("Seat=\nTTY=\nClass=manager\nIdleHint=no"));
    }

    #[test]
    fn only_deep_sleep_stops_the_fans() {
        assert!(deep("s2idle [deep]\n"));
        assert!(deep("[s2idle] deep"));
        assert!(!deep("[s2idle]"));
        assert!(!deep(""));
    }

    #[cfg(unix)]
    #[test]
    fn the_scripts_parse_and_the_helper_takes_only_seconds() {
        for s in [INSTALL, HELPER_BODY] {
            let ok = std::process::Command::new("sh")
                .args(["-n", "-c", s])
                .status()
                .unwrap();
            assert!(ok.success());
        }
        // Refused before touching anything.
        for bad in ["", "-1", "1;id", "x", "123456789"] {
            let o = std::process::Command::new("sh")
                .args(["-c", HELPER_BODY, "sh", bad])
                .output()
                .unwrap();
            assert_eq!(o.status.code(), Some(2), "{bad}");
        }
    }
}
