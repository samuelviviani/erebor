//! What this computer can really earn, before (or after) anything is set up: no wallet, no
//! miner, nothing started. Every figure says where it comes from, and one nobody knows
//! stays unknown: no draw or no price means no net, never a free lunch.

use super::*;

/// What a month is, here and wherever the app says "a month".
pub const MONTH_DAYS: f64 = 30.0;
/// Market data older than this is said to be old.
const STALE_SECS: i64 = 3600;

/// The person's own figures; what is missing comes from the settings.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Assumptions {
    pub price_per_kwh: Option<f64>,
    /// `true`: count no price at all, even with one in the settings (the field was emptied).
    pub no_price: bool,
    pub currency: Option<String>,
    pub hours_per_day: Option<f64>,
    /// Watts besides the part that mines (`Energy::other_watts`).
    pub other_watts: Option<f64>,
}

/// How a figure is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Known {
    /// Read on this computer while it mined (or in the 90-second test).
    Measured,
    /// What this model of card usually does.
    Estimated,
    /// Demo mode.
    Simulated,
}

/// A month (`MONTH_DAYS`) of one coin, in the currency asked for.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoinMonth {
    pub coin: Coin,
    pub hashrate: f64,
    pub speed: Known,
    /// Draw counted, `other_watts` included; `None` when nobody knows it.
    pub watts: Option<f64>,
    /// How the draw of the mining part is known.
    pub draw: Option<Known>,
    /// After every fee, before electricity.
    pub btc: f64,
    /// `btc` before the fees below.
    pub gross_btc: f64,
    pub value: Option<f64>,
    pub energy_cost: Option<f64>,
    /// What is left. `None` unless both the value and the cost are known.
    pub net: Option<f64>,
    /// The price per kWh at which nothing is left.
    pub break_even: Option<f64>,
    pub pool_fee_percent: f64,
    pub miner_fee_percent: f64,
    pub erebor_fee_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub name: String,
    /// The card is in the figures.
    pub counted: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Discovery {
    pub demo: bool,
    /// What does the mining, and what the draw is about.
    pub device: Device,
    pub cards: Vec<Card>,
    pub currency: String,
    /// The one counted: what was given, else the average of the settings' prices.
    pub price_per_kwh: Option<f64>,
    pub hours_per_day: f64,
    pub other_watts: f64,
    /// The measured draw is the whole computer's: nothing to add to it.
    pub whole_computer: bool,
    pub month_days: f64,
    /// Best first: `coins[0]` is what Erebor would mine.
    pub coins: Vec<CoinMonth>,
    /// Why `coins` is empty: "loading", "offline", "unknown_gpu", "unsupported_gpu",
    /// "not_measured" (a processor: the 90-second test says) or "unsupported".
    pub missing: Option<&'static str>,
    pub market_updated: Option<i64>,
    pub market_stale: bool,
}

/// The same answer with no engine running (terminal, first setup): market data is fetched,
/// nothing is started and nothing stays behind.
pub fn look(data_dir: &Path, a: &Assumptions) -> Result<Discovery, String> {
    let mut e = Engine::new(data_dir.to_path_buf(), default_factory())?;
    if !e.config.demo_mode {
        let markets = coins::fetch_markets();
        e.set_market(Err("not asked".into()), Err("not asked".into()), markets);
    }
    e.discover(a)
}

impl Engine {
    pub fn discover(&self, a: &Assumptions) -> Result<Discovery, String> {
        let e = &self.config.energy;
        let currency = a.currency.clone().unwrap_or_else(|| e.currency.clone());
        if !coins::CURRENCIES.contains(&currency.as_str()) {
            return Err("energy.currency: unknown".into());
        }
        let ok = |v: Option<f64>, max: f64| v.is_none_or(|v| (0.0..=max).contains(&v));
        if !ok(a.price_per_kwh, 100_000.0)
            || !ok(a.hours_per_day, 24.0)
            || !ok(a.other_watts, 2000.0)
        {
            return Err("invalid_amount".into());
        }
        let hours = a.hours_per_day.unwrap_or(24.0);
        let other = a.other_watts.unwrap_or(e.other_watts);
        let price = if a.no_price {
            None
        } else {
            a.price_per_kwh.or_else(|| self.average_price())
        };
        let btc_price = self.market.btc.as_ref().and_then(|b| b.get(&currency));
        let demo = self.config.demo_mode;

        let usable = |d: Device| {
            coins::COINS
                .iter()
                .filter(move |c| c.device == d && self.hardware_blocker(c).is_none())
                // Not promised to someone who has no wallet for it.
                .filter(|c| c.on_main_payout() || self.coin_wallet(c).is_some())
        };
        // As the automatic choice: a card that can mine comes before the processor.
        let speed = |c: &Coin| self.known_speed(c);
        let gpu = usable(Device::Gpu).any(|c| speed(c).is_some());
        let device = if gpu { Device::Gpu } else { Device::Cpu };
        let whole = device == Device::Cpu && self.live.power_whole;
        // Paid as set up; with no wallet yet, the way that keeps the most.
        let markets = self.markets();
        let fee = |m: &CoinMarket| {
            if self.config.wallet.is_empty() && !self.config.coin_wallets.contains_key(&m.id) {
                m.pool_fee_percent.min(coins::UNMINEABLE_FEE_PERCENT)
            } else {
                m.pool_fee_percent
            }
        };
        let mut list: Vec<CoinMonth> = usable(device)
            .filter_map(|c| {
                let m = markets.iter().find(|m| m.id == c.id)?;
                let m = CoinMarket {
                    pool_fee_percent: fee(m),
                    ..m.clone()
                };
                let (hashrate, speed) = speed(c)?;
                let hashes = hashrate * hours * 3600.0 * MONTH_DAYS;
                let fee_share = self.fee_on(c);
                let btc = hashes * m.btc_per_hash(c) * (1.0 - fee_share / 100.0);
                let value = btc_price.map(|p| btc * p);
                let drawn = self.known_draw(c);
                let watts = drawn
                    .map(|d| if whole { d.0 } else { d.0 + other })
                    .or((other > 0.0).then_some(other));
                let kwh = watts.map(|w| w / 1000.0 * hours * MONTH_DAYS);
                let energy_cost = kwh.zip(price).map(|(k, p)| k * p);
                Some(CoinMonth {
                    coin: c.clone(),
                    hashrate,
                    speed,
                    watts,
                    draw: drawn.map(|d| d.1),
                    btc,
                    gross_btc: hashes * m.coin_per_hash * m.price_btc,
                    value,
                    energy_cost,
                    net: value.zip(energy_cost).map(|(v, c)| v - c),
                    break_even: value.zip(kwh).filter(|(_, k)| *k > 0.0).map(|(v, k)| v / k),
                    pool_fee_percent: m.pool_fee_percent,
                    miner_fee_percent: c.miner_fee_percent,
                    erebor_fee_percent: fee_share,
                })
            })
            .collect();
        // By what is left; a coin whose cost nobody knows never beats one that pays.
        let all_net = list.iter().all(|c| c.net.is_some());
        list.sort_by(|a, b| {
            let v = |c: &CoinMonth| c.net.filter(|_| all_net).unwrap_or(c.btc);
            v(b).total_cmp(&v(a))
        });

        let cards: Vec<Card> = self
            .gpu_names
            .iter()
            .filter(|n| gpu || hardware::is_mining_gpu(n))
            .map(|n| Card {
                name: n.clone(),
                counted: gpu && !coins::estimate(&[n.as_str()], &self.gpu_table).is_empty(),
            })
            .collect();
        let missing = list.is_empty().then(|| {
            let any_card = self.has_gpu && self.gpu_platform && !demo;
            if self.market.coins.is_empty() {
                if self.market.error.is_some() {
                    "offline"
                } else {
                    "loading"
                }
            } else if usable(device).next().is_none() {
                "unsupported"
            } else if gpu || usable(device).any(|c| speed(c).is_some()) {
                "offline" // the speed is known, the coin's market isn't
            } else if any_card {
                let known = |n: &String| coins::gpu_model(n, &self.gpu_table).is_some();
                if self.gpu_names.iter().any(known) {
                    "unsupported_gpu"
                } else {
                    "unknown_gpu"
                }
            } else {
                "not_measured"
            }
        });
        Ok(Discovery {
            demo,
            device,
            cards,
            currency,
            price_per_kwh: price,
            hours_per_day: hours,
            other_watts: other,
            whole_computer: whole,
            month_days: MONTH_DAYS,
            coins: list,
            missing,
            market_updated: self.market.updated,
            market_stale: self
                .market
                .updated
                .is_some_and(|t| now_unix() - t > STALE_SECS),
        })
    }

    /// Speed of this computer on a coin, and how it is known.
    fn known_speed(&self, c: &Coin) -> Option<(f64, Known)> {
        if self.config.demo_mode {
            let threads = self.monitor.threads() * self.config.performance.limits().0 as usize;
            let h = DemoMiner::full_speed((threads / 100).max(1));
            return (c.device == Device::Cpu).then_some((h, Known::Simulated));
        }
        let h = self.hashrate(c.id).filter(|h| *h > 0.0)?;
        // `hashrate` falls back on the table's figure for this very coin.
        let table = self.estimates.get(c.id) == Some(&h);
        Some((
            h,
            if table {
                Known::Estimated
            } else {
                Known::Measured
            },
        ))
    }

    /// Draw of the part that mines a coin, and how it is known.
    fn known_draw(&self, c: &Coin) -> Option<(f64, Known)> {
        self.expected_draw(c).map(|(w, measured)| {
            let how = if self.config.demo_mode {
                Known::Simulated
            } else if measured {
                Known::Measured
            } else {
                Known::Estimated
            };
            (w, how)
        })
    }

    /// The settings' price per kWh over a week: bands weigh by their hours, a dynamic tariff
    /// counts today's prices.
    pub(super) fn average_price(&self) -> Option<f64> {
        let d = &self.config.energy.dynamic;
        if d.enabled {
            let spot = self.spot_prices();
            if !spot.is_empty() {
                return Some(spot.iter().map(|p| p.1).sum::<f64>() / spot.len() as f64);
            }
        }
        let slots = (0..7).flat_map(|day| (0..96).map(move |q| (day, q * 15)));
        let prices: Option<Vec<f64>> = slots
            .map(|(day, m)| energy::grid_price(&self.config.energy, day, m))
            .collect();
        prices.map(|p| p.iter().sum::<f64>() / p.len() as f64)
    }
}
