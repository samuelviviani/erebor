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
use std::collections::HashMap;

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
    /// Kryptex account-mining endpoint (plain TCP, as documented by Kryptex).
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

    /// Kryptex pool slug ("qtc" for Quantus), as in the endpoint host.
    pub fn kryptex_slug(&self) -> &'static str {
        self.host.split('.').next().unwrap_or(self.host)
    }
}

/// unMineable plain-TCP stratum port (SSL: 4444/443), from unmineable.com/coins/BTC.
pub const UNMINEABLE_PORT: u16 = 3333;
/// unMineable fee without referral code. Not confirmed on an official page: estimate.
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

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BtcPrice {
    pub eur: f64,
    pub usd: f64,
}

/// Fetch market data for every catalog coin. Coins without complete data are left out
/// (their profitability is "not available", never guessed).
pub fn fetch_markets() -> Result<(Vec<CoinMarket>, Option<BtcPrice>), String> {
    let a = http_agent();
    let wtm = get_json(&a, "https://whattomine.com/coins.json")
        .map(|v| parse_wtm(&v))
        .unwrap_or_default();
    let gecko: Vec<&str> = COINS
        .iter()
        .filter_map(|c| match c.price {
            PriceSource::Gecko(id) => Some(id),
            PriceSource::Wtm(_) => None,
        })
        .collect();
    let cg = get_json(
        &a,
        &format!(
            "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,{}&vs_currencies=eur,usd,btc",
            gecko.join(",")
        ),
    )
    .ok();
    let num = |coin: &str, cur: &str| -> Option<f64> { cg.as_ref()?.get(coin)?.get(cur)?.as_f64() };
    let btc = match (num("bitcoin", "eur"), num("bitcoin", "usd")) {
        (Some(eur), Some(usd)) => Some(BtcPrice { eur, usd }),
        _ => None,
    };
    let mut out = Vec::new();
    for c in COINS {
        let slug = c.kryptex_slug();
        let Some((fee, kryptex_cph)) = get_json(
            &a,
            &format!("https://pool.kryptex.com/{slug}/api/v1/pool/stats"),
        )
        .ok()
        .and_then(|v| parse_kryptex_stats(&v)) else {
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

/// Expected hashrate (H/s) per GPU model and coin id, from WhatToMine's GPU pages
/// (`scripts/update-gpu-hashrates.mjs`). Bundled, and refreshed from the repository with
/// the market data so a new table needs no release.
pub type GpuTable = HashMap<String, HashMap<String, f64>>;
const GPU_TABLE_URL: &str =
    "https://raw.githubusercontent.com/samuelviviani/erebor/main/crates/erebor-core/gpu-hashrates.json";

fn parse_gpu_table(v: &serde_json::Value) -> Option<GpuTable> {
    serde_json::from_value(v.get("gpus")?.clone()).ok()
}

pub fn bundled_gpu_table() -> GpuTable {
    serde_json::from_str(include_str!("../gpu-hashrates.json"))
        .ok()
        .and_then(|v| parse_gpu_table(&v))
        .unwrap_or_default()
}

pub fn fetch_gpu_table() -> Option<GpuTable> {
    parse_gpu_table(&get_json(&http_agent(), GPU_TABLE_URL).ok()?)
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

/// Expected hashrate of this PC per coin id: the sum over its GPUs found in the table,
/// each matched to the most specific model ("rtx 4070 ti" over "rtx 4070").
pub fn estimate(gpu_names: &[&str], table: &GpuTable) -> HashMap<String, f64> {
    let mut out = HashMap::new();
    for name in gpu_names {
        let have = gpu_tokens(name);
        let best = table
            .iter()
            .filter(|(k, _)| !k.is_empty() && k.split(' ').all(|t| have.iter().any(|h| h == t)))
            .max_by_key(|(k, _)| k.split(' ').count());
        for (id, h) in best.map(|b| b.1).into_iter().flatten() {
            *out.entry(id.clone()).or_insert(0.0) += h;
        }
    }
    out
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
            assert!(c.host.ends_with(".kryptex.network"), "{}", c.id);
            assert!(crate::config::valid_host(c.host));
            assert!(crate::config::valid_host(c.unmineable_host));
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
        assert!(t.len() > 50);
        let e = estimate(&["NVIDIA GeForce RTX 4070 Ti"], &t);
        assert_eq!(e.get("CFX"), t["rtx 4070 ti"].get("CFX"));
        assert_ne!(t["rtx 4070 ti"].get("CFX"), t["rtx 4070"].get("CFX"));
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
        assert_eq!(two["CFX"], t["rx 7800 xt"]["CFX"] + t["rtx 4070 ti"]["CFX"]);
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
}
