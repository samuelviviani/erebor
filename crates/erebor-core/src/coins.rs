//! What can be mined, with which miner, on which device, and how much it is worth.
//!
//! Coins are mined on Kryptex (account mining with a `krx…` ID) or, for users who want
//! BTC straight to their own wallet, on unMineable (`BTC:address.worker`, auto-converted
//! to BTC, paid out above 0.00075 BTC). Profitability is
//! an *estimate*: measured hashrate on this PC × network reward per hash × price,
//! net of pool and miner fees. Market data comes from WhatToMine (network, price in
//! BTC), Kryptex (pool fee; XMR network) and CoinGecko (BTC and XMR prices).

use crate::miner::MinerKind;
use crate::{get_json, http_agent};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Device {
    Cpu,
    Gpu,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Coin {
    /// Ticker, also the id stored in the config ("PRL").
    pub id: &'static str,
    pub name: &'static str,
    /// Algorithm name as the miner expects it.
    pub algo: &'static str,
    pub device: Device,
    pub miner: MinerKind,
    /// Kryptex account-mining endpoint (plain TCP, as documented by Kryptex). Empty: the coin
    /// is not there nor on unMineable, and only an own wallet can receive it.
    pub host: &'static str,
    pub port: u16,
    /// Miner developer fee, percent of hashes (from the miner's README).
    pub miner_fee_percent: f64,
    /// Tag in WhatToMine's coins.json, when listed there.
    pub wtm_tag: Option<&'static str>,
    /// unMineable stratum host for this algorithm.
    pub unmineable_host: &'static str,
    /// Price in BTC when `wtm_tag` is unset (network data then comes from Kryptex).
    #[serde(skip)]
    pub price: PriceSource,
}

#[derive(Debug, Clone, Copy)]
pub enum PriceSource {
    /// Exchange rate of this WhatToMine tag (Tari's RandomX side shares XTM's price).
    Wtm(&'static str),
    /// CoinGecko id.
    Gecko(&'static str),
}

impl Coin {
    /// Mined on its own Kryptex endpoint. Only Monero follows the pool chosen in settings.
    pub fn own_endpoint(&self) -> bool {
        self.id != "XMR"
    }

    /// The main payout (Kryptex ID, Bitcoin…) can receive it, and so can Erebor's share.
    pub fn on_main_payout(&self) -> bool {
        !self.host.is_empty()
    }

    /// Kryptex pool slug ("qtc" for Quantus), as in the endpoint host.
    pub fn kryptex_slug(&self) -> &'static str {
        self.host.split('.').next().unwrap_or(self.host)
    }
}

/// unMineable plain-TCP stratum port (SSL: 4444/443), from unmineable.com/coins/BTC.
pub const UNMINEABLE_PORT: u16 = 3333;
/// unMineable's fee without a referral code (its public API reference, `mining_fee`). A
/// code lowers it: this is the cautious figure.
pub const UNMINEABLE_FEE_PERCENT: f64 = 1.0;

/// The coins worth mining on a PC: the ones that pay for their electricity on at least some
/// current hardware (WhatToMine and Kryptex, 2026-12-23). One that no longer does goes; one
/// that starts to can come in.
pub const COINS: &[Coin] = &[
    Coin {
        id: "PRL",
        name: "Pearl",
        algo: "pearlhash",
        device: Device::Gpu,
        miner: MinerKind::Srbminer,
        host: "prl.kryptex.network",
        port: 7048,
        miner_fee_percent: 2.0,
        wtm_tag: Some("PRL"),
        unmineable_host: "pearlpow.unmineable.com",
        price: PriceSource::Wtm("PRL"),
    },
    // Kryptex's, 2Miners' and unMineable's "QTC" is Quantus (WhatToMine's QTC is
    // Qubitcoin): Quantus goes by its WhatToMine tag.
    Coin {
        id: "QUANTUS",
        name: "Quantus",
        algo: "quantus",
        device: Device::Gpu,
        miner: MinerKind::Srbminer,
        host: "qtc.kryptex.network",
        port: 7049,
        miner_fee_percent: 2.0,
        wtm_tag: Some("QUANTUS"),
        unmineable_host: "quantus.unmineable.com",
        price: PriceSource::Wtm("QUANTUS"),
    },
    Coin {
        id: "CFX",
        name: "Conflux",
        algo: "OCTOPUS", // as lolMiner names it
        device: Device::Gpu,
        miner: MinerKind::Lolminer,
        host: "cfx.kryptex.network",
        port: 7027,
        miner_fee_percent: 2.0,
        wtm_tag: Some("CFX"),
        unmineable_host: "octopus.unmineable.com",
        price: PriceSource::Wtm("CFX"),
    },
    // Only to an own wallet: neither Kryptex nor unMineable takes them.
    Coin {
        id: "DCR",
        name: "Decred",
        algo: "blake3_decred",
        device: Device::Gpu,
        miner: MinerKind::Srbminer,
        host: "",
        port: 0,
        miner_fee_percent: 1.0,
        wtm_tag: Some("DCR"),
        unmineable_host: "",
        price: PriceSource::Wtm("DCR"),
    },
    // Not "QTC", its ticker: older data under that id is Quantus.
    Coin {
        id: "QUBITCOIN",
        name: "Qubitcoin",
        algo: "qhash",
        device: Device::Gpu,
        miner: MinerKind::Srbminer,
        host: "",
        port: 0,
        miner_fee_percent: 1.5,
        wtm_tag: Some("QTC"),
        unmineable_host: "",
        price: PriceSource::Wtm("QTC"),
    },
    Coin {
        id: "XMR",
        name: "Monero",
        algo: "rx/0",
        device: Device::Cpu,
        miner: MinerKind::Xmrig,
        host: "xmr.kryptex.network",
        port: 7029,
        miner_fee_percent: 1.0,
        wtm_tag: None,
        unmineable_host: "rx.unmineable.com",
        price: PriceSource::Gecko("monero"),
    },
];

pub fn find(id: &str) -> Option<&'static Coin> {
    COINS.iter().find(|c| c.id.eq_ignore_ascii_case(id))
}

/// Network and price data for one coin.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoinMarket {
    pub id: String,
    /// Coins earned per hash (block reward / (network hashrate × block time)).
    pub coin_per_hash: f64,
    pub price_btc: f64,
    /// Pool fee, percent.
    pub pool_fee_percent: f64,
}

impl CoinMarket {
    /// Net BTC per hash, after pool and miner fees.
    pub fn btc_per_hash(&self, coin: &Coin) -> f64 {
        self.coin_per_hash
            * self.price_btc
            * (1.0 - self.pool_fee_percent / 100.0)
            * (1.0 - coin.miner_fee_percent / 100.0)
    }
}

/// Expected net BTC per day at `hashrate` H/s.
pub fn btc_per_day(hashrate: f64, m: &CoinMarket, coin: &Coin) -> f64 {
    hashrate * 86_400.0 * m.btc_per_hash(coin)
}

fn per_hash(reward: f64, net_hashrate: f64, block_time: f64) -> Option<f64> {
    (reward > 0.0 && net_hashrate > 0.0 && block_time > 0.0)
        .then(|| reward / (net_hashrate * block_time))
        .filter(|v| v.is_finite())
}

/// Parse WhatToMine `coins.json` into (tag → (coin_per_hash, price_btc)).
fn parse_wtm(v: &serde_json::Value) -> HashMap<String, (f64, f64)> {
    let mut out = HashMap::new();
    let Some(coins) = v.get("coins").and_then(|c| c.as_object()) else {
        return out;
    };
    for c in coins.values() {
        let f = |k: &str| {
            c.get(k)
                .and_then(|x| x.as_f64().or_else(|| x.as_str()?.parse().ok()))
        };
        let (Some(tag), Some(reward), Some(nethash), Some(bt), Some(price)) = (
            c.get("tag").and_then(|t| t.as_str()),
            f("block_reward24").or_else(|| f("block_reward")),
            f("nethash"),
            f("block_time"),
            f("exchange_rate24").or_else(|| f("exchange_rate")),
        ) else {
            continue;
        };
        if c.get("lagging").and_then(|l| l.as_bool()) == Some(true) {
            continue; // stale data: better no estimate than a wrong one
        }
        if let Some(cph) = per_hash(reward, nethash, bt) {
            if let Some(algo) = c.get("algorithm").and_then(|a| a.as_str()) {
                out.insert(format!("{tag}:{algo}"), (cph, price));
            }
            out.insert(tag.to_string(), (cph, price));
        }
    }
    out
}

/// Kryptex `/{ticker}/api/v1/pool/stats` → (pool fee %, coin_per_hash).
fn parse_kryptex_stats(v: &serde_json::Value) -> Option<(f64, Option<f64>)> {
    let fee = v.get("fee")?.as_f64()? * 100.0;
    let f = |k: &str| v.get(k).and_then(|x| x.as_f64());
    let cph = match (f("block_reward"), f("net_hashrate"), f("block_time")) {
        (Some(r), Some(n), Some(t)) => per_hash(r, n, t),
        _ => None,
    };
    Some((fee, cph))
}

const DEMO_PRICES: &str = r#"{"bitcoin":{"eur":46207,"usd":49460,"gbp":38641,"aed":181643,
"ars":80620202,"aud":75801,"bdt":6176950,"bhd":18646.71,"brl":279416,"cad":71027,"chf":42639,
"clp":49959845,"cny":330721,"czk":1130167,"dkk":345201,"gel":127855,"hkd":387815,"huf":16913426,
"idr":911893626,"ils":163187,"inr":4594118,"jpy":8006373,"krw":65940896,"kwd":15261.4,
"lkr":16498700,"mxn":981687,"myr":205680,"ngn":68918403,"nok":491482,"nzd":91678,"php":3172133,
"pkr":13678615,"pln":204107,"rub":4045917,"sar":185736,"sek":518334,"sgd":64239,"thb":1673802,
"try":2551728,"twd":1632139,"uah":2224169,"vnd":1285516511,"zar":877544},
"litecoin":{"btc":0.001},"dogecoin":{"btc":0.000002},"tether":{"btc":0.00002}}"#;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BtcPrice {
    /// Also in `rates`: older apps read these two.
    pub eur: f64,
    pub usd: f64,
    /// One BTC in each of `CURRENCIES` CoinGecko answered with. One request, and every
    /// exchange rate the app needs.
    pub rates: BTreeMap<String, f64>,
    /// Price in BTC of the coins unMineable pays out in (`wallet::UNMINEABLE_PAYOUTS`).
    pub payouts: BTreeMap<String, f64>,
}

impl BtcPrice {
    pub fn new(eur: f64, usd: f64) -> Self {
        Self {
            eur,
            usd,
            ..Default::default()
        }
    }

    /// Demo mode's: every currency has a rate, frozen on a real day (2026-12-26).
    pub fn demo() -> Option<Self> {
        Self::parse(&serde_json::from_str(DEMO_PRICES).ok()?)
    }

    /// One BTC in `currency`; `None` when nobody said.
    pub fn get(&self, currency: &str) -> Option<f64> {
        let known = match currency {
            "EUR" => Some(self.eur),
            "USD" => Some(self.usd),
            c => self.rates.get(c).copied(),
        };
        known.filter(|v| *v > 0.0)
    }

    /// What multiplies an amount in `from` to have it in `to`.
    pub fn exchange(&self, from: &str, to: &str) -> Option<f64> {
        if from == to {
            return Some(1.0);
        }
        Some(self.get(to)? / self.get(from)?)
    }

    fn parse(v: &serde_json::Value) -> Option<Self> {
        let btc = v.get("bitcoin")?;
        let rates: BTreeMap<String, f64> = CURRENCIES
            .iter()
            .filter_map(|c| {
                let v = btc.get(c.to_ascii_lowercase())?.as_f64()?;
                (v > 0.0).then(|| (c.to_string(), v))
            })
            .collect();
        Some(Self {
            eur: *rates.get("EUR")?,
            usd: *rates.get("USD")?,
            payouts: PAYOUT_COINS
                .iter()
                .filter_map(|(t, id)| Some((t.to_string(), v.get(id)?.get("btc")?.as_f64()?)))
                .filter(|(_, p)| *p > 0.0)
                .collect(),
            rates,
        })
    }
}

/// CoinGecko ids of `wallet::UNMINEABLE_PAYOUTS`.
const PAYOUT_COINS: &[(&str, &str)] = &[
    ("LTC", "litecoin"),
    ("DOGE", "dogecoin"),
    ("USDT", "tether"),
];

/// Every currency amounts can be shown in and the electricity paid in: the national ones
/// CoinGecko quotes. Left out: Bermuda's dollar (one US dollar), Venezuela's old bolívar
/// (gone) and Myanmar's kyat (quoted at an official rate nobody gets).
pub const CURRENCIES: &[&str] = &[
    "USD", "EUR", "GBP", "AED", "ARS", "AUD", "BDT", "BHD", "BRL", "CAD", "CHF", "CLP", "CNY",
    "CZK", "DKK", "GEL", "HKD", "HUF", "IDR", "ILS", "INR", "JPY", "KRW", "KWD", "LKR", "MXN",
    "MYR", "NGN", "NOK", "NZD", "PHP", "PKR", "PLN", "RUB", "SAR", "SEK", "SGD", "THB", "TRY",
    "TWD", "UAH", "VND", "ZAR",
];

/// An amount as the terminals and notifications write it: "€7.50", "¥1,240", "12.30 PLN".
/// Under one cent the first two digits that say something, never a flat zero.
pub fn money(v: f64, currency: &str) -> String {
    let places = match currency {
        "JPY" | "KRW" | "VND" | "IDR" | "CLP" => 0,
        "BHD" | "KWD" => 3,
        _ => 2,
    };
    let a = v.abs();
    let places = if a > 0.0 && a < 0.5 * 10f64.powi(-places) {
        (1 - a.log10().floor() as i32).clamp(places, 8)
    } else {
        places
    };
    let digits = format!("{a:.*}", places as usize);
    let (whole, cents) = digits.split_once('.').unwrap_or((&digits, ""));
    let mut n = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            n.push(',');
        }
        n.push(c);
    }
    if !cents.is_empty() {
        n = format!("{n}.{cents}");
    }
    let sign = if v < 0.0 && n.bytes().any(|b| (b'1'..=b'9').contains(&b)) {
        "-"
    } else {
        ""
    };
    let symbol = match currency {
        "USD" => "$",
        "EUR" => "€",
        "GBP" => "£",
        "JPY" => "¥",
        "KRW" => "₩",
        "INR" => "₹",
        _ => return format!("{sign}{n} {currency}"),
    };
    format!("{sign}{symbol}{n}")
}

/// Fetch market data for every catalog coin. Coins without complete data are left out
/// (their profitability is "not available", never guessed).
pub fn fetch_markets() -> Result<(Vec<CoinMarket>, Option<BtcPrice>), String> {
    let a = http_agent();
    let wtm = get_json(&a, "https://whattomine.com/coins.json")
        .map(|v| parse_wtm(&v))
        .unwrap_or_default();
    let ids: Vec<&str> = COINS
        .iter()
        .filter_map(|c| match c.price {
            PriceSource::Gecko(id) => Some(id),
            PriceSource::Wtm(_) => None,
        })
        .chain(PAYOUT_COINS.iter().map(|p| p.1))
        .collect();
    let cg = get_json(
        &a,
        &format!(
            "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,{}&vs_currencies=btc,{}",
            ids.join(","),
            CURRENCIES.join(",").to_ascii_lowercase()
        ),
    )
    .ok();
    let num = |coin: &str, cur: &str| -> Option<f64> { cg.as_ref()?.get(coin)?.get(cur)?.as_f64() };
    let btc = cg.as_ref().and_then(BtcPrice::parse);
    let mut out = Vec::new();
    for c in COINS {
        let stats = if c.on_main_payout() {
            let slug = c.kryptex_slug();
            get_json(
                &a,
                &format!("https://pool.kryptex.com/{slug}/api/v1/pool/stats"),
            )
            .ok()
            .and_then(|v| parse_kryptex_stats(&v))
        } else {
            crate::pools::coin_pools(c)
                .first()
                .and_then(|p| Some((p.fee_percent?, None)))
        };
        let Some((fee, kryptex_cph)) = stats else {
            continue;
        };
        let data = match c.wtm_tag {
            Some(tag) => wtm.get(tag).copied(),
            None => kryptex_cph.zip(match c.price {
                PriceSource::Wtm(tag) => wtm.get(tag).map(|w| w.1),
                PriceSource::Gecko(id) => num(id, "btc"),
            }),
        };
        if let Some((coin_per_hash, price_btc)) = data {
            out.push(CoinMarket {
                id: c.id.into(),
                coin_per_hash,
                price_btc,
                pool_fee_percent: fee,
            });
        }
    }
    if out.is_empty() && btc.is_none() {
        return Err("market data unavailable".into());
    }
    Ok((out, btc))
}

/// Per GPU model, then per coin id.
type PerModel = HashMap<String, HashMap<String, f64>>;

/// Expected hashrate (H/s) and draw (W) per GPU model and coin id, from WhatToMine's GPU
/// pages (`scripts/update-gpu-hashrates.mjs`). Bundled, and refreshed from the repository
/// with the market data so a new table needs no release.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct GpuTable {
    pub gpus: PerModel,
    /// Absent from older tables.
    #[serde(default)]
    pub watts: PerModel,
}
const GPU_TABLE_URL: &str =
    "https://raw.githubusercontent.com/samuelviviani/erebor/main/crates/erebor-core/gpu-hashrates.json";

pub fn bundled_gpu_table() -> GpuTable {
    serde_json::from_str(include_str!("../gpu-hashrates.json")).unwrap_or_default()
}

pub fn fetch_gpu_table() -> Option<GpuTable> {
    serde_json::from_value(get_json(&http_agent(), GPU_TABLE_URL).ok()?).ok()
}

/// Model tokens of a GPU name, as in the table: "NVIDIA GeForce RTX 4070 Ti" → rtx 4070 ti.
fn gpu_tokens(name: &str) -> Vec<String> {
    name.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty() && !["nvidia", "amd", "geforce", "radeon"].contains(t))
        .filter(|t| !(t.ends_with("gb") && t[..t.len() - 2].parse::<u32>().is_ok()))
        .map(String::from)
        .collect()
}

/// The table's model for a card: the most specific one ("rtx 4070 ti" over "rtx 4070").
pub fn gpu_model<'a>(name: &str, table: &'a GpuTable) -> Option<&'a str> {
    let have = gpu_tokens(name);
    table
        .gpus
        .keys()
        .filter(|k| !k.is_empty() && k.split(' ').all(|t| have.iter().any(|h| h == t)))
        .max_by_key(|k| k.split(' ').count())
        .map(String::as_str)
}

/// Expected hashrate of this PC per coin id: the sum over its GPUs found in the table.
pub fn estimate(gpu_names: &[&str], table: &GpuTable) -> HashMap<String, f64> {
    let mut out = HashMap::new();
    for model in gpu_names.iter().filter_map(|n| gpu_model(n, table)) {
        // Zero in the table: the card can't mine that coin.
        for (id, h) in table.gpus[model].iter().filter(|(_, h)| **h > 0.0) {
            *out.entry(id.clone()).or_insert(0.0) += h;
        }
    }
    out
}

/// Expected draw (W) of the same cards per coin id. A coin one of them mines at an unknown
/// draw is left out: a missing card would pass for a free one.
pub fn estimate_watts(gpu_names: &[&str], table: &GpuTable) -> HashMap<String, f64> {
    let mut out: HashMap<String, Option<f64>> = HashMap::new();
    for model in gpu_names.iter().filter_map(|n| gpu_model(n, table)) {
        for (id, _) in table.gpus[model].iter().filter(|(_, h)| **h > 0.0) {
            let w = table.watts.get(model).and_then(|m| m.get(id)).copied();
            let w = w.filter(|w| *w > 0.0);
            let sum = out.entry(id.clone()).or_insert(Some(0.0));
            *sum = sum.zip(w).map(|(a, b)| a + b);
        }
    }
    out.into_iter().filter_map(|(k, v)| Some((k, v?))).collect()
}

/// Pick the coin with the highest expected BTC/day among `candidates` with a measured
/// hashrate. Returns `None` when nothing can be compared.
pub fn best<'a>(
    candidates: &[&'a Coin],
    hashrates: &HashMap<String, f64>,
    markets: &[CoinMarket],
) -> Option<(&'a Coin, f64)> {
    candidates
        .iter()
        .filter_map(|c| {
            let h = *hashrates.get(c.id)?;
            let m = markets.iter().find(|m| m.id == c.id)?;
            Some((*c, btc_per_day(h, m, c)))
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn catalog_is_consistent() {
        for c in COINS {
            if c.on_main_payout() {
                assert!(c.host.ends_with(".kryptex.network"), "{}", c.id);
                assert!(crate::config::valid_host(c.host));
                assert!(crate::config::valid_host(c.unmineable_host));
            } else {
                let p = &crate::pools::coin_pools(c)[0];
                assert!(p.fee_percent.is_some() && p.hosts[0].1.contains('.'));
            }
            assert_eq!(
                c.device == Device::Gpu,
                matches!(c.miner, MinerKind::Srbminer | MinerKind::Lolminer),
                "{}",
                c.id
            );
            assert!(
                COINS.iter().filter(|o| o.id == c.id).count() == 1,
                "{}",
                c.id
            );
        }
        assert_eq!(find("prl").unwrap().algo, "pearlhash");
        assert_eq!(find("QUANTUS").unwrap().kryptex_slug(), "qtc");
        assert!(!find("XMR").unwrap().own_endpoint() && find("CFX").unwrap().own_endpoint());
    }

    #[test]
    fn every_coin_has_a_logo_in_the_app() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../apps/desktop/public/coins");
        for c in COINS {
            // "XTM-C29" uses Tari's logo, as CoinIcon does.
            let base = c.id.split('-').next().unwrap();
            assert!(
                dir.join(format!("{base}.png")).is_file(),
                "{} has no logo",
                c.id
            );
        }
    }

    #[test]
    fn parses_wtm_and_skips_lagging() {
        let v = json!({"coins": {
            "Pearl": {"tag": "PRL", "block_reward24": 2000.0, "nethash": 1e20, "block_time": "200.0", "exchange_rate24": 2e-5, "lagging": false},
            "Old": {"tag": "OLD", "block_reward24": 1.0, "nethash": 1.0, "block_time": "1", "exchange_rate24": 1.0, "lagging": true},
            "Broken": {"tag": "BRK", "nethash": 0}
        }});
        let m = parse_wtm(&v);
        let (cph, price) = m["PRL"];
        assert!((cph - 2000.0 / (1e20 * 200.0)).abs() < 1e-30);
        assert_eq!(price, 2e-5);
        assert!(!m.contains_key("OLD") && !m.contains_key("BRK"));
    }

    #[test]
    fn parses_kryptex_stats() {
        let v = json!({"fee": 0.03, "block_reward": 2.0, "net_hashrate": 1000.0, "block_time": 10});
        let (fee, cph) = parse_kryptex_stats(&v).unwrap();
        assert!((fee - 3.0).abs() < 1e-9);
        assert!((cph.unwrap() - 2.0 / 10_000.0).abs() < 1e-12);
    }

    #[test]
    fn estimates_hashrate_from_gpu_model() {
        let t = bundled_gpu_table();
        assert!(t.gpus.len() > 50);
        let e = estimate(&["NVIDIA GeForce RTX 4070 Ti"], &t);
        assert_eq!(e.get("CFX"), t.gpus["rtx 4070 ti"].get("CFX"));
        assert_ne!(
            t.gpus["rtx 4070 ti"].get("CFX"),
            t.gpus["rtx 4070"].get("CFX")
        );
        // Two cards add up; unknown models and integrated GPUs add nothing.
        let two = estimate(
            &[
                "AMD Radeon RX 7800 XT",
                "NVIDIA GeForce RTX 4070 Ti",
                "Intel(R) UHD Graphics",
                "AMD Radeon(TM) Graphics",
            ],
            &t,
        );
        assert_eq!(
            two["CFX"],
            t.gpus["rx 7800 xt"]["CFX"] + t.gpus["rtx 4070 ti"]["CFX"]
        );
        assert!(estimate(&["Apple M2"], &t).is_empty());
    }

    #[test]
    fn picks_the_most_profitable_measured_coin() {
        let prl = find("PRL").unwrap();
        let cfx = find("CFX").unwrap();
        let qtc = find("QUANTUS").unwrap();
        let markets = vec![
            CoinMarket {
                id: "PRL".into(),
                coin_per_hash: 1e-14,
                price_btc: 2.5e-5,
                pool_fee_percent: 3.0,
            },
            CoinMarket {
                id: "CFX".into(),
                coin_per_hash: 6e-11,
                price_btc: 9e-5,
                pool_fee_percent: 1.0,
            },
        ];
        let mut h = HashMap::new();
        h.insert("PRL".to_string(), 3e9);
        h.insert("CFX".to_string(), 1e3);
        // Quantus has no measured hashrate and no market: never chosen on a guess.
        let (c, v) = best(&[prl, cfx, qtc], &h, &markets).unwrap();
        assert_eq!(c.id, "PRL");
        assert!((v - btc_per_day(3e9, &markets[0], prl)).abs() < 1e-18);
        assert!(best(&[qtc], &h, &markets).is_none());
    }

    #[test]
    fn one_answer_gives_every_exchange_rate() {
        let v = json!({"bitcoin": {"eur": 50_000.0, "usd": 60_000, "jpy": 9_000_000, "btc": 1.0},
            "litecoin": {"btc": 0.001, "eur": 50.0}});
        let b = BtcPrice::parse(&v).unwrap();
        assert_eq!(
            (b.get("USD"), b.get("JPY"), b.get("GBP")),
            (Some(60_000.0), Some(9_000_000.0), None)
        );
        assert_eq!(b.exchange("EUR", "JPY"), Some(180.0));
        assert_eq!(b.exchange("JPY", "JPY"), Some(1.0));
        assert_eq!(b.exchange("EUR", "GBP"), None, "never a made-up rate");
        assert_eq!(b.payouts.get("LTC"), Some(&0.001));
        assert_eq!(BtcPrice::new(1.0, 0.0).get("USD"), None);
        let demo = BtcPrice::demo().unwrap();
        assert!(CURRENCIES.iter().all(|c| demo.get(c).is_some()));
        for t in crate::wallet::UNMINEABLE_PAYOUTS {
            assert!(PAYOUT_COINS.iter().any(|p| p.0 == *t), "{t} has no price");
        }
    }

    #[test]
    fn money_never_hides_a_loss_or_a_cent() {
        for (v, c, want) in [
            (7.5, "EUR", "€7.50"),
            (-1234.5, "USD", "-$1,234.50"),
            (0.0, "USD", "$0.00"),
            (0.0042, "USD", "$0.0042"),
            (-0.0042, "USD", "-$0.0042"),
            (0.009, "EUR", "€0.01"),
            (1240.4, "JPY", "¥1,240"),
            (12.3, "PLN", "12.30 PLN"),
            (0.12, "JPY", "¥0.12"),
        ] {
            assert_eq!(money(v, c), want);
        }
    }

    #[test]
    fn a_card_that_cant_mine_a_coin_has_no_speed_on_it() {
        let t = bundled_gpu_table();
        assert!(estimate(&["AMD Radeon RX 580"], &t).is_empty());
        assert!(estimate_watts(&["AMD Radeon RX 580"], &t).is_empty());
        // One card without a draw: the sum would pass for complete.
        let mut half = t.clone();
        half.watts.remove("rtx 4070");
        assert!(estimate_watts(&["RTX 4070 Ti", "RTX 4070"], &half).is_empty());
    }
}
