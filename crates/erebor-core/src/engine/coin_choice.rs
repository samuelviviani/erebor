//! Which coin to mine here: requirements, ranking, measured hashrates, automatic
//! switching and earnings projections.

use super::*;

/// What a coin brings in per day (BTC), before and after electricity.
#[derive(Debug, Clone)]
pub(super) struct DayValue {
    pub gross: f64,
    /// After Erebor's fee and electricity; `gross` when the cost isn't known (`priced`).
    pub net: f64,
    pub priced: bool,
}

/// Same algorithm on the same part of the computer: same speed and draw.
fn same_work(a: &Coin, b: &Coin) -> bool {
    a.algo == b.algo && a.device == b.device
}

impl Engine {
    /// Why `coin` cannot be mined here, if so.
    pub(super) fn payout(&self) -> Option<AddressKind> {
        wallet::payout_kind(&self.config.wallet)
    }

    /// The user's own wallet for this coin, if set.
    pub(super) fn coin_wallet(&self, coin: &Coin) -> Option<&str> {
        self.config
            .coin_wallets
            .get(coin.id)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
    }

    pub(super) fn coin_blocker(&self, coin: &Coin) -> Option<&'static str> {
        // Where the coin's earnings would go first (an own wallet fixes those), then this
        // PC; "needs a Kryptex ID or BTC payout" is said only once the PC can mine it.
        match self.payout_blocker(coin, self.coin_wallet(coin).is_some()) {
            p @ (None | Some("kryptex_or_btc_required" | "own_wallet_required")) => {
                self.hardware_blocker(coin).or(p)
            }
            p => p,
        }
    }

    /// `wallet::payout_blocker` with this config; `own`: the coin's own wallet counts.
    fn payout_blocker(&self, coin: &Coin, own: bool) -> Option<&'static str> {
        wallet::payout_blocker(coin, &self.config.wallet, own, self.config.demo_mode)
    }

    /// Every requirement of `coin` on this PC, so the user sees all that is missing (the
    /// blocker is only the first). Same rules as `coin_blocker` and `hardware_blocker`.
    pub(super) fn requirements(&self, coin: &Coin) -> Vec<Requirement> {
        let req = |kind, ok: bool, code_ok, code_missing| Requirement {
            kind,
            status: if ok { "ok" } else { "missing" },
            code: if ok { code_ok } else { code_missing },
        };
        let demo = self.config.demo_mode;
        let mut out = Vec::new();
        if coin.device == Device::Gpu {
            out.push(if demo {
                req("hardware", false, "gpu", "not_in_demo")
            } else {
                req("hardware", self.has_gpu, "gpu", "no_gpu")
            });
            out.push(req(
                "system",
                demo || self.gpu_platform,
                "system",
                "platform_unsupported",
            ));
        } else {
            out.push(Requirement {
                kind: "hardware",
                status: "ok",
                code: "cpu",
            });
            let missing = self.no_build(coin);
            out.push(req(
                "system",
                missing.is_none(),
                "system",
                missing.unwrap_or_default(),
            ));
        }
        let installed = demo || self.config.miner_for(coin.miner).path.is_some();
        out.push(Requirement {
            kind: "miner",
            // Installed in one click from the coin's sheet: not a real blocker.
            status: if installed { "ok" } else { "warn" },
            code: if installed {
                "miner_installed"
            } else {
                "miner_missing"
            },
        });
        let payout = match self.coin_blocker(coin) {
            Some(b) if PAYOUT_BLOCKERS.contains(&b) => req("payout", false, "", b),
            _ if self.coin_wallet(coin).is_some() => req("payout", true, "own_wallet", ""),
            _ => req("payout", true, "main_payout", ""),
        };
        out.push(payout);
        out
    }

    /// A processor coin whose miner has no official build for this system and none
    /// picked by hand: why, as the user reads it.
    fn no_build(&self, coin: &Coin) -> Option<&'static str> {
        let built = install::manifest_for(coin.miner)
            .asset_for_platform()
            .is_ok()
            || self.config.miner_for(coin.miner).path.is_some();
        if built || self.config.demo_mode {
            None
        } else {
            Some("platform_unsupported")
        }
    }

    /// Why this PC cannot mine `coin`, whatever the payout.
    pub(super) fn hardware_blocker(&self, coin: &Coin) -> Option<&'static str> {
        if coin.device != Device::Gpu {
            self.no_build(coin)
        } else if self.config.demo_mode {
            Some("not_in_demo")
        } else if !self.has_gpu {
            Some("no_gpu")
        } else if !self.gpu_platform {
            Some("platform_unsupported")
        } else {
            None
        }
    }

    /// Best (coin, payout) for BTC on this PC after electricity, among measured coins, each
    /// valued with that payout's pool fee. Ties go to Kryptex (it lists every coin).
    pub(super) fn advice(&self) -> Advice {
        let gpu = coins::COINS
            .iter()
            .any(|c| c.device == Device::Gpu && self.hardware_blocker(c).is_none());
        let device = if gpu { Device::Gpu } else { Device::Cpu };
        let mut best: Option<(&Coin, &'static str, DayValue)> = None;
        let on_main = |c: &&Coin| c.device == device && c.on_main_payout();
        for c in coins::COINS.iter().filter(on_main) {
            let Some(m) = self.market.coins.iter().find(|m| m.id == c.id) else {
                continue;
            };
            // unMineable first: on a tie the account-free BTC payout wins.
            let um = CoinMarket {
                pool_fee_percent: coins::UNMINEABLE_FEE_PERCENT,
                ..m.clone()
            };
            for (way, m) in [("bitcoin", um), ("kryptex", m.clone())] {
                let Some(v) = self.day_value(c, &m) else {
                    continue;
                };
                if best.as_ref().is_none_or(|b| v.net > b.2.net) {
                    best = Some((c, way, v));
                }
            }
        }
        let now = self.wanted_coin();
        let current = self
            .coin_market(now.id)
            .and_then(|m| self.day_value(now, &m));
        Advice {
            device,
            coin: best.as_ref().map(|b| b.0.clone()),
            payout: best.as_ref().map_or("bitcoin", |b| b.1),
            btc_per_day: best.as_ref().map(|b| b.2.gross),
            current_btc_per_day: current.as_ref().map(|v| v.gross),
            gain_percent: best
                .zip(current)
                .filter(|(_, cur)| cur.gross > 0.0)
                .map(|(b, cur)| (b.2.net - cur.net) / cur.gross * 100.0),
        }
    }

    /// Coins the automatic choice may use. A usable GPU takes priority over the CPU.
    pub(super) fn candidates(&self) -> Vec<&'static Coin> {
        let usable = |d: Device| -> Vec<&'static Coin> {
            coins::COINS
                .iter()
                .filter(|c| c.device == d && self.coin_blocker(c).is_none())
                .filter(|c| self.config.miner_for(c.miner).path.is_some())
                .filter(|c| !self.config.auto_exclude.contains(c.id))
                .collect()
        };
        let gpu = usable(Device::Gpu);
        if !gpu.is_empty() {
            return gpu;
        }
        match usable(Device::Cpu) {
            cpu if cpu.is_empty() => vec![xmr()],
            cpu => cpu,
        }
    }

    /// Hashrate measured on this PC for `id`, and the coin it was measured on: a speed
    /// learned on another coin with the same algorithm counts too (RandomX coins, KawPow
    /// coins…): same work, same speed.
    fn measured(&self, id: &str) -> Option<(&str, f64)> {
        let c = coins::find(id)?;
        std::iter::once(c)
            .chain(coins::COINS.iter().filter(|o| same_work(o, c)))
            .find_map(|o| Some((o.id, *self.hashrates.get(o.id)?)))
    }

    /// The measured speed of `id` when it is far below what these graphics cards usually do
    /// on it: memory clocks locked for another coin, a card busy with something else…
    pub(super) fn doubtful(&self, id: &str) -> Option<f64> {
        let (from, h) = self.measured(id)?;
        let share = f64::from(self.config.performance.gpu_percent()) / 100.0;
        (h < self.estimates.get(from)? * share * DOUBT_SHARE).then_some(h)
    }

    /// Hashrate of `coin` on this PC: measured while mining it, else the GPU table's. A
    /// doubtful measure gives way to the table until mining the coin again confirms it, so
    /// one bad reading never rules a coin out for good.
    pub(super) fn hashrate(&self, id: &str) -> Option<f64> {
        let expected = self.estimates.get(id).copied();
        let Some((from, h)) = self.measured(id) else {
            // The 90-second test is XMRig's, so it speaks for its coin only.
            let tested = self.config.benchmark.as_ref().filter(|_| id == xmr().id);
            return expected.or(tested.map(|b| b.hashrate));
        };
        let checked = self.measures.get(from).is_some_and(|m| m.checked);
        if self.doubtful(id).is_some() && !checked {
            return expected.or(Some(h));
        }
        Some(h)
    }

    /// Draw of the mining part on `coin` (W) and whether it was measured here. Best first:
    /// measured on it, or on the same algorithm; the GPU table's; the highest one measured
    /// on that device, so a coin never tried is not favoured by a cost nobody knows.
    pub(super) fn expected_draw(&self, coin: &Coin) -> Option<(f64, bool)> {
        let known = |pick: &dyn Fn(&Coin) -> bool| {
            coins::COINS
                .iter()
                .filter(|o| pick(o))
                .filter_map(|o| self.watts.get(o.id).copied())
                .reduce(f64::max)
        };
        known(&|o| o.id == coin.id)
            .or_else(|| known(&|o| same_work(o, coin)))
            .map(|w| (w, true))
            .or_else(|| self.estimated_watts.get(coin.id).map(|w| (*w, false)))
            .or_else(|| known(&|o| o.device == coin.device).map(|w| (w, false)))
    }

    /// What the person says the rest of the computer takes: already in a reading that is the
    /// whole computer's.
    pub(super) fn rest_watts(&self, device: Device) -> f64 {
        if device == Device::Cpu && self.live.power_whole {
            0.0
        } else {
            self.config.energy.other_watts
        }
    }

    /// Watts paid for while mining `coin`, and whether all of them were measured: the mining
    /// part (`live` when it is being read, else what is expected) plus what the person says
    /// the rest of the computer takes. With nothing known about the part, their figure is
    /// the whole of it.
    pub(super) fn paid_watts(&self, coin: &Coin, live: Option<f64>) -> Option<(f64, bool)> {
        let other = self.rest_watts(coin.device);
        match live.map(|w| (w, true)).or_else(|| self.expected_draw(coin)) {
            Some((w, measured)) => Some((w + other, measured && other == 0.0)),
            None => {
                let given = self.config.energy.other_watts;
                (given > 0.0).then_some((given, false))
            }
        }
    }

    /// Erebor's fee on `coin`, percent: none where its share has no way to be paid.
    pub(super) fn fee_on(&self, coin: &Coin) -> f64 {
        if coin.on_main_payout() {
            self.devfee.status().percent
        } else {
            0.0
        }
    }

    /// What mining `coin` for a day brings in, and what is left after electricity. Without a
    /// price per kWh, a BTC price or any measured draw, no cost is counted.
    pub(super) fn day_value(&self, coin: &Coin, m: &CoinMarket) -> Option<DayValue> {
        let gross = coins::btc_per_day(self.hashrate(coin.id)?, m, coin);
        // One price for every coin compared: the one paid now.
        let cost = self
            .paid_watts(coin, None)
            .map(|p| p.0)
            .zip(self.energy_price())
            .zip(self.btc_price().filter(|p| *p > 0.0))
            .map(|((w, kwh), btc)| earnings::energy_cost(w, 24.0, kwh) / btc);
        let share = 1.0 - self.fee_on(coin) / 100.0;
        Some(DayValue {
            gross,
            net: cost.map_or(gross, |c| gross * share - c),
            priced: cost.is_some(),
        })
    }

    /// Candidates that can be compared (a measured or expected hashrate and market data),
    /// most profitable first after electricity: what the automatic choice mines, then what
    /// it would switch to.
    pub(super) fn ranked_candidates(&self) -> Vec<(&'static Coin, DayValue)> {
        let markets = self.markets();
        let mut r: Vec<_> = self
            .candidates()
            .into_iter()
            .filter_map(|c| {
                let m = markets.iter().find(|m| m.id == c.id)?;
                Some((c, self.day_value(c, m)?))
            })
            .collect();
        // On a tie the later candidate first, as `coins::best` has always picked it.
        r.reverse();
        r.sort_by(|a, b| b.1.net.total_cmp(&a.1.net));
        r
    }

    /// Most profitable candidate; the first candidate when nothing can be compared.
    fn pick_auto(&self) -> &'static Coin {
        match self.ranked_candidates().first() {
            Some((c, _)) => c,
            None => self.candidates()[0],
        }
    }

    /// New GPU table downloaded from the repository.
    pub(super) fn set_gpu_table(&mut self, table: &coins::GpuTable) {
        let names: Vec<&str> = self.gpu_names.iter().map(String::as_str).collect();
        self.estimates = coins::estimate(&names, table);
        // An older table has no draw: the bundled one's stays.
        let watts = if table.watts.is_empty() {
            std::mem::take(&mut self.gpu_table.watts)
        } else {
            table.watts.clone()
        };
        self.gpu_table = coins::GpuTable {
            gpus: table.gpus.clone(),
            watts,
        };
        self.estimated_watts = coins::estimate_watts(&names, &self.gpu_table);
    }

    /// Per card while mining a GPU coin: measured hashrate (when it is clear which card each
    /// of the miner's rates is of) and what that model usually does on this coin.
    pub(super) fn gpu_rows(&self) -> Vec<GpuRow> {
        let coin = self.coin;
        let mining = self.is_active() && coin.device == Device::Gpu;
        let measured = self
            .stats
            .as_ref()
            .map(|s| s.gpu_hashrates.as_slice())
            .filter(|_| mining)
            .unwrap_or_default();
        let mut rows: Vec<GpuRow> = self
            .live
            .gpus
            .iter()
            .map(|g| GpuRow {
                hashrate: None,
                expected: coins::estimate(&[g.name.as_str()], &self.gpu_table)
                    .get(coin.id)
                    .copied()
                    .filter(|_| coin.device == Device::Gpu),
            })
            .collect();
        // The miner leaves out the graphics built into the processor: then its rates are of
        // the cards known to mine this coin, in the same order.
        let all = measured.len() == rows.len();
        if all || measured.len() == rows.iter().filter(|r| r.expected.is_some()).count() {
            rows.iter_mut()
                .filter(|r| all || r.expected.is_some())
                .zip(measured)
                .for_each(|(r, h)| r.hashrate = Some(*h));
        }
        rows
    }

    pub(super) fn wanted_coin(&self) -> &'static Coin {
        if self.config.coin == AUTO_COIN {
            self.pick_auto()
        } else {
            coins::find(&self.config.coin).unwrap_or_else(xmr)
        }
    }

    /// Market data as seen by this user, with the fee of the pool each coin really goes to:
    /// the coin's own, unMineable's for a converted payout, else Kryptex's as published.
    pub(super) fn markets(&self) -> Vec<CoinMarket> {
        let btc = wallet::via_unmineable(self.payout());
        self.market
            .coins
            .iter()
            .cloned()
            .map(|mut m| {
                let Some(c) = coins::find(&m.id) else {
                    return m;
                };
                let fee = if self.coin_wallet(c).is_some() {
                    let id = self.config.coin_pools.get(c.id).map(|p| p.pool.as_str());
                    pools::coin_pools(c)
                        .iter()
                        .find(|p| Some(p.pool) == id)
                        .and_then(|p| p.fee_percent)
                } else if btc {
                    Some(coins::UNMINEABLE_FEE_PERCENT)
                } else if !c.own_endpoint() && self.config.pool.id != "kryptex" {
                    pools::find(&self.config.pool.id).map(|p| p.fee_percent)
                } else {
                    None
                };
                m.pool_fee_percent = fee.unwrap_or(m.pool_fee_percent);
                m
            })
            .collect()
    }

    pub(super) fn coin_market(&self, id: &str) -> Option<CoinMarket> {
        self.markets().into_iter().find(|m| m.id == id)
    }

    pub(super) fn btc_price(&self) -> Option<f64> {
        let btc = self.market.btc.as_ref()?;
        btc.get(&self.config.energy.currency)
    }

    pub(super) fn projection(&self) -> Option<Projection> {
        let coin = if self.is_active() {
            self.coin
        } else {
            self.wanted_coin()
        };
        let live = self
            .is_active()
            .then(|| self.stats.as_ref().and_then(|s| s.hashrate_60s))
            .flatten()
            .filter(|h| *h > 0.0);
        let hashrate = live.or_else(|| self.hashrate(coin.id))?;
        let market = self.coin_market(coin.id)?;
        let user_share = 1.0 - self.devfee.status().percent / 100.0;
        let btc_per_day = coins::btc_per_day(hashrate, &market, coin) * user_share;
        let value_per_day = self.btc_price().map(|p| btc_per_day * p);
        // Idle readings say nothing about mining draw: live power only while mining,
        // otherwise what this coin drew last time.
        let mining = live.is_some();
        let live_watts = mining.then(|| self.power(coin.device)).flatten();
        let energy_cost_per_day = self
            .paid_watts(coin, live_watts)
            .zip(self.energy_price())
            .map(|((w, _), price)| earnings::energy_cost(w, 24.0, price));
        Some(Projection {
            hashrate,
            live: live.is_some(),
            btc_per_day,
            value_per_day,
            energy_cost_per_day,
            net_per_day: value_per_day.zip(energy_cost_per_day).map(|(v, c)| v - c),
        })
    }

    pub fn coin_options(&self) -> Vec<CoinOption> {
        let ranked = self.ranked_candidates();
        coins::COINS
            .iter()
            .map(|c| {
                let day = self.coin_market(c.id).and_then(|m| self.day_value(c, &m));
                let money = |btc: f64| self.btc_price().map(|p| btc * p);
                CoinOption {
                    coin: c.clone(),
                    blocker: self.coin_blocker(c),
                    main_payout_blocker: self.payout_blocker(c, false),
                    auto_rank: ranked.iter().position(|(r, _)| r.id == c.id),
                    requirements: self.requirements(c),
                    miner_installed: self.config.demo_mode
                        || self.config.miner_for(c.miner).path.is_some(),
                    hashrate: self.hashrate(c.id),
                    btc_per_day: day.as_ref().map(|d| d.gross),
                    value_per_day: day.as_ref().and_then(|d| money(d.gross)),
                    net_per_day: day.filter(|d| d.priced).and_then(|d| money(d.net)),
                    doubtful_hashrate: self.doubtful(c.id),
                }
            })
            .collect()
    }

    /// GPU watchdog: whether `h` is slower than this coin's normal speed. Such readings are
    /// never learned, or hours of slow mining would become the new normal. Below
    /// `DROP_SHARE` for `DROP_STEADY` (a card that hangs often keeps the miner alive at a
    /// fraction of its speed) the miner is restarted, once per slowdown; one that lasts
    /// `SLOW_STEADY` is said, once.
    pub(super) fn slow_down(&mut self, h: f64) -> bool {
        let id = self.coin.id;
        let normal = self.hashrates.get(id).copied();
        let Some(n) = normal.filter(|n| self.coin.device == Device::Gpu && h < n * SLOW_SHARE)
        else {
            self.slow = None;
            return false;
        };
        let now = Instant::now();
        let mut s = self.slow.take().filter(|s| s.coin == id).unwrap_or(Slow {
            coin: id,
            percent: 0.0,
            since: now,
            stuck: None,
            restarted: false,
            said: false,
        });
        s.percent = h / n * 100.0;
        s.stuck = (h < n * DROP_SHARE).then(|| s.stuck.unwrap_or(now));
        let detail = format!("{:.0}% of normal", s.percent);
        let restart = !s.restarted
            && s.stuck.is_some_and(|t| t.elapsed() >= DROP_STEADY)
            && self
                .drop_restart_at
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(1800));
        let say = !s.said && s.since.elapsed() >= SLOW_STEADY;
        s.restarted |= restart;
        s.said |= say;
        self.slow = Some(s);
        if say {
            self.alert(Level::Warning, "hashrate_low", Some(detail.clone()));
        }
        if restart {
            self.drop_restart_at = Some(now);
            self.alert(Level::Warning, "hashrate_dropped", Some(detail));
            self.restart_miner("hashrate_drop");
        }
        true
    }

    /// What the speed of the coin being mined depends on, as Erebor sets it.
    fn speed_setup(&self) -> String {
        let p = &self.config.performance;
        let version = self.miner.as_ref().and_then(|m| m.info().version);
        let version = version.unwrap_or_default();
        match self.coin.device {
            Device::Gpu => format!(
                "{version} {}% {}W",
                p.gpu_percent(),
                p.gpu_power_limit_w.unwrap_or(0)
            ),
            Device::Cpu => format!("{version} {}%", p.limits().0),
        }
    }

    /// Learn the hashrate of the coin being mined (user time only, after warm-up).
    pub(super) fn learn_hashrate(&mut self) {
        // While the efficiency search runs, low limits are on purpose: neither learn
        // them nor treat them as a stuck card.
        if self.tune.is_some()
            || self.state != RunState::Running
            || self.devfee.active() != Target::User
        {
            return;
        }
        let Some(h) = self.stats.as_ref().and_then(|s| s.hashrate_60s) else {
            return;
        };
        let mined = self.coin_since.map_or(Duration::ZERO, |t| t.elapsed());
        if mined < Duration::from_secs(60) || h <= 0.0 {
            return;
        }
        let id = self.coin.id;
        // Another miner version, power limit or intensity: another normal speed.
        let setup = self.speed_setup();
        let m = self.measures.entry(id.into()).or_default();
        if m.setup != setup {
            let known = !std::mem::replace(&mut m.setup, setup).is_empty();
            m.checked = false;
            if known {
                self.hashrates.remove(id);
                self.watts.remove(id);
                self.slow = None;
            }
        }
        if self.slow_down(h) {
            return;
        }
        let v = self.hashrates.entry(id.into()).or_insert(h);
        *v += (h - *v) * LEARN_RATE;
        if let Some(w) = self.power(self.coin.device) {
            let v = self.watts.entry(id.into()).or_insert(w);
            *v += (w - *v) * LEARN_RATE;
        }
        // Mined for a while and still far below the table: that is the speed here, for now.
        let doubtful = self.doubtful(id);
        let m = self.measures.entry(id.into()).or_default();
        let settled = mined >= DOUBT_CHECK && doubtful.is_some() != m.checked;
        if settled {
            m.checked = doubtful.is_some();
            if let Some((h, e)) = doubtful.zip(self.estimates.get(id)) {
                let detail = format!("{}: {:.0}%", self.coin.name, h / e * 100.0);
                self.alert(Level::Warning, "hashrate_doubtful", Some(detail));
            }
        }
        if settled
            || self
                .hashrates_saved
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(60))
        {
            self.hashrates_saved = Some(Instant::now());
            self.save_hashrates();
        }
    }

    pub(super) fn save_hashrates(&self) {
        let save = |key: &str, v: serde_json::Result<String>| {
            if let Ok(s) = v {
                let _ = self.store.kv_set(key, &s);
            }
        };
        save("hashrates", serde_json::to_string(&self.hashrates));
        save("measures", serde_json::to_string(&self.measures));
        save("watts", serde_json::to_string(&self.watts));
    }

    /// Forget the speed and draw measured for a coin (and for those doing the same work):
    /// they are measured again the next time it is mined, now if it is being mined.
    pub fn remeasure(&mut self, id: &str) -> Result<(), String> {
        let coin = coins::find(id).ok_or("unknown_coin")?;
        for c in coins::COINS
            .iter()
            .filter(|c| c.id == coin.id || same_work(c, coin))
        {
            self.hashrates.remove(c.id);
            self.measures.remove(c.id);
            self.watts.remove(c.id);
        }
        self.slow = None;
        self.save_hashrates();
        Ok(())
    }

    /// Automatic choice: every REEVAL_SECS, move to the most profitable coin when it beats
    /// the current one by SWITCH_GAIN (prices and difficulty change during the day).
    pub(super) fn auto_switch(&mut self) {
        if self.config.coin != AUTO_COIN
            || self.state != RunState::Running
            || self.devfee.active() != Target::User
            || self.coin_since.is_none()
        {
            return;
        }
        let want = self.pick_auto();
        if want.id == self.coin.id
            || self
                .last_eval
                .is_some_and(|t| t.elapsed() < Duration::from_secs(REEVAL_SECS))
        {
            return;
        }
        self.last_eval = Some(Instant::now());
        let value = |c: &Coin| self.day_value(c, &self.coin_market(c.id)?);
        let go = match (value(want), value(self.coin)) {
            (Some(w), Some(cur)) => w.net - cur.net > cur.gross * SWITCH_GAIN,
            (Some(_), None) => true,
            _ => false,
        };
        if go {
            self.alert(Level::Info, "coin_switched", Some(want.name.into()));
            let by_schedule = self.started_by_schedule;
            self.end_session("coin_switch");
            self.state = RunState::Stopped;
            if let Err(e) = self.start(by_schedule) {
                self.state = RunState::Error;
                self.error = Some(e);
            }
        }
    }
}
