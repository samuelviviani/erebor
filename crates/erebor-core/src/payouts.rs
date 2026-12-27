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

/// Where a coin mined to its own wallet is held; `None` on P2Pool, which pays each block
/// straight to the wallet and holds nothing.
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
    let id = if id.is_empty() { "kryptex" } else { id };
    (id != "p2pool").then(|| pool_route(coin, address, id, &choice.host))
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
        // HeroMiners and WoolyPooly answer about an address too, but document no API.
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
        ts: secs(v.get(ts)?.as_i64()?),
        amount: num(v, amount)? / unit,
        tx: v.get(tx).and_then(Value::as_str).map(String::from),
    })
}

fn unmineable_reading(v: &Value, paid: &Value) -> Option<Reading> {
    let d = v.get("data")?;
    Some(Reading {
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

fn kryptex_reading(v: &Value, paid: &Value) -> Option<Reading> {
    Some(Reading {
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
        threshold: num(settings, "payout_threshold")
            .map(|t| t / UNIT)
            .filter(|t| *t > 0.0),
        payments: payments(paid, |p| payment(p, "ts", "amount", UNIT, "txnHash")),
        ..Default::default()
    })
}

fn two_miners_reading(v: &Value, unit: f64) -> Option<Reading> {
    let s = v.get("stats")?;
    Some(Reading {
        balance: num(s, "balance")? / unit,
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

/// Ask the pool. Blocking: never under the engine lock.
pub fn fetch(r: &Route) -> Result<Reading, String> {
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
            let paid = if id_ok {
                extra(format!("{API}/account/{id}/payments"))
            } else {
                Value::Null
            };
            unmineable_reading(&v, &paid)
        }
        Api::Kryptex(slug) => {
            let base = format!("https://pool.kryptex.com/{slug}/api/v1/miner");
            let v = get(format!("{base}/balance/{a}"))?;
            kryptex_reading(&v, &extra(format!("{base}/payouts/{a}")))
        }
        Api::Nodejs(base) => {
            let v = get(format!("{base}/miner/{a}/stats"))?;
            nodejs_reading(
                &v,
                &extra(format!("{base}/user/{a}")),
                &extra(format!("{base}/miner/{a}/payments")),
            )
        }
        Api::TwoMiners(pool, unit) => two_miners_reading(
            &get(format!("https://{pool}.2miners.com/api/accounts/{a}"))?,
            *unit,
        ),
    };
    let mut reading = reading.ok_or("unexpected balance format")?;
    reading.at = crate::now_unix();
    Ok(reading)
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
        assert_eq!((h.api, h.threshold), (Api::None, Some(1.0)));
        let c = coin_route(prl, "prl1abc", &on("custom"), false).unwrap();
        assert_eq!((c.name.as_str(), c.threshold), ("my.pool.example", None));
        let xmr = crate::coins::find("XMR").unwrap();
        assert_eq!(coin_route(xmr, "4abc", &on("p2pool"), false), None);
    }

    #[test]
    fn reads_what_each_pool_answers() {
        let v = json!({"data": {"balance": "0.0005", "payment_threshold": "0.00075"}});
        let paid = json!({"data": {"list": [
            {"tx": null, "amount": "1", "timestamp": 1610035918000i64, "status": "pending"},
            {"tx": "ab", "amount": "0.0008", "timestamp": 1610035918000i64, "status": "success"}]}});
        let r = unmineable_reading(&v, &paid).unwrap();
        assert_eq!((r.balance, r.threshold), (0.0005, Some(0.00075)));
        assert_eq!(r.payments.len(), 1, "only what was really sent");
        assert_eq!(r.payments[0].ts, 1_610_035_918);

        let v = json!({"total": 0.5, "confirmed": 0.4, "unconfirmed": 0.1, "threshold": 0.0});
        let r = kryptex_reading(&v, &Value::Null).unwrap();
        assert_eq!(
            (r.balance, r.unconfirmed, r.threshold),
            (0.4, Some(0.1), None),
            "an unset threshold is unknown, not zero"
        );

        let r = nodejs_reading(
            &json!({"amtDue": 50_000_000_000u64}),
            &json!({"msg": {"payout_threshold": 100_000_000_000u64}}),
            &json!([{"ts": 1_700_000_000_000i64, "amount": 1e12, "txnHash": "ff"}]),
        )
        .unwrap();
        assert_eq!((r.balance, r.threshold), (0.05, Some(0.1)));
        assert_eq!(r.payments[0].amount, 1.0);

        let v = json!({"config": {"minPayout": 2_500_000_000u64}, "payments": null,
            "stats": {"balance": 2_613_907_438u64, "immature": 0}});
        let r = two_miners_reading(&v, 1e8).unwrap();
        assert!((r.balance - 26.13907438).abs() < 1e-9);
        assert_eq!(r.threshold, Some(25.0));

        // An answer without the balance is an error, never a balance of zero.
        assert_eq!(
            unmineable_reading(&json!({"success": false}), &Value::Null),
            None
        );
        assert_eq!(
            kryptex_reading(&json!({"detail": "no"}), &Value::Null),
            None
        );
        assert_eq!(two_miners_reading(&json!({}), 1e8), None);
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
