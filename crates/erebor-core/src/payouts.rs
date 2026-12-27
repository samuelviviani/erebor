//! Where mined coins pile up before they are paid: the pool (or account) behind each
//! wallet, its minimum payout, and the balance it reports, read from the pools' own
//! documented public APIs (docs/POOLS.md). Only the public address is sent, to the pool
//! that already receives work for it. Where a pool has no such API nothing is guessed
//! here: the engine keeps an estimate of its own (`engine/payouts.rs`), called that.

use crate::coins::Coin;
use crate::config::{AppConfig, CoinPoolChoice};
use crate::wallet::{self, AddressKind};
use crate::{get_json, http_agent, pools};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Least BTC a Kryptex account can withdraw on-chain (kryptex.com/en/articles/payouts-en,
/// 2026-12-26). Lightning takes 0.00001; other currencies have their own.
pub const KRYPTEX_MIN_BTC: f64 = 0.00025;

/// The API a balance is read from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Api {
    /// No documented public balance: the pool's site (or account) has it.
    None,
    /// api.unminable.com/v4, the public API reference.
    Unmineable,
    /// pool.kryptex.com/{slug}/api/v1 (openapi.yaml); own wallets only, not Kryptex IDs.
    Kryptex(String),
    /// nodejs-pool, at this base.
    Nodejs(String),
    /// {pool}.2miners.com/api (apidoc.2miners.com), amounts in units of 1 / this.
    TwoMiners(String, f64),
    /// {coin}.herominers.com/api, amounts in units of 1 / this. Not documented.
    HeroMiners(String, f64),
    /// api.woolypooly.com/api/{slug}. Not documented.
    WoolyPooly(String),
    /// The P2Pool observers: payments only, nothing is held.
    P2Pool,
}

/// One place earnings are paid from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Route {
    /// "provider:currency:address": the same from every computer mining to it, so a shared
    /// balance is recognised and never counted twice.
    pub key: String,
    /// "kryptex", "unmineable", "2miners", "supportxmr", …; "custom" for any other pool.
    pub provider: String,
    pub name: String,
    pub currency: String,
    pub address: String,
    /// The coin mined to its own wallet; `None` when every coin is turned into `currency`.
    pub coin: Option<String>,
    /// Published minimum; the account's own, when the API gives it, wins.
    pub threshold: Option<f64>,
    /// Paid when the person asks for it, not by itself at the threshold.
    pub manual: bool,
    /// The balance on the pool's site.
    pub url: Option<String>,
    pub api: Api,
}

impl Route {
    fn new(provider: &str, name: &str, currency: &str, address: &str) -> Self {
        // Kryptex IDs, bech32 and cfx: addresses are the same in any case.
        let low = address.to_ascii_lowercase();
        let any_case = ["krx", "bc1", "ltc1", "cfx:"]
            .iter()
            .any(|p| low.starts_with(p));
        let same = if any_case { low.as_str() } else { address };
        Self {
            key: format!("{provider}:{currency}:{same}"),
            provider: provider.into(),
            name: name.into(),
            currency: currency.into(),
            address: address.into(),
            coin: None,
            threshold: None,
            manual: false,
            url: None,
            api: Api::None,
        }
    }
}

/// Where the main payout is held; `None` without one.
pub fn main_route(c: &AppConfig) -> Option<Route> {
    let wallet = c.wallet.trim();
    if wallet.is_empty() && c.demo_mode {
        return Some(kryptex_account("krxDEMO"));
    }
    match wallet::payout_kind(wallet)? {
        AddressKind::Kryptex => Some(kryptex_account(wallet)),
        AddressKind::Bitcoin => Some(unmineable("BTC", wallet)),
        AddressKind::Converted => {
            let (ticker, address) = wallet.split_once(':')?;
            Some(unmineable(&ticker.to_ascii_uppercase(), address))
        }
        _ => {
            let xmr = crate::coins::find("XMR")?;
            let id = match pools::find(&c.pool.id) {
                Some(p) => p.id,
                None if pools::is_kryptex_host(&c.pool.host) => "kryptex",
                None => "custom",
            };
            Some(pool_route(xmr, wallet, id, &c.pool.host))
        }
    }
}

fn kryptex_account(id: &str) -> Route {
    Route {
        threshold: Some(KRYPTEX_MIN_BTC),
        manual: true,
        url: Some("https://www.kryptex.com/login".into()),
        ..Route::new("kryptex", "Kryptex", "BTC", id)
    }
}

fn unmineable(ticker: &str, address: &str) -> Route {
    Route {
        url: Some(format!(
            "https://unmineable.com/coins/{ticker}/address/{address}"
        )),
        api: Api::Unmineable,
        ..Route::new("unmineable", "unMineable", ticker, address)
    }
}

/// Where a coin mined to its own wallet is held. P2Pool pays each block straight to the
/// wallet and holds nothing: `None`, unless its payments may be read (`observer`).
pub fn coin_route(
    coin: &Coin,
    address: &str,
    choice: &CoinPoolChoice,
    backup: bool,
) -> Option<Route> {
    let id = if backup && !choice.backup.is_empty() {
        choice.backup.as_str()
    } else {
        choice.pool.as_str()
    };
    let listed = pools::coin_pools(coin);
    let first = listed.first().map_or("kryptex", |p| p.pool);
    let id = if id.is_empty() { first } else { id };
    if id != "p2pool" {
        return Some(pool_route(coin, address, id, &choice.host));
    }
    choice.observer.then(|| Route {
        coin: Some(coin.id.into()),
        api: Api::P2Pool,
        ..Route::new(id, "P2Pool", coin.id, address)
    })
}

fn pool_route(coin: &Coin, address: &str, id: &str, host: &str) -> Route {
    let listed = pools::coin_pools(coin).into_iter().find(|p| p.pool == id);
    let main = pools::find(id);
    let name = listed
        .as_ref()
        .map(|p| p.name)
        .or(main.map(|p| p.name))
        .unwrap_or(host);
    let mut r = Route::new(
        if name == host { "custom" } else { id },
        name,
        coin.id,
        address,
    );
    r.coin = Some(coin.id.into());
    if r.provider == "custom" {
        r.key = format!("custom:{host}:{}:{address}", coin.id);
        return r;
    }
    r.threshold = listed.as_ref().and_then(|p| p.min_payout);
    r.url = listed
        .and_then(|p| p.balance_url)
        .map(|u| u.replace("{a}", address))
        .or(main.map(|p| p.website.into()));
    r.api = match (id, coin.id) {
        ("kryptex", _) => Api::Kryptex(coin.kryptex_slug().into()),
        // Base units per coin, from 2Miners' documentation.
        ("2miners", "PRL") => Api::TwoMiners("prl".into(), 1e8),
        ("2miners", "QUANTUS") => Api::TwoMiners("qtc".into(), 1e12),
        ("moneroocean", _) => Api::Nodejs("https://api.moneroocean.stream".into()),
        ("supportxmr", _) => Api::Nodejs(main.map(|p| p.api_base.to_string()).unwrap_or_default()),
        // Undocumented, checked on 2026-12-27: if they change, the calculation stays.
        ("herominers", "PRL") => Api::HeroMiners("pearl".into(), 1e8),
        ("herominers", "CFX") => Api::HeroMiners("conflux".into(), 1e18),
        ("herominers", "QUBITCOIN") => Api::HeroMiners("qubitcoin".into(), 1e8),
        ("woolypooly", "PRL") => Api::WoolyPooly("prl-1".into()),
        ("woolypooly", "CFX") => Api::WoolyPooly("cfx-1".into()),
        _ => Api::None,
    };
    r
}

/// A payment the pool says it sent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub ts: i64,
    pub amount: f64,
    pub tx: Option<String>,
}

/// What the pool says about an address. Unknown stays unknown.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Reading {
    pub at: i64,
    /// Counts towards the next payout.
    pub balance: f64,
    /// Mined, not confirmed yet: not in `balance`.
    pub unconfirmed: Option<f64>,
    pub threshold: Option<f64>,
    pub payments: Vec<Payment>,
    /// Everything the pool ever credited to the address: held, not confirmed yet and paid.
    /// It only grows, but for the moment a payment is on its way.
    pub earned: Option<f64>,
    /// Hashrate the pool sees now: this computer's worker, and every worker of the address.
    pub work: Option<(f64, f64)>,
}

/// Payments kept of what a pool lists.
const PAYMENTS: usize = 10;

fn num(v: &Value, k: &str) -> Option<f64> {
    let x = v.get(k)?;
    x.as_f64()
        .or_else(|| x.as_str()?.parse().ok())
        .filter(|n| n.is_finite() && *n >= 0.0)
}

fn payments(list: &Value, f: impl Fn(&Value) -> Option<Payment>) -> Vec<Payment> {
    let mut out: Vec<Payment> = list
        .as_array()
        .map(|l| l.iter().filter_map(f).collect())
        .unwrap_or_default();
    out.sort_by_key(|p| std::cmp::Reverse(p.ts));
    out.truncate(PAYMENTS);
    out
}

/// Seconds, whichever of seconds and milliseconds the pool uses.
fn secs(ts: i64) -> i64 {
    if ts > 100_000_000_000 {
        ts / 1000
    } else {
        ts
    }
}

fn payment(v: &Value, ts: &str, amount: &str, unit: f64, tx: &str) -> Option<Payment> {
    Some(Payment {
        // Kryptex sends the date as a string.
        ts: secs(
            v.get(ts)
                .and_then(|t| t.as_i64().or_else(|| t.as_str()?.parse().ok()))?,
        ),
        amount: num(v, amount)? / unit,
        tx: v.get(tx).and_then(Value::as_str).map(String::from),
    })
}

/// This computer's part of the hashrate, and all of it. Pools drop some characters and the
/// case of a worker's name: compared without them.
fn work(list: impl Iterator<Item = (String, f64)>, worker: &str) -> Option<(f64, f64)> {
    let plain = |s: &str| -> String {
        s.chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_lowercase())
            .collect()
    };
    let me = plain(worker);
    Some(list.fold((0.0, 0.0), |(own, all), (name, h)| {
        (own + if plain(&name) == me { h } else { 0.0 }, all + h)
    }))
}

fn unmineable_work(v: &Value, worker: &str) -> Option<(f64, f64)> {
    let mut busy = v.get("data")?.as_object()?.values().filter_map(|algo| {
        let on: Vec<(String, f64)> = algo["workers"]
            .as_array()?
            .iter()
            .filter(|w| w["online"] == true)
            .filter_map(|w| Some((w["name"].as_str()?.to_string(), num(w, "chr")?)))
            .collect();
        (!on.is_empty()).then_some(on)
    });
    let first = busy.next().unwrap_or_default();
    // Hashrates of two algorithms can't be compared: unknown, not guessed.
    busy.next()
        .is_none()
        .then(|| work(first.into_iter(), worker))
        .flatten()
}

fn kryptex_work(v: &Value, worker: &str) -> Option<(f64, f64)> {
    let list = v.get("results")?.as_array()?.iter();
    work(
        list.filter_map(|w| {
            Some((
                w["worker"].as_str()?.to_string(),
                num(w, "avg_hashrate_30m")?,
            ))
        }),
        worker,
    )
}

/// Workers by name (nodejs-pool, 2Miners).
fn named_work(v: &Value, hash: &str, worker: &str) -> Option<(f64, f64)> {
    let list = v.as_object()?.iter().filter(|(k, _)| *k != "global");
    work(
        list.filter_map(|(k, w)| Some((k.clone(), num(w, hash)?))),
        worker,
    )
}

fn unmineable_reading(v: &Value, paid: &Value, stats: &Value) -> Option<Reading> {
    let d = v.get("data")?;
    let s = &stats["data"];
    Some(Reading {
        earned: num(s, "balance").zip(num(s, "paid")).map(|(b, p)| b + p),
        balance: num(d, "balance")?,
        threshold: num(d, "payment_threshold").filter(|t| *t > 0.0),
        payments: payments(&paid["data"]["list"], |p| {
            (p["status"] == "success")
                .then(|| payment(p, "timestamp", "amount", 1.0, "tx"))
                .flatten()
        }),
        ..Default::default()
    })
}

fn kryptex_reading(v: &Value, paid: &Value, stats: &Value) -> Option<Reading> {
    Some(Reading {
        earned: num(v, "total").zip(num(stats, "paid")).map(|(t, p)| t + p),
        balance: num(v, "confirmed")?,
        unconfirmed: num(v, "unconfirmed"),
        // Zero for an address it has not seen yet.
        threshold: num(v, "threshold").filter(|t| *t > 0.0),
        // A payment without a transaction has not left yet.
        payments: payments(&paid["results"], |p| {
            payment(p, "date", "received", 1.0, "txid")
                .filter(|p| p.tx.as_deref().is_some_and(|t| !t.is_empty()))
        }),
        ..Default::default()
    })
}

fn nodejs_reading(stats: &Value, user: &Value, paid: &Value) -> Option<Reading> {
    const UNIT: f64 = 1e12;
    // SupportXMR wraps the settings in `msg`, MoneroOcean doesn't.
    let settings = user.get("msg").unwrap_or(user);
    Some(Reading {
        balance: num(stats, "amtDue")? / UNIT,
        earned: num(stats, "amtDue")
            .zip(num(stats, "amtPaid"))
            .map(|(due, paid)| (due + paid) / UNIT),
        threshold: num(settings, "payout_threshold")
            .map(|t| t / UNIT)
            .filter(|t| *t > 0.0),
        payments: payments(paid, |p| payment(p, "ts", "amount", UNIT, "txnHash")),
        ..Default::default()
    })
}

fn two_miners_reading(v: &Value, unit: f64) -> Option<Reading> {
    let s = v.get("stats").filter(|s| s.is_object())?;
    // Documented: what has no value yet is left out.
    let sum = |keys: &[&str]| keys.iter().filter_map(|k| num(s, k)).sum::<f64>() / unit;
    Some(Reading {
        balance: sum(&["balance"]),
        earned: Some(sum(&["balance", "immature", "pending", "paid"])),
        unconfirmed: num(s, "immature").map(|i| i / unit),
        threshold: num(&v["config"], "minPayout")
            .map(|t| t / unit)
            .filter(|t| *t > 0.0),
        payments: payments(&v["payments"], |p| {
            payment(p, "timestamp", "amount", unit, "tx")
        }),
        ..Default::default()
    })
}

fn hero_reading(v: &Value, unit: f64) -> Option<Reading> {
    let s = v.get("stats")?;
    // What has no value yet is left out, but a known address always has its first share.
    s.get("lastShare").or(s.get("balance"))?;
    let of = |k: &str| num(s, k).unwrap_or(0.0) / unit;
    // Alternating "tx:amount:fee…" and time.
    let list = v["payments"].as_array().map_or(&[][..], |l| l.as_slice());
    let mut payments: Vec<Payment> = list
        .as_chunks::<2>()
        .0
        .iter()
        .filter_map(|[paid, ts]| {
            let mut f = paid.as_str()?.split(':');
            Some(Payment {
                tx: f.next().map(String::from),
                amount: f.next()?.parse::<f64>().ok()? / unit,
                ts: secs(ts.as_str()?.parse().ok()?),
            })
        })
        .collect();
    payments.sort_by_key(|p| std::cmp::Reverse(p.ts));
    payments.truncate(PAYMENTS);
    Some(Reading {
        balance: of("balance"),
        earned: Some(of("balance") + of("paid")),
        threshold: num(s, "minPayoutEffective")
            .map(|t| t / unit)
            .filter(|t| *t > 0.0),
        payments,
        ..Default::default()
    })
}

fn wooly_reading(v: &Value) -> Option<Reading> {
    let s = v.get("stats")?;
    let (balance, waiting) = (num(s, "balance")?, num(s, "immature_balance"));
    Some(Reading {
        balance,
        unconfirmed: waiting,
        earned: num(s, "paid").map(|p| p + balance + waiting.unwrap_or(0.0)),
        payments: payments(&v["payments"], |p| {
            payment(p, "timestamp", "amount", 1.0, "tx")
        }),
        ..Default::default()
    })
}

/// Workers in a list, by the names of their fields.
fn listed_work(v: &Value, name: &str, hash: &str, worker: &str) -> Option<(f64, f64)> {
    let list = v.as_array()?.iter();
    work(
        list.filter_map(|w| Some((w[name].as_str()?.to_string(), num(w, hash)?))),
        worker,
    )
}

/// P2Pool's three sidechains: an address mines on one, and is unknown (404) to the others.
/// ponytail: the last 100 payments of each; more than that between two looks are missed.
fn p2pool_reading(
    get: impl Fn(String) -> Result<Value, String>,
    a: &str,
) -> Result<Reading, String> {
    let mut paid = Vec::new();
    for host in ["", "mini.", "nano."] {
        match get(format!(
            "https://{host}p2pool.observer/api/payouts/{a}?search_limit=100"
        )) {
            Ok(v) => {
                paid.extend(v.as_array().into_iter().flatten().filter_map(|p| {
                    payment(p, "timestamp", "coinbase_reward", 1e12, "coinbase_id")
                }))
            }
            Err(e) if e.contains("status code 404") => {}
            Err(e) => return Err(e),
        }
    }
    paid.sort_by_key(|p| std::cmp::Reverse(p.ts));
    Ok(Reading {
        payments: paid,
        ..Default::default()
    })
}

/// Ask the pool; `worker` is this computer's name there. Blocking: never under the engine lock.
pub fn fetch(r: &Route, worker: &str) -> Result<Reading, String> {
    // Validated when it was saved; it still ends up in a URL.
    let a = r.address.as_str();
    if a.is_empty()
        || !a
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".:".contains(&b))
    {
        return Err("bad_address".into());
    }
    let agent = http_agent();
    let get = |url: String| get_json(&agent, &url);
    // The history and the settings are extras: without them the balance still stands.
    let extra = |url: String| get_json(&agent, &url).unwrap_or(Value::Null);
    let reading = match &r.api {
        Api::None => return Err("no_pool_api".into()),
        Api::Unmineable => {
            const API: &str = "https://api.unminable.com/v4";
            let v = get(format!("{API}/address/{a}?coin={}", r.currency))?;
            let id = v["data"]["uuid"].as_str().unwrap_or_default();
            let id_ok = !id.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
            let of = |what: &str| match id_ok {
                true => extra(format!("{API}/account/{id}/{what}")),
                false => Value::Null,
            };
            unmineable_reading(&v, &of("payments"), &of("stats")).map(|r| Reading {
                work: unmineable_work(&of("workers"), worker),
                ..r
            })
        }
        Api::Kryptex(slug) => {
            let base = format!("https://pool.kryptex.com/{slug}/api/v1/miner");
            let v = get(format!("{base}/balance/{a}"))?;
            let workers = format!("https://pool.kryptex.com/{slug}/api/v3/miner/workers/{a}");
            kryptex_reading(
                &v,
                &extra(format!("{base}/payouts/{a}")),
                &extra(format!("{base}/payouts/{a}/stats")),
            )
            .map(|r| Reading {
                work: kryptex_work(&extra(workers), worker),
                ..r
            })
        }
        Api::Nodejs(base) => {
            let v = get(format!("{base}/miner/{a}/stats"))?;
            nodejs_reading(
                &v,
                &extra(format!("{base}/user/{a}")),
                &extra(format!("{base}/miner/{a}/payments")),
            )
            .map(|r| Reading {
                work: named_work(
                    &extra(format!("{base}/miner/{a}/stats/allWorkers")),
                    "hash",
                    worker,
                ),
                ..r
            })
        }
        Api::HeroMiners(sub, unit) => {
            let v = get(format!(
                "https://{sub}.herominers.com/api/stats_address?longpoll=false&address={a}"
            ))?;
            hero_reading(&v, *unit).map(|r| Reading {
                work: listed_work(&v["workers"], "name", "hashrate", worker),
                ..r
            })
        }
        Api::WoolyPooly(slug) => {
            let v = get(format!(
                "https://api.woolypooly.com/api/{slug}/accounts/{a}"
            ))?;
            wooly_reading(&v).map(|r| Reading {
                work: listed_work(&v["workers"], "worker", "hr", worker),
                ..r
            })
        }
        Api::P2Pool => Some(p2pool_reading(get, a)?),
        Api::TwoMiners(pool, unit) => {
            let v = get(format!("https://{pool}.2miners.com/api/accounts/{a}"))?;
            two_miners_reading(&v, *unit).map(|r| Reading {
                work: named_work(&v["workers"], "hr", worker),
                ..r
            })
        }
    };
    let mut reading = reading.ok_or("unexpected balance format")?;
    reading.at = crate::now_unix();
    Ok(reading)
}

/// Hashrate Kryptex measured from this computer's shares over the last half hour. It answers
/// for an account (`krx…`) too, whose balance is private.
pub fn fetch_measured(coin: &Coin, account: &str, worker: &str) -> Result<f64, String> {
    if !wallet::is_kryptex_id(account) {
        return Err("bad_address".into());
    }
    let slug = coin.kryptex_slug();
    let url = format!("https://pool.kryptex.com/{slug}/api/v3/miner/workers/{account}");
    kryptex_work(&get_json(&http_agent(), &url)?, worker)
        .map(|w| w.0)
        .ok_or_else(|| "unexpected workers format".into())
}

/// How far `amount` is from `threshold`, and the days left at `per_day`. Electricity has no
/// part in it: it never leaves the pool's balance.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Not capped: over 100 the payout is due.
    pub percent: f64,
    pub remaining: f64,
    /// `None` while nothing comes in.
    pub eta_days: Option<f64>,
}

pub fn progress(amount: f64, threshold: Option<f64>, per_day: Option<f64>) -> Option<Progress> {
    let t = threshold.filter(|t| *t > 0.0)?;
    let remaining = (t - amount).max(0.0);
    Some(Progress {
        percent: amount / t * 100.0,
        remaining,
        eta_days: if remaining == 0.0 {
            Some(0.0)
        } else {
            per_day.filter(|d| *d > 0.0).map(|d| remaining / d)
        },
    })
}

/// What comes in a day, from the balances the pool reported: whoever mines to the address,
/// Erebor or not. A payout empties the balance: only what came in counts. `None` before a
/// day of readings.
pub fn daily_income(history: &[(i64, f64)]) -> Option<f64> {
    let days = (history.last()?.0 - history.first()?.0) as f64 / 86_400.0;
    let came_in: f64 = history.windows(2).map(|w| (w[1].1 - w[0].1).max(0.0)).sum();
    (days >= 1.0).then(|| came_in / days)
}

/// "0.00025", "12.4": a coin amount without empty decimals.
pub fn coin_amount(v: f64) -> String {
    let s = format!("{v:.8}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const BTC: &str = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

    #[test]
    fn a_wallet_leads_to_who_holds_its_balance() {
        let cfg = |w: &str| AppConfig {
            wallet: w.into(),
            ..Default::default()
        };
        assert_eq!(main_route(&cfg("")), None);
        let k = main_route(&cfg("krxABC123")).unwrap();
        assert_eq!(
            (k.key.as_str(), k.threshold, k.manual, &k.api),
            (
                "kryptex:BTC:krxabc123",
                Some(KRYPTEX_MIN_BTC),
                true,
                &Api::None
            )
        );
        let u = main_route(&cfg(BTC)).unwrap();
        assert_eq!((u.currency.as_str(), &u.api), ("BTC", &Api::Unmineable));
        let d = main_route(&cfg("DOGE:DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L")).unwrap();
        assert_eq!(d.currency, "DOGE");
        assert_ne!(u.key, d.key);

        let prl = crate::coins::find("PRL").unwrap();
        let on = |pool: &str| CoinPoolChoice {
            pool: pool.into(),
            host: "my.pool.example".into(),
            ..Default::default()
        };
        let a = coin_route(prl, "prl1abc", &on(""), false).unwrap();
        assert_eq!(a.api, Api::Kryptex("prl".into()));
        let b = coin_route(prl, "prl1abc", &on("2miners"), false).unwrap();
        assert_eq!(b.api, Api::TwoMiners("prl".into(), 1e8));
        assert_ne!(a.key, b.key, "another pool, another balance");
        let h = coin_route(prl, "prl1abc", &on("herominers"), false).unwrap();
        assert_eq!(h.api, Api::HeroMiners("pearl".into(), 1e8));
        assert_eq!(h.threshold, Some(1.0));
        let c = coin_route(prl, "prl1abc", &on("custom"), false).unwrap();
        assert_eq!((c.name.as_str(), c.threshold), ("my.pool.example", None));
        let xmr = crate::coins::find("XMR").unwrap();
        assert_eq!(coin_route(xmr, "4abc", &on("p2pool"), false), None);
        let seen = CoinPoolChoice {
            observer: true,
            ..on("p2pool")
        };
        let p = coin_route(xmr, "4abc", &seen, false).unwrap();
        assert_eq!((p.api, p.threshold), (Api::P2Pool, None));
    }

    #[test]
    fn reads_what_each_pool_answers() {
        let v = json!({"data": {"balance": "0.0005", "payment_threshold": "0.00075"}});
        let paid = json!({"data": {"list": [
            {"tx": null, "amount": "1", "timestamp": 1610035918000i64, "status": "pending"},
            {"tx": "ab", "amount": "0.0008", "timestamp": 1610035918000i64, "status": "success"}]}});
        let r = unmineable_reading(
            &v,
            &paid,
            &json!({"data": {"balance": "0.0005", "paid": "0.0008"}}),
        )
        .unwrap();
        assert_eq!((r.balance, r.threshold), (0.0005, Some(0.00075)));
        assert_eq!(r.payments.len(), 1, "only what was really sent");
        assert!((r.earned.unwrap() - 0.0013).abs() < 1e-12);
        assert_eq!(r.payments[0].ts, 1_610_035_918);

        let v = json!({"total": 0.5, "confirmed": 0.4, "unconfirmed": 0.1, "threshold": 0.0});
        let paid = json!({"results": [{"date": "1798373369", "received": 2.0, "txid": "2a"}]});
        let r = kryptex_reading(&v, &paid, &json!({"paid": 2.0})).unwrap();
        assert_eq!((r.payments[0].ts, r.earned), (1_798_373_369, Some(2.5)));
        assert_eq!(
            (r.balance, r.unconfirmed, r.threshold),
            (0.4, Some(0.1), None),
            "an unset threshold is unknown, not zero"
        );

        let r = nodejs_reading(
            &json!({"amtDue": 50_000_000_000u64, "amtPaid": 1e12}),
            &json!({"msg": {"payout_threshold": 100_000_000_000u64}}),
            &json!([{"ts": 1_700_000_000_000i64, "amount": 1e12, "txnHash": "ff"}]),
        )
        .unwrap();
        assert_eq!((r.balance, r.threshold), (0.05, Some(0.1)));
        assert_eq!(r.earned, Some(1.05));
        assert_eq!(r.payments[0].amount, 1.0);

        let v = json!({"config": {"minPayout": 2_500_000_000u64}, "payments": null,
            "stats": {"balance": 2_613_907_438u64, "immature": 0}});
        let r = two_miners_reading(&v, 1e8).unwrap();
        assert!((r.balance - 26.13907438).abs() < 1e-9);
        assert_eq!(r.threshold, Some(25.0));

        // An answer without the balance is an error, never a balance of zero.
        assert_eq!(
            unmineable_reading(&json!({"success": false}), &Value::Null, &Value::Null),
            None
        );
        assert_eq!(
            kryptex_reading(&json!({"detail": "no"}), &Value::Null, &Value::Null),
            None
        );
        assert_eq!(two_miners_reading(&json!({}), 1e8), None);
        // An address the pool has only just met: zero, said by leaving it out.
        let new = two_miners_reading(&json!({"stats": {"lastShare": 1}}), 1e8).unwrap();
        assert_eq!((new.balance, new.earned), (0.0, Some(0.0)));
    }

    #[test]
    fn reads_the_pools_that_document_nothing() {
        let v = json!({"stats": {"balance": "69161887", "paid": "192770327245",
            "minPayoutEffective": "100000000", "lastShare": "1"},
            "payments": ["547f:202101148:252852", "1798377345", "70b7:160663682:1", "1798370290"],
            "workers": [{"name": "pc", "hashrate": 5}, {"name": "b", "hashrate": 15}]});
        let r = hero_reading(&v, 1e8).unwrap();
        assert!((r.earned.unwrap() - 1928.39489132).abs() < 1e-9);
        assert_eq!((r.threshold, r.payments.len()), (Some(1.0), 2));
        assert_eq!(r.payments[0].amount, 2.02101148);
        let share = listed_work(&v["workers"], "name", "hashrate", "PC");
        assert_eq!(share, Some((5.0, 20.0)));
        assert_eq!(
            hero_reading(&json!({"error": "Invalid address"}), 1e8),
            None
        );

        let v = json!({"stats": {"balance": 17.0, "immature_balance": 0.5, "paid": 100.0},
            "payments": [{"amount": 50.0, "timestamp": 1798369773, "tx": "0x9"}]});
        let r = wooly_reading(&v).unwrap();
        assert_eq!((r.balance, r.earned), (17.0, Some(117.5)));
        assert_eq!(r.payments[0].amount, 50.0);

        let paid = |url: String| match url.contains("mini.") {
            true => Ok(json!([{"timestamp": 9, "coinbase_reward": 875566285, "coinbase_id": "c"}])),
            false => Err(format!("{url}: status code 404")),
        };
        let r = p2pool_reading(paid, "4abc").unwrap();
        assert_eq!(
            (r.payments.len(), r.payments[0].amount),
            (1, 0.000875566285)
        );
        assert!(p2pool_reading(|_| Err("timeout".into()), "4abc").is_err());
    }

    #[test]
    fn tells_this_computer_from_the_others_of_the_wallet() {
        let v = json!({"results": [
            {"worker": "GamingPC", "avg_hashrate_30m": "300.5"},
            {"worker": "other", "avg_hashrate_30m": "100"}]});
        assert_eq!(kryptex_work(&v, "gaming-pc"), Some((300.5, 400.5)));
        assert_eq!(kryptex_work(&Value::Null, "a"), None, "no answer, no share");
        let v = json!({"global": {"hash": 5}, "a": {"hash": 2}, "b": {"hash": 3}});
        assert_eq!(named_work(&v, "hash", "a"), Some((2.0, 5.0)));
        let w = |name: &str| json!({"workers": [{"online": true, "name": name, "chr": 10}]});
        let one = json!({"data": {"ethash": {"workers": []}, "octopus": w("a")}});
        assert_eq!(unmineable_work(&one, "a"), Some((10.0, 10.0)));
        let two = json!({"data": {"randomx": w("b"), "octopus": w("a")}});
        assert_eq!(
            unmineable_work(&two, "a"),
            None,
            "hashes that don't compare"
        );
    }

    #[test]
    fn progress_and_time_left() {
        let p = progress(18_420.0, Some(25_000.0), Some(2_200.0)).unwrap();
        assert!((p.percent - 73.68).abs() < 1e-9);
        assert_eq!(p.remaining, 6_580.0);
        assert!((p.eta_days.unwrap() - 2.99).abs() < 0.01);
        assert_eq!(progress(1.0, Some(2.0), Some(0.0)).unwrap().eta_days, None);
        assert_eq!(progress(1.0, None, Some(1.0)), None, "no minimum, no bar");
        let over = progress(3.0, Some(2.0), None).unwrap();
        assert_eq!(
            (over.percent, over.remaining, over.eta_days),
            (150.0, 0.0, Some(0.0))
        );
    }

    #[test]
    fn income_ignores_payouts() {
        let d = 86_400;
        // +2, +2, paid (down to 1), +2: six came in over three days (what came in between
        // the last reading and the payout is lost: a cautious figure).
        let h = [
            (0, 1.0),
            (d, 3.0),
            (2 * d, 5.0),
            (2 * d + 9, 1.0),
            (3 * d, 3.0),
        ];
        assert_eq!(daily_income(&h), Some(2.0));
        assert_eq!(daily_income(&h[..1]), None);
        assert_eq!(
            daily_income(&[(0, 1.0), (d / 2, 2.0)]),
            None,
            "half a day says little"
        );
    }
}
