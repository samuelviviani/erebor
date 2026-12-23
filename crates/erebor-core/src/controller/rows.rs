//! The device table and the totals above it.

use super::*;

/// What a computer is, from what it reports: two or more mining cards make a rig (the
/// processor's own graphics don't count), a system without a desktop a server.
pub(super) fn kind_of(t: &crate::fleet::Telemetry) -> DeviceKind {
    let cards = t
        .gpus
        .iter()
        .filter(|g| {
            g.vram_mb
                .map_or(g.vendor.eq_ignore_ascii_case("nvidia"), |m| m >= 3000)
        })
        .count();
    if cards >= 2 {
        DeviceKind::GpuRig
    } else if t.headless || t.os.to_lowercase().contains("server") {
        DeviceKind::Server
    } else {
        DeviceKind::RemotePc
    }
}

impl Fleet {
    /// Every device with its live state, ready to show.
    pub fn rows(&self) -> Vec<DeviceRow> {
        let devs = self.devices();
        let settings = self.settings();
        let live = self.live().clone();
        let offline = Live::default();
        let now = crate::now_unix();
        let local_mining = self.local_mining.load(Ordering::SeqCst);
        devs.iter()
            .filter(|d| d.id != LOCAL_ID || local_mining)
            .map(|d| {
                let l = live.get(&d.id).unwrap_or(&offline);
                let mut row = DeviceRow {
                    id: d.id.clone(),
                    kind: d.kind,
                    name: d.name.clone(),
                    address: d.address.clone(),
                    conn: l.conn,
                    mining: Mining::Idle,
                    error: l.error.clone(),
                    simulated: false,
                    hardware: String::new(),
                    os: None,
                    version: None,
                    algo: None,
                    coin: None,
                    pool: None,
                    hashrate: None,
                    temp_c: None,
                    max_temp_c: None,
                    alerts: None,
                    power_w: None,
                    power_measured: false,
                    revenue_day: None,
                    cost_day: None,
                    net_day: None,
                    energy_price: None,
                    currency: settings.currency.clone(),
                    accepted: 0,
                    rejected: 0,
                    last_seen: if l.conn == Conn::Online {
                        Some(l.updated)
                    } else {
                        d.last_seen
                    },
                    actions: Actions::default(),
                    issue: None,
                };
                let local = d.id == LOCAL_ID;
                let (remove, rename) = (
                    Capability::unless(local.then_some("cannot_remove_local")),
                    Capability::unless(None),
                );
                if let Some(t) = &l.telemetry {
                    let s = &t.snapshot;
                    if !t.simulated {
                        if !local {
                            row.kind = kind_of(t);
                        }
                        if valid_name(&t.device.name) {
                            row.name = t.device.name.clone();
                        }
                    }
                    row.simulated = t.simulated;
                    row.os = Some(t.os.clone());
                    row.version = Some(t.agent_version.clone());
                    row.hardware = std::iter::once(t.cpu_model.clone())
                        .chain(t.gpus.iter().map(|g| g.name.clone()))
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · ");
                    row.algo = Some(s.algo.clone()).filter(|a| !a.is_empty());
                    row.coin = Some(s.coin.clone()).filter(|c| !c.is_empty());
                    row.pool = s
                        .pool
                        .clone()
                        .or_else(|| Some(s.pool_id.clone()).filter(|p| !p.is_empty()));
                    row.hashrate = s.hashrate.filter(|_| s.is_active());
                    row.temp_c = t
                        .gpus
                        .iter()
                        .filter_map(|g| g.temp_c)
                        .chain(s.cpu_temp_c)
                        .reduce(f32::max);
                    row.power_w = s.power_w;
                    row.power_measured = s.power_source == "measured";
                    row.accepted = s.accepted;
                    row.rejected = s.rejected;
                    row.mining = match s.state.as_str() {
                        "running" => Mining::Mining,
                        "error" => Mining::Error,
                        _ if s.job.as_ref().is_some_and(|j| !j.done) => Mining::Maintenance,
                        _ => Mining::Idle,
                    };
                    if let Some(e) = &s.earnings {
                        row.currency = e.currency.clone();
                        row.revenue_day = e.value_per_day.filter(|_| s.is_active());
                        row.cost_day = e.energy_cost_per_day.filter(|_| s.is_active());
                    }
                    row.energy_price = s.energy_price;
                    row.max_temp_c = s.max_temp_c;
                    row.alerts = s.alerts.clone();
                    let offline = (row.conn != Conn::Online).then_some("device_offline");
                    let blocker = offline.or(s.start_blocker.as_deref());
                    row.actions = Actions {
                        start: Capability::unless(if s.is_active() { offline } else { blocker }),
                        stop: Capability::unless(offline),
                        restart: Capability::unless(blocker),
                        configure: Capability::unless(offline),
                        remove,
                        rename,
                    };
                } else {
                    let off = Capability::unless(Some(match l.conn {
                        Conn::Unauthorized => "unauthorized",
                        _ => "device_offline",
                    }));
                    row.actions = Actions {
                        start: off.clone(),
                        stop: off.clone(),
                        restart: off.clone(),
                        configure: off,
                        remove,
                        rename,
                    };
                }
                // No energy cost known (no price set, or no power reading): the revenue,
                // marked in the table as "energy not counted". Watts alone are not a cost.
                row.net_day = match row.cost_day {
                    Some(c) => row.revenue_day.map(|r| r - c),
                    None => row.revenue_day,
                };
                if let Some((m, at)) = l.pending {
                    if now - at < 60 {
                        row.mining = m;
                    }
                }
                row.issue = super::history::issue(&row);
                row
            })
            .collect()
    }

    /// Devices that count towards the licence: the real ones (`rows` already leaves out
    /// this computer when it only manages the others).
    pub fn licence(&self, rows: &[DeviceRow]) -> Value {
        let devices = rows.iter().filter(|r| !r.simulated).count();
        json!({"devices": devices, "free": FREE_DEVICES})
    }

    /// Totals for the top of the dashboard. Hashrate is summed per algorithm only.
    pub fn overview(&self, rows: &[DeviceRow]) -> Value {
        let mut algos: BTreeMap<String, (f64, usize)> = BTreeMap::new();
        let mut money: BTreeMap<String, (f64, f64, bool, bool)> = BTreeMap::new();
        for r in rows {
            if let (Some(a), Some(h)) = (&r.algo, r.hashrate) {
                let e = algos.entry(a.clone()).or_default();
                e.0 += h;
                e.1 += 1;
            }
            if r.revenue_day.is_some() || r.cost_day.is_some() {
                let m = money.entry(r.currency.clone()).or_default();
                m.0 += r.revenue_day.unwrap_or(0.0);
                m.1 += r.cost_day.unwrap_or(0.0);
                m.2 |= r.revenue_day.is_some();
                m.3 |= r.cost_day.is_some();
            }
        }
        let count = |f: &dyn Fn(&DeviceRow) -> bool| rows.iter().filter(|r| f(r)).count();
        let power: Vec<&DeviceRow> = rows
            .iter()
            .filter(|r| r.power_w.is_some() && r.conn == Conn::Online)
            .collect();
        json!({
            "total": rows.len(),
            "online": count(&|r| r.conn == Conn::Online),
            "offline": count(&|r| r.conn != Conn::Online),
            "mining": count(&|r| r.mining == Mining::Mining),
            "simulated": count(&|r| r.simulated),
            "powerW": power.iter().filter_map(|r| r.power_w).sum::<f64>() + 0.0,
            "powerMeasuredW": power.iter().filter(|r| r.power_measured).filter_map(|r| r.power_w).sum::<f64>() + 0.0,
            "powerDevices": power.len(),
            "hashrate": algos.iter().map(|(a, (h, n))| json!({"algo": a, "hashrate": h, "devices": n})).collect::<Vec<_>>(),
            "money": money.iter().map(|(c, (r, k, hr, hc))| json!({
                "currency": c,
                "revenueDay": hr.then_some(*r),
                "costDay": hc.then_some(*k),
                "netDay": (*hr && *hc).then(|| r - k),
            })).collect::<Vec<_>>(),
        })
    }
}
