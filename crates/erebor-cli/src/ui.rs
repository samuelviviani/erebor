//! Terminal colors. Every module prints through `anstream`, which drops the colors when
//! the output is not a terminal or `NO_COLOR` is set: scripts and `--json` stay plain.

use anstyle::{AnsiColor, Style};
use std::fmt::Display;

pub const BRAND: Style = AnsiColor::Yellow.on_default().bold();
pub const OK: Style = AnsiColor::Green.on_default();
pub const WARN: Style = AnsiColor::Yellow.on_default();
pub const ERR: Style = AnsiColor::Red.on_default().bold();
pub const DIM: Style = Style::new().dimmed();
/// Commands the user can type.
pub const CMD: Style = AnsiColor::Cyan.on_default();

pub fn paint(s: impl Display, style: Style) -> String {
    format!("{style}{s}{style:#}")
}

/// `✓ msg` in green.
pub fn ok(msg: impl Display) -> String {
    paint(format!("✓ {msg}"), OK)
}

/// `! msg` in yellow.
pub fn warn(msg: impl Display) -> String {
    paint(format!("! {msg}"), WARN)
}

/// A label padded to `width`, dimmed (padding first: escape codes have no width).
pub fn label(s: &str, width: usize) -> String {
    paint(format!("{s:<width$}"), DIM)
}

/// Color for a mining state, as in the dashboard.
pub fn state(state: &str) -> Style {
    match state {
        "running" => OK.bold(),
        "paused" => WARN.bold(),
        "error" => ERR,
        _ => DIM,
    }
}

/// `clap` help colors: gold headings, cyan commands.
pub const HELP: clap::builder::Styles = clap::builder::Styles::styled()
    .header(BRAND)
    .usage(BRAND)
    .literal(AnsiColor::Cyan.on_default().bold())
    .placeholder(CMD)
    .error(ERR)
    .valid(OK)
    .invalid(WARN);

/// The commands `erebor --help` shows: what someone mining on this computer uses.
/// Everything else is in `ADVANCED` (`erebor advanced`). A test keeps every command in
/// one of the two lists.
pub const MAIN: &[(&str, &str)] = &[
    (
        "status",
        "Is it mining, how fast, what it earns · --all: every device",
    ),
    (
        "estimate",
        "What this computer can earn a month (nothing to set up)",
    ),
    (
        "start",
        "Start mining (it goes on after you close the terminal)",
    ),
    ("stop", "Stop mining"),
    ("restart", "Stop and start again"),
    (
        "monitor",
        "Live console: this computer, every device, the log",
    ),
    (
        "devices",
        "Other computers managed from here: add, list, rename",
    ),
    ("coins", "What this computer can mine · coins set <ID|auto>"),
    ("power", "How hard to work: eco, balanced or max"),
    (
        "schedule",
        "When to mine, and sleep in between: schedule 22:00-07:00 --sleep",
    ),
    ("wallet", "Where your earnings are paid"),
    ("payout", "How far the next payout is"),
    (
        "pair",
        "Show a code to manage this computer from another Erebor",
    ),
    (
        "service",
        "Mine always, also after a restart: service on|off",
    ),
    (
        "doctor",
        "Find out what's wrong: hardware, miners, wallet, pool",
    ),
    ("update", "Install the latest Erebor"),
    ("advanced", "Every other command: settings, pools, logs…"),
];

/// `erebor advanced`, by topic.
pub const ADVANCED: &[(&str, &[(&str, &str)])] = &[
    (
        "Several computers",
        &[
            ("agent", "The background process and who controls it"),
            ("sim", "Simulated computers to try all this"),
        ],
    ),
    (
        "This computer",
        &[
            ("pause", "Pause mining (resume is instant)"),
            ("resume", "Resume paused mining"),
            ("onboard", "The guided setup again, every option reviewed"),
            (
                "config",
                "Every setting by name, `name` included: config get|set <key>",
            ),
            ("pools", "Mining pools: list, test, choose"),
            ("miner", "Install a miner program (verified releases)"),
            (
                "gpu",
                "Graphics card power: gpu limit <WATTS|off>, gpu tune",
            ),
            (
                "hibernate",
                "Sleep now, work kept (also: erebor sleep): [allow|cancel]",
            ),
            ("logs", "What the engine has been doing (-f to follow)"),
            ("export", "Mining history as CSV"),
            ("demo", "Simulated mining, nothing real: demo on|off"),
        ],
    ),
];

fn list(items: &[(&str, &str)]) -> String {
    items
        .iter()
        .map(|(cmd, what)| format!("  {}{what}\n", paint(format!("{cmd:<14}"), CMD)))
        .collect()
}

/// The command list of `erebor --help` (before the options).
pub fn main_help() -> String {
    format!("{}{}", paint("Commands:\n", BRAND), list(MAIN).trim_end())
}

/// `erebor --help`: the hand-made command list (`main_help`) instead of clap's.
pub fn help_template() -> String {
    format!(
        "{{about-with-newline}}\n{{usage-heading}} {{usage}}\n\n{{before-help}}{}\n{{options}}{{after-help}}",
        paint("Options:", BRAND)
    )
}

/// What `erebor advanced` prints.
pub fn advanced_help() -> String {
    let mut s = String::new();
    for (title, items) in ADVANCED {
        s += &format!("{}{}\n", paint(format!("{title}:\n"), BRAND), list(items));
    }
    s + &paint(
        "Details of any command: erebor help <command> · docs/CLI.md",
        DIM,
    )
}

/// The text after `erebor --help`: examples, then exit codes.
pub fn after_help() -> String {
    let mut s = paint("Examples:\n", BRAND);
    for (cmd, what) in [
        ("erebor", "live console (first time: guided setup)"),
        ("erebor coins set auto", "mine the most profitable coin"),
        ("erebor power eco", "quieter and cooler"),
        ("erebor status --all", "every device, problems included"),
        ("erebor restart -d gaming-pc", "one computer, from here"),
        ("erebor stop -d office-pc", "one device by name"),
        ("erebor logs office-pc", "the miner log of another device"),
        ("erebor status --json", "for scripts and monitoring"),
    ] {
        s += &format!(
            "  {}{}\n",
            paint(format!("{cmd:<30}"), CMD),
            paint(what, DIM)
        );
    }
    s += &format!(
        "\n{}\n{}",
        paint(
            "More commands: erebor advanced · details: erebor help <command>",
            DIM
        ),
        paint(
            "Exit codes: 0 ok, 1 command failed, 2 usage error, 3 Erebor not running.",
            DIM
        )
    );
    s
}

/// "1 device", "12 devices".
pub(crate) fn devices(n: &serde_json::Value) -> String {
    format!("{n} device{}", if n == 1 { "" } else { "s" })
}
