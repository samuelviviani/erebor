//! Talking to devices (this PC, agents, ASICs) and keeping their live state: one
//! stream per agent with backoff, ASIC polling, market data for ASIC revenue.

use super::*;

/// How long an idle command connection is kept for the next call: the agent keeps it
/// for 5 minutes (`remote::server`), a stopped page lets it go well before.
const IDLE_REUSE: std::time::Duration = std::time::Duration::from_secs(60);

pub(super) struct Idle {
    /// Pinned fingerprint and address it was opened with.
    key: String,
    since: std::time::Instant,
    link: Link,
}

#[cfg(test)]
impl Idle {
    /// As if the agent had closed it.
    pub(super) fn close_for_test(&mut self) {
        self.link.shutdown_for_test();
    }

    pub(super) fn port_for_test(&self) -> u16 {
        self.link.port_for_test()
    }
}

impl Fleet {
    // ---------- transport ----------

    pub(super) fn local_call(&self, cmd: &str, args: &Value) -> Result<Value, String> {
        let f = self.local.as_ref().ok_or("local_unavailable")?;
        f(cmd, args).map_err(client::err_code)
    }

    /// Connect to an agent: its LAN address, or through p2p when that doesn't answer (we
    /// are away from its network). The path that worked last is tried first.
    pub(super) fn link(&self, d: &DeviceRec) -> Result<Link, String> {
        let pin = d.fingerprint.as_deref();
        let peer: Option<String> = self
            .db()
            .query_row("SELECT p2p FROM devices WHERE id = ?1", [&d.id], |r| {
                r.get(0)
            })
            .ok()
            .flatten();
        let lan = || Link::connect(&self.identity, &d.address, pin);
        let p2p = |p: &str| {
            remote::p2p::dial(&self.data_dir, p).and_then(|s| Link::over(&self.identity, s, pin))
        };
        let gone = |e: &String| e == "unreachable" || e == "address_not_found";
        // Paired by code only: no LAN address, p2p is the way.
        let away = d.address.is_empty() || crate::lock(&self.away).contains(&d.id);
        let (r, via_p2p) = match peer.as_deref() {
            Some(p) if pin.is_some() && away => match p2p(p) {
                Err(e) if gone(&e) => (lan(), false),
                r => (r, true),
            },
            Some(p) if pin.is_some() => match lan() {
                Err(e) if gone(&e) => (p2p(p), true),
                r => (r, false),
            },
            _ => (lan(), false),
        };
        let mut l = r?;
        if via_p2p {
            crate::lock(&self.away).insert(d.id.clone());
        } else {
            crate::lock(&self.away).remove(&d.id);
        }
        // Over the LAN, swap iroh ids once so the agent can be reached from anywhere later.
        if peer.is_none() && !via_p2p && pin.is_some() && l.hello["paired"] == true {
            if let Ok(mine) = remote::p2p::id(&self.data_dir) {
                if let Ok(theirs) = l.call("p2p", &json!({ "id": mine })) {
                    if let Some(id) = theirs["id"].as_str().filter(|s| remote::p2p::valid_id(s)) {
                        let _ = self.db().execute(
                            "UPDATE devices SET p2p = ?2 WHERE id = ?1",
                            params![d.id, id],
                        );
                    }
                }
            }
        }
        Ok(l)
    }

    pub(super) fn agent_call(
        &self,
        d: &DeviceRec,
        cmd: &str,
        args: &Value,
    ) -> Result<Value, String> {
        self.pooled(d, |l| l.call(cmd, args))
            .map_err(client::err_code)
    }

    /// Run `f` on a paired agent's connection: the idle one kept from the last call when
    /// it is the same agent (address and pinned certificate), idle for less than
    /// `IDLE_REUSE` and still open; else a new one (`link`, which checks the pin).
    pub(super) fn pooled(
        &self,
        d: &DeviceRec,
        f: impl FnOnce(&mut Link) -> Result<Value, Value>,
    ) -> Result<Value, Value> {
        let pin = d.fingerprint.as_deref().ok_or("not_paired")?;
        let key = format!("{pin} {}", d.address);
        let kept = {
            let mut idle = crate::lock(&self.idle);
            idle.retain(|_, i| i.since.elapsed() < IDLE_REUSE);
            idle.remove(&d.id).filter(|i| i.key == key)
        };
        let mut l = match kept.map(|i| i.link).filter(Link::open) {
            Some(l) => l,
            None => self.link(d)?,
        };
        if l.hello["paired"] == false {
            return Err("unauthorized".into());
        }
        let r = f(&mut l);
        // A connection that failed is dropped; an answer (even a refusal) keeps it.
        if !matches!(&r, Err(e) if e == "connection_lost" || e == "timeout") {
            let since = std::time::Instant::now();
            let i = Idle {
                key,
                since,
                link: l,
            };
            crate::lock(&self.idle).insert(d.id.clone(), i);
        }
        r
    }

    /// A command for a computer (agent or this PC), by its remote name.
    pub(super) fn computer(&self, d: &DeviceRec, cmd: &str, args: &Value) -> Result<Value, String> {
        if d.id != LOCAL_ID {
            return self.agent_call(d, cmd, args);
        }
        let action = |a| {
            let f = self.local.as_ref().ok_or("local_unavailable")?;
            crate::ipc::control_via(&|c, x| f(c, x), a)
                .map(
                    |o| json!({"state": "completed", "changed": o.changed, "snapshot": o.snapshot}),
                )
                .map_err(client::err_code)
        };
        match cmd {
            "mining.start" => action(crate::ipc::Action::Start),
            "mining.stop" => action(crate::ipc::Action::Stop),
            "mining.restart" => action(crate::ipc::Action::Restart),
            "mining.config" => self.local_call("get_config", args),
            "mining.config.set" => self
                .local_call("update_config", args)
                .map(|c| json!({"state": "completed", "config": c})),
            "telemetry" => self.local_call("telemetry", args),
            "logs" => self.local_call("get_logs", args),
            "coins" => self.local_call("coin_options", args),
            "stats" => self.local_call("get_stats", args),
            "miners" => {
                let c: crate::config::AppConfig =
                    serde_json::from_value(self.local_call("get_config", &Value::Null)?)
                        .map_err(|_| "bad_config")?;
                Ok(json!(crate::miner::MinerKind::ALL
                    .iter()
                    .map(|k| {
                        let pin = crate::install::manifest_for(*k);
                        json!({"kind": k, "installed": c.miner_for(*k).path.is_some(),
                            "availableHere": pin.asset_for_platform().is_ok()})
                    })
                    .collect::<Vec<_>>()))
            }
            _ => Err("unknown_command".into()),
        }
    }

    /// A gateway's ASIC (through the agent, which gets the farm's ASIC logins with the
    /// request) or a direct one.
    pub(super) fn asic_action(&self, d: &DeviceRec, a: &AsicAction) -> Result<Value, String> {
        // It may sleep, restart or reboot: that is not a problem to report.
        self.quiet(&d.id);
        let logins = crate::asic_write::Logins::load(&self.data_dir);
        match d.gateway.as_deref() {
            Some(g) => {
                let gw = self.device(g)?;
                self.agent_call(
                    &gw,
                    "asics.action",
                    &json!({"id": d.id, "action": a, "login": logins}),
                )
            }
            None => {
                let (host, port) = d.address.rsplit_once(':').ok_or("bad_address")?;
                let e = AsicEntry {
                    host: host.into(),
                    port: port.parse().unwrap_or(asic::API_PORT),
                    name: d.name.clone(),
                };
                asic::act(&e, a, &logins)
            }
        }
    }

    // ---------- live state ----------

    pub(super) fn set_live(&self, id: &str, f: impl FnOnce(&mut Live)) {
        let mut l = self.live();
        let e = l.entry(id.to_string()).or_default();
        f(e);
        e.updated = crate::now_unix();
    }

    fn update_from_telemetry(&self, id: &str, t: Telemetry) {
        self.set_live(id, |l| {
            l.conn = Conn::Online;
            l.seen = crate::now_unix();
            l.error = None;
            l.telemetry = Some(t);
        });
    }

    /// Read every device once, in parallel (CLI, first load).
    pub fn refresh_once(&self) {
        let devs = self.devices();
        self.for_each(&devs, |d| {
            self.poll(d);
            Ok(Value::Null)
        });
    }

    fn poll(&self, d: &DeviceRec) {
        match d.kind {
            _ if d.id == LOCAL_ID => {
                let set_up = self.local_call("get_config", &Value::Null).is_ok_and(|c| {
                    c["onboardingCompleted"] == true
                        || c["demoMode"] == true
                        || c["wallet"].as_str().is_some_and(|w| !w.is_empty())
                });
                self.local_mining.store(set_up, Ordering::SeqCst);
                if !set_up {
                    return;
                }
                match self.local_call("telemetry", &Value::Null) {
                    Ok(v) => match serde_json::from_value::<Telemetry>(v) {
                        Ok(t) => self.update_from_telemetry(&d.id, t),
                        Err(_) => self.set_live(&d.id, |l| l.conn = Conn::Unreachable),
                    },
                    Err(e) => self.set_live(&d.id, |l| {
                        l.conn = Conn::Offline;
                        l.error = Some(e);
                    }),
                }
            }
            DeviceKind::Asic if d.gateway.is_some() => {} // from the gateway's stream
            DeviceKind::Asic => {
                let (host, port) = d.address.rsplit_once(':').unwrap_or((&d.address, "4028"));
                let st = asic::read(&AsicEntry {
                    host: host.into(),
                    port: port.parse().unwrap_or(asic::API_PORT),
                    name: d.name.clone(),
                });
                self.set_live(&d.id, |l| {
                    l.conn = if st.online {
                        l.seen = crate::now_unix();
                        Conn::Online
                    } else {
                        Conn::Offline
                    };
                    l.error = st.error.clone();
                    l.asic = Some(st);
                });
            }
            _ => {
                let r = (|| {
                    let mut l = self.link(d)?;
                    if l.hello["paired"] == false {
                        return Err("unauthorized".to_string());
                    }
                    let t = l
                        .call("telemetry", &Value::Null)
                        .map_err(client::err_code)?;
                    let a = l.call("asics", &Value::Null).unwrap_or(Value::Null);
                    Ok((t, a))
                })();
                match r {
                    Ok((t, a)) => {
                        if let Ok(t) = serde_json::from_value(t) {
                            self.update_from_telemetry(&d.id, t);
                        }
                        let a: Vec<AsicStatus> = serde_json::from_value(a).unwrap_or_default();
                        self.set_live(&d.id, |l| l.gateway_asics = a);
                    }
                    Err(e) => self.lost(&d.id, &e),
                }
            }
        }
    }

    /// An agent that doesn't answer; one that said goodbye stays so until it is back.
    fn lost(&self, id: &str, e: &str) {
        self.set_live(id, |l| {
            l.conn = conn_for(e);
            if l.error.as_deref() != Some(AGENT_LEFT) {
                l.error = Some(e.into());
            }
        });
    }

    /// Keep one event stream per paired agent, reconnecting with backoff and jitter.
    fn watch(self: Arc<Self>, id: String, stop: Arc<AtomicBool>) {
        let mut backoff = 1.0f64;
        while !stop.load(Ordering::SeqCst) && !self.stopped.load(Ordering::SeqCst) {
            let Ok(d) = self.device(&id) else { return };
            self.set_live(&id, |l| {
                if l.conn != Conn::Online {
                    l.conn = Conn::Connecting;
                }
            });
            let r = (|| -> Result<(), String> {
                let mut l = self.link(&d)?;
                if l.hello["paired"] == false {
                    return Err("unauthorized".into());
                }
                l.subscribe(3).map_err(client::err_code)?;
                backoff = 1.0;
                loop {
                    if stop.load(Ordering::SeqCst) || self.stopped.load(Ordering::SeqCst) {
                        return Ok(());
                    }
                    let ev = l.next_event()?;
                    match ev["event"].as_str() {
                        Some("telemetry") => {
                            if let Ok(t) = serde_json::from_value(ev["data"].clone()) {
                                self.update_from_telemetry(&id, t);
                            }
                        }
                        Some("asics") => {
                            let a: Vec<AsicStatus> =
                                serde_json::from_value(ev["data"].clone()).unwrap_or_default();
                            self.set_live(&id, |l| l.gateway_asics = a);
                        }
                        Some("alert") => {
                            let a = &ev["data"];
                            // Older agents report the fee's planned restart of
                            // miners without a live pool switch as a problem: it isn't.
                            if a["code"] == "switch_failed_restarting"
                                && a["detail"] == "hot_switch_unsupported"
                            {
                                continue;
                            }
                            self.event(
                                Some(&id),
                                a["level"].as_str().unwrap_or("warning"),
                                a["code"].as_str().unwrap_or("agent_alert"),
                                a["detail"].as_str(),
                            );
                        }
                        Some("revoked") => return Err("unauthorized".into()),
                        Some("bye") => return Err(AGENT_LEFT.into()),
                        _ => {}
                    }
                }
            })();
            if let Err(e) = r {
                self.lost(&id, &e);
                if e == "unauthorized" || e == "fingerprint_mismatch" {
                    backoff = 60.0;
                }
            }
            // Exponential backoff with ±50% jitter, at most a minute.
            let wait = backoff * (0.5 + rand::random::<f64>());
            backoff = (backoff * 2.0).min(60.0);
            let t = Instant::now();
            while t.elapsed().as_secs_f64() < wait {
                if stop.load(Ordering::SeqCst) || self.stopped.load(Ordering::SeqCst) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }

    /// Background work for a long-running controller (the desktop app or the agent):
    /// streams, polls, samples, alerts and their notifications, retention.
    pub fn start(self: &Arc<Self>) {
        let f = self.clone();
        std::thread::spawn(move || {
            let mut last_sample = 0i64;
            let mut last_asic = Instant::now() - Duration::from_secs(60);
            let mut last_compact = 0i64;
            let mut last_curtail = 0i64;
            while !f.stopped.load(Ordering::SeqCst) {
                let devs = f.devices();
                f.sync_watchers(&devs);
                if let Some(d) = devs.iter().find(|d| d.id == LOCAL_ID) {
                    f.poll(d);
                }
                if last_asic.elapsed() >= Duration::from_secs(15) {
                    last_asic = Instant::now();
                    let direct: Vec<DeviceRec> = devs
                        .iter()
                        .filter(|d| d.kind == DeviceKind::Asic && d.gateway.is_none())
                        .cloned()
                        .collect();
                    let f2 = f.clone();
                    std::thread::spawn(move || {
                        f2.for_each(&direct, |d| {
                            f2.poll(d);
                            Ok(Value::Null)
                        });
                    });
                }
                f.refresh_market();
                let rows = f.rows();
                f.check_alerts(&rows);
                f.flush_outbox();
                let now = crate::now_unix();
                if now - last_sample >= SAMPLE_EVERY {
                    last_sample = now;
                    f.sample(&rows);
                }
                if now - last_curtail >= 60 {
                    last_curtail = now;
                    f.curtail_check();
                }
                if now - last_compact >= 3600 {
                    last_compact = now;
                    let _ = f.compact();
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        });
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    pub(super) fn sync_watchers(self: &Arc<Self>, devs: &[DeviceRec]) {
        let mut w = crate::lock(&self.watchers);
        let agents: Vec<&DeviceRec> = devs
            .iter()
            .filter(|d| d.kind != DeviceKind::Asic && d.id != LOCAL_ID)
            .collect();
        w.retain(|id, stop| {
            let keep = agents.iter().any(|d| &d.id == id);
            if !keep {
                stop.store(true, Ordering::SeqCst);
            }
            keep
        });
        for d in agents {
            if !w.contains_key(&d.id) {
                let stop = Arc::new(AtomicBool::new(false));
                w.insert(d.id.clone(), stop.clone());
                let (f, id) = (self.clone(), d.id.clone());
                let _ = std::thread::Builder::new()
                    .stack_size(256 * 1024)
                    .spawn(move || f.watch(id, stop));
            }
        }
    }

    /// Market data from this computer's engine, to value ASIC hashrate (10-minute cache).
    fn refresh_market(&self) {
        let stale = crate::lock(&self.market)
            .as_ref()
            .is_none_or(|(t, _)| t.elapsed() > Duration::from_secs(600));
        if stale {
            if let Ok(m) = self.local_call("market", &Value::Null) {
                *crate::lock(&self.market) = Some((Instant::now(), m));
            }
        }
    }

    /// Estimated revenue per day of an ASIC, in `currency`, from public market data.
    pub(super) fn asic_revenue(&self, algo: &str, hashrate: f64, currency: &str) -> Option<f64> {
        let coin = crate::coins::find(match algo {
            "sha256d" => "BTC",
            "scrypt" => "LTC",
            _ => return None,
        })?;
        let g = crate::lock(&self.market);
        let m = &g.as_ref()?.1;
        let c = m["coins"].as_array()?.iter().find(|c| c["id"] == coin.id)?;
        let cm = crate::coins::CoinMarket {
            id: coin.id.into(),
            coin_per_hash: c["coinPerHash"].as_f64()?,
            price_btc: c["priceBtc"].as_f64()?,
            pool_fee_percent: c["poolFeePercent"].as_f64().unwrap_or(0.0),
        };
        let btc_day = crate::coins::btc_per_day(hashrate, &cm, coin);
        let btc_price = m["btc"][currency.to_ascii_lowercase()].as_f64()?;
        Some(btc_day * btc_price)
    }
}

fn conn_for(e: &str) -> Conn {
    match e {
        "unauthorized" | "fingerprint_mismatch" | "not_paired" => Conn::Unauthorized,
        "address_not_found" | "tls_failed" | "protocol_incompatible" | "bad_response" => {
            Conn::Unreachable
        }
        _ => Conn::Offline,
    }
}
