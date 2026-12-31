//! Value formatting and error explanations shared with the CLI.

pub const NA: &str = "n/a";

pub fn hashrate(h: Option<f64>) -> String {
    let Some(h) = h else { return NA.into() };
    let units = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s", "EH/s"];
    let mut v = h;
    let mut i = 0;
    while v >= 1000.0 && i < units.len() - 1 {
        v /= 1000.0;
        i += 1;
    }
    format!("{v:.2} {}", units[i])
}

pub fn duration(secs: u64) -> String {
    let (h, m, s) = (secs / 3600, secs / 60 % 60, secs % 60);
    if h > 0 {
        format!("{h}h {m:02}m {s:02}s")
    } else {
        format!("{m}m {s:02}s")
    }
}

/// "Dev fee session · 12:34 left" while the miner works for the project.
pub fn dev_fee_session(s: &erebor_core::fleet::Snapshot) -> Option<String> {
    (s.dev_fee.active == "project").then(|| match s.dev_fee.remaining_secs {
        Some(r) => format!("Dev fee session · {}:{:02} left", r / 60, r % 60),
        None => "Dev fee session".into(),
    })
}

pub fn temp(t: Option<f32>) -> String {
    t.map_or(NA.into(), |t| format!("{t:.0} °C"))
}

pub fn power(w: Option<f64>, source: &str) -> String {
    match w {
        Some(w) if source == "estimated" => format!("{w:.0} W (estimated)"),
        Some(w) => format!("{w:.0} W"),
        None => NA.into(),
    }
}

/// Estimated earnings over `days` days, after fees.
pub fn earnings_over(s: &erebor_core::fleet::Snapshot, days: f64) -> Option<String> {
    let e = s.earnings.as_ref()?;
    Some(match e.value_per_day {
        Some(v) => erebor_core::coins::money(v * days, &e.currency),
        None => format!("{:.8} BTC", e.btc_per_day * days),
    })
}

pub fn earnings(s: &erebor_core::fleet::Snapshot) -> String {
    earnings_over(s, 1.0).map_or(NA.into(), |v| format!("≈ {v} / day"))
}

pub fn preset(p: erebor_core::config::Preset) -> &'static str {
    use erebor_core::config::Preset;
    match p {
        Preset::Eco => "eco",
        Preset::Balanced => "balanced",
        Preset::Performance => "max",
        Preset::Custom => "custom",
    }
}

/// "balanced · 50% of threads".
pub fn performance(p: &erebor_core::config::Performance) -> String {
    format!("{} · {}% of threads", preset(p.preset), p.limits().0)
}

/// "eco · GPU at 25% · 160 W limit".
pub fn gpu_performance(p: &erebor_core::config::Performance) -> String {
    let limit = p
        .gpu_power_limit_w
        .map_or("stock power".into(), |w| format!("{w} W limit"));
    format!(
        "{} · GPU at {}% · {limit}",
        preset(p.gpu_preset),
        p.gpu_percent()
    )
}

/// Per day after electricity when known, else before it (one `coin_options` entry).
pub fn day_value(o: &serde_json::Value) -> Option<f64> {
    o["netPerDay"]
        .as_f64()
        .or_else(|| o["valuePerDay"].as_f64())
}

/// A background job, as a person reads it.
pub fn job(kind: &str) -> &'static str {
    match kind {
        "install" => "installing the miner",
        "tune" => "finding the best power limit",
        _ => "benchmark",
    }
}

/// What makes this computer earn less than it could right now, and what to do about it.
pub fn slowed(s: &erebor_core::fleet::Snapshot) -> Option<(String, Option<&'static str>)> {
    if let Some((set, now)) = s.gpu_power_limit_w.zip(s.gpu_power_enforced_w) {
        return Some((
            format!("the card runs at {now:.0} W, not at the {set} W you set"),
            Some("erebor gpu allow"),
        ));
    }
    let p = s.slow_percent?;
    Some((
        format!("mining at {p:.0}% of its normal speed"),
        Some("check heat, the screen and other programs using the card"),
    ))
}

/// Why mining is on but waiting (`Snapshot::held`).
pub fn held(reason: &str) -> &'static str {
    match reason {
        "in_use" => "waiting: the computer is in use",
        "app" => "waiting: a program you listed is running",
        _ => "waiting: it would lose money at the current electricity price",
    }
}

pub fn state(state: &str) -> &'static str {
    match state {
        "running" => "Running",
        "paused" => "Paused",
        "error" => "Error",
        _ => "Stopped",
    }
}

/// Message and hint for the error codes users meet most.
pub fn explain(code: &str) -> (String, Option<&'static str>) {
    let (m, h) = match code {
        "agent_unreachable" => (
            "Erebor is not running in the background",
            Some("start mining: erebor start · live dashboard: erebor"),
        ),
        "remote_setup_update_required" => (
            "the running agent needs to be updated before pairing",
            Some("restart the agent after updating (mining stops), then run: erebor pair"),
        ),
        "not_saved_switched" => ("not saved: another computer was opened meanwhile", None),
        "mining_off_here" => (
            "this computer only manages the others, it does not mine",
            Some("to mine here too: erebor config set mineHere true"),
        ),
        "wallet_missing" => (
            "no payout wallet configured",
            Some("erebor wallet set <KRYPTEX_ID>   (or try it first: erebor demo on)"),
        ),
        "miner_not_configured" => (
            "the miner is not installed",
            Some("erebor miner install xmrig"),
        ),
        "no_hashrate" => (
            "the new miner version doesn't mine here: going back to the previous one",
            None,
        ),
        "miner_binary_changed" => (
            "the miner binary changed since it was installed",
            Some("reinstall it: erebor miner install"),
        ),
        "job_running" => (
            "an install or benchmark is in progress",
            Some("wait for it to finish (erebor status)"),
        ),
        "not_running" => ("mining is not running", Some("erebor start")),
        "not_paused" => ("mining is not paused", None),
        "pause_unsupported" => ("this miner cannot pause", Some("use erebor stop")),
        "stop_mining_first" => ("stop mining first", Some("erebor stop")),
        "kryptex_pool_required" => (
            "a Kryptex ID only works on the Kryptex pool",
            Some("erebor pools set kryptex"),
        ),
        "protocol_version" => (
            "this command and the background Erebor are different versions",
            Some("restart it: erebor agent stop, then run the command again"),
        ),
        "not_agent" => (
            "mining belongs to the Erebor desktop app or node, not to the background agent",
            Some("close the desktop app (it stops mining) or stop the node"),
        ),
        "agent_untrusted" => (
            "the agent socket belongs to another user: refused",
            Some("check who started it (erebor agent status) and the data folder owner"),
        ),
        "pool_check_failed" => (
            "the configured pool is not reachable or not compatible with the wallet",
            Some("check network/DNS/firewall, or pick another: erebor pools set <id>"),
        ),
        "onboarding_cancelled" => (
            "setup cancelled: nothing was changed",
            Some("run erebor onboard again, or try erebor onboard --mode demo"),
        ),
        "onboarding_needs_terminal" => (
            "the guided setup needs an interactive terminal",
            Some("in scripts use: erebor onboard --non-interactive --wallet <ADDRESS>"),
        ),
        _ if code.starts_with("invalid_address") => (
            "not a valid payout address (public Monero address, Kryptex ID or Bitcoin address)",
            None,
        ),
        "state_unchanged" => (
            "the miner did not change state",
            Some("check erebor status and the agent log"),
        ),
        "unknown_pool" => ("no pool with that id", Some("see: erebor pools list")),
        "unknown_coin" => ("no coin with that id", Some("see: erebor coins")),
        "not_in_demo" => ("not available in demo mode", None),
        "no_gpu" => ("needs a supported GPU", None),
        "platform_unsupported" => ("no miner build for this system", None),
        "kryptex_or_btc_required" => ("needs a Kryptex ID payout", None),
        "own_wallet_required" => ("paid only to your own wallet for that coin", None),
        "windows_only" => ("Windows only for now", None),
        "invalid_worker" => (
            "worker name: letters, digits, '_' and '-' only, max 32 (EREBOR is reserved)",
            None,
        ),
        _ if code.starts_with("invalid_value") => (
            "that setting does not take this value",
            Some("see what it holds now: erebor config get <KEY>"),
        ),
        _ if code.starts_with("unknown_key") => (
            "no setting with that key",
            Some("see every key: erebor config"),
        ),
        "update_bad_signature" => (
            "the downloaded update is not signed by the Erebor project: not installed",
            Some("nothing was changed; try again later or report it"),
        ),
        _ if code.starts_with("update_check_failed") => (
            "could not check for updates (offline, or no update published yet)",
            Some("try again later: erebor update"),
        ),
        _ if code.starts_with("update_write") => (
            "cannot replace this program (no permission on its folder?)",
            Some("reinstall: sh scripts/install.sh, or run the update as its owner"),
        ),
        "gpu_power_not_allowed" => (
            "Erebor may not set the graphics card's power limit yet",
            Some("allow it once (asks the administrator password): erebor gpu allow"),
        ),
        "gpu_power_allow_failed" => (
            "the permission was not given: nothing was changed",
            Some("check the password and that nvidia-smi works, then: erebor gpu allow"),
        ),
        "gpu_power_user" => (
            "this user name cannot be used for the permission",
            Some("run it from your own account, not with sudo"),
        ),
        "invalid_hours" => (
            "hours look like 22:00-07:00 (or on, off)",
            Some("erebor schedule 22:00-07:00"),
        ),
        "invalid_days" => (
            "days are all, weekdays, weekend, mon-fri or sat,sun",
            Some("erebor schedule --days mon-fri"),
        ),
        "hibernate_unsupported" => ("Erebor can't hibernate this system", None),
        "hibernate_unavailable" => (
            "this system can't hibernate (swap too small or not set up) and has no deep sleep",
            None,
        ),
        "hibernate_no_swap" => (
            "hibernating needs a swap on disk with room for the memory in use, and this computer has no deep sleep to use instead",
            None,
        ),
        "hibernate_needs_allow" => (
            "Erebor may not hibernate this computer yet",
            Some("allow it once (asks the administrator password): erebor hibernate allow"),
        ),
        "hibernate_allow_failed" => (
            "the permission was not given: hibernation stays off",
            Some("erebor hibernate allow"),
        ),
        "wake_unknown" => (
            "that computer can't be woken: it was never seen on a network cable",
            None,
        ),
        "hibernated" => (
            "that computer is asleep",
            Some("erebor devices wake <NAME>"),
        ),
        "no_power_limit" => ("no power limit is set", Some("erebor gpu limit <WATTS>")),
        "invalid_power_limit" => (
            "the power limit is a number of watts from 30 to 1000, or off",
            Some("erebor gpu limit 160"),
        ),
        "power_limit_not_applied" => (
            "the card ignores the power limit",
            Some("let Erebor set it: erebor gpu allow"),
        ),
        "tune_needs_gpu_mining" => (
            "the search needs the graphics card to be mining",
            Some("erebor start"),
        ),
        "tune_needs_power_reading" => (
            "the card's power draw cannot be read: limits cannot be compared",
            None,
        ),
        "tune_interrupted" => ("the search was stopped: the previous limit is back", None),
        "linux_only" => ("only needed on Linux", None),
        "cancelled" => ("cancelled: nothing was changed", None),
        "blocked_by_antivirus" => (
            "the antivirus blocked the miner",
            Some("allow the miners folder in the antivirus, then: erebor miner install"),
        ),
        "nothing_to_repair" => ("no blocked miner to download again", None),
        "pool_api_unavailable" | "no_pool_api" => (
            "this pool has no public API: see balance and payouts on its website",
            None,
        ),
        "rates_unavailable" => (
            "no exchange rates right now: past costs couldn't follow the new currency",
            Some("check the connection and try again in a minute"),
        ),
        "invalid_amount" => ("not a valid amount", None),
        "invalid_host" => ("not a valid host name or port", None),
        "worker_reserved" => (
            "EREBOR is a reserved worker name",
            Some("erebor config set pool.worker <NAME>"),
        ),
        "hot_switch_unsupported" => ("this miner restarts to change pool", None),
        "miner_unavailable_for_platform" => ("no miner for that coin on that system", None),
        // Notifications.
        "notify_not_configured" => (
            "no notification channel is set",
            Some("erebor config set notify.telegramToken <TOKEN>   (or notify.webhook <URL>)"),
        ),
        "notify_denied" => ("the system blocks Erebor's notifications", None),
        "telegram_token" => (
            "Telegram does not recognise the bot token",
            Some("copy it again from @BotFather"),
        ),
        "telegram_chat" => (
            "Telegram cannot find that chat",
            Some("open your bot, send it /start, then check the chat id"),
        ),
        "telegram_unreachable" => ("Telegram cannot be reached", None),
        "webhook_unreachable" => ("the webhook cannot be reached", None),
        // Devices and pairing.
        "device_not_found" => ("no device with that name", Some("see: erebor devices")),
        "device_ambiguous" => (
            "several devices have that name: use the id",
            Some("see the ids: erebor devices --json"),
        ),
        "device_exists" => ("that device is already in the list", None),
        "device_offline" => ("the device is offline", None),
        "unauthorized" => (
            "that computer no longer trusts this one",
            Some("pair it again: erebor devices add --code <CODE>"),
        ),
        "not_paired" => ("not paired yet", Some("erebor devices add --code <CODE>")),
        "unreachable" => (
            "the device does not answer",
            Some("is it on, online and running Erebor?"),
        ),
        "address_not_found" => ("that address cannot be found", None),
        "timeout" => ("the device took too long to answer", None),
        "connection_lost" => ("connection lost", None),
        "tls_failed" => ("secure connection failed: is that an Erebor agent?", None),
        "fingerprint_mismatch" => (
            "the agent's identity changed since it was paired",
            Some("if you reinstalled it, remove it and pair it again: erebor devices"),
        ),
        "protocol_incompatible" | "agent_update_required" => (
            "that computer runs a different Erebor version",
            Some("update it there: erebor update"),
        ),
        "clock_skew" => ("the two computers' clocks differ by over 10 minutes", None),
        "pairing_not_active" => (
            "no pairing code is active on that computer",
            Some("on that computer: erebor pair"),
        ),
        "pairing_failed" => (
            "wrong pairing code (it stops working after 5 attempts)",
            Some("get a new one on that computer: erebor pair"),
        ),
        "pairing_not_found" => (
            "no computer is showing this code",
            Some("check the code, and that the other computer is on and online"),
        ),
        "pairing_code_invalid" => ("a pairing code has 12 letters and digits", None),
        "pairing_agent_proof_invalid" => (
            "that agent could not prove it knows the code, someone may be in between: not paired",
            None,
        ),
        "remote_disabled" | "remote_agent_disabled" => (
            "remote control is off on that computer",
            Some("on that computer: erebor pair"),
        ),
        "cannot_remove_local" => ("this computer cannot be removed from its own list", None),
        "agent_left" => ("Erebor was closed or the computer turned off", None),
        "not_allowed_remotely" => ("only possible on that computer itself", None),
        "no_controller" => (
            "that computer does not manage devices",
            Some("start it there: erebor agent start"),
        ),
        "local_unavailable" => (
            "Erebor is not running on this computer",
            Some("erebor start"),
        ),
        "fleet_unavailable" => (
            "device management could not start (its database)",
            Some("check the data folder: erebor doctor"),
        ),
        "no_local_network" => ("this computer is not on a local network", None),
        "discovery_disabled" => ("network search is off", None),
        "not_an_export" => ("that file is not an Erebor device export", None),
        "invalid_price" => ("price not valid", None),
        "invalid_settings" => ("settings not valid", None),
        "invalid_alerts" => ("alert limits out of range", None),
        "alerts_in_computer_settings" => (
            "that is set on the computer itself",
            Some("on that computer: erebor config"),
        ),
        "unsupported" => ("not supported by this device", None),
        "invalid_pool" => ("pool not valid: stratum+tcp://host:port and a user", None),
        "invalid_device_name" => (
            "device name must be 1-64 characters, no control characters",
            None,
        ),
        _ if code.starts_with("engine_busy") => (
            "another Erebor (agent or desktop app) already owns this data folder",
            Some("the CLI talks to it directly: erebor status"),
        ),
        _ => return (code.to_string(), None),
    };
    (m.to_string(), h)
}
