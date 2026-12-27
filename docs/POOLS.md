# Pools

The main payout is a Kryptex ID (`krx…`: every coin credited in BTC to the Kryptex account), a
Bitcoin address or another one paid through unMineable. Each coin can also go to a wallet of its
own, on the pools in `pools::coin_pools`. Per-coin hosts and ports are in the coin catalog
(`crates/erebor-core/src/coins.rs`, from the pool.kryptex.com coin pages); the CPU pool
catalog is in `crates/erebor-core/src/pools.rs`. **Re-check every entry on the pool's website
before each release.**

| Id                | Host                                               | Port | TLS                        | Fee                               | API                                          | Notes                                                                                              |
| ----------------- | -------------------------------------------------- | ---- | -------------------------- | --------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| kryptex (default) | xmr.kryptex.network (XMR; other coins per catalog) | 7029 | no (TLS port undocumented) | 1% PPS+ for most coins (Pearl 3%) | see Payouts below                            | Login `krxID/worker`. Pool fees per coin are read from `pool.kryptex.com/<coin>/api/v1/pool/stats` |
| supportxmr        | pool.supportxmr.com                                | 443  | yes                        | 0.6%                              | nodejs-pool `https://www.supportxmr.com/api` | Monero address only (min payout 0.3 XMR)                                                           |

## nodejs-pool API

- `GET /network/stats` → `difficulty`, `value` (block reward, atomic units), `height`
- `GET /miner/{addr}/stats` → `amtDue`, `amtPaid` (atomic units), `hash`, `validShares`, `invalidShares`
- `GET /miner/{addr}/payments` → array of `ts`, `amount`, `txnHash`
- `GET /user/{addr}` → `payout_threshold` (atomic units)

Missing fields are tolerated and shown as "not available".

## Adding a pool

Add a `PoolInfo` with its documented fee, and an API adapter if it isn't nodejs-pool. Custom
pools work without an API: balance and payments are then checked on the pool's website.

## Payouts

Where earnings pile up, what the next payout needs and where Erebor reads the balance
(`crates/erebor-core/src/payouts.rs`). Checked on 2026-12-26 on the sources listed; a minimum the
API returns for the address wins over this table. Amounts change: re-check before each release.

| Provider                          | Minimum                                                      | Paid                     | Balance and payments                                                                        | Source                                                                                                               |
| --------------------------------- | ------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Kryptex account (`krx…`)          | 0.00025 BTC on-chain (Lightning 0.00001; others on the site) | when the user asks       | no public API (`403` for account IDs): the work its API measures, priced here               | [payouts](https://www.kryptex.com/en/articles/payouts-en)                                                            |
| Kryptex pool, own wallet          | per coin, from the API                                       | by itself                | `/miner/balance/{address}`, `/miner/payouts/{address}`                                      | [openapi.yaml](https://pool.kryptex.com/openapi.yaml)                                                                |
| unMineable (BTC, LTC, DOGE, USDT) | from the API: 0.00075 BTC, 0.00075 LTC, 30 DOGE, 1.5 USDT    | by itself, once a day    | `/address/{address}?coin=`, `/account/{uuid}/payments`                                      | [API reference](https://unmineable.s3.eu-west-2.amazonaws.com/apidocs.html), [BTC](https://unmineable.com/coins/BTC) |
| 2Miners                           | from the API (`config.minPayout`)                            | by itself                | `/accounts/{address}`                                                                       | [API docs](https://apidoc.2miners.com/)                                                                              |
| MoneroOcean, SupportXMR           | from the API (`payout_threshold`)                            | by itself                | nodejs-pool, below                                                                          | the pools' own API                                                                                                   |
| HeroMiners                        | from the API (`minPayoutEffective`)                          | by itself                | `/api/stats_address?address=` (not documented)                                              | the pool's page of the coin                                                                                          |
| WoolyPooly                        | published on the pool                                        | by itself                | `/api/{coin}-1/accounts/{address}` (not documented)                                         | the pool's page of the coin                                                                                          |
| P2Pool                            | none                                                         | straight from each block | payments from `p2pool.observer/api/payouts/{address}` (main, mini, nano), only if turned on |                                                                                                                      |

Decred and Qubitcoin are on neither Kryptex nor unMineable (`Coin::on_main_payout`): they go only
to an own wallet, with no Erebor share, on Suprnova (`dcr.suprnova.cc:9333`, minimum 0.001 DCR, no
API: calculated) and HeroMiners (`qubitcoin`, port 1195). Checked on 2026-12-27.

An endpoint that isn't documented is not used, but for HeroMiners and WoolyPooly, read since
2026-12-27: if their answer changes, the calculation stays and says it is one. Re-check both
before each release.

### What was really mined

Until the pool answers, the worth of the work is calculated (hashrate × network data). Then
`Engine::settle` corrects the samples to what came in, so every total, chart and export follows:
`Reading::earned` = balance + unconfirmed + under payment + paid, all time. On a wallet shared by
several computers each takes its part of the hashrate in the pool's worker list. Work from before
the first answer, and pools without an API, stay calculated.

A Kryptex account (`krx…`) keeps its balance private, but the workers endpoint answers for it.
Every half hour `Engine::set_measured` puts `avg_hashrate_30m`, which the pool takes from the
shares, in place of the miner's own hashrate: the scheme is PPS+, so work is what gets paid. The
rate stays ours. Checked on 2026-12-27 on busy PRL wallets: 0 to 4% above the day's real reward.

| Pool                    | Ever credited                                     | Workers                             |
| ----------------------- | ------------------------------------------------- | ----------------------------------- |
| Kryptex pool            | `total` + `/miner/payouts/{address}/stats` `paid` | `/api/v3/miner/workers/{address}`   |
| unMineable              | `/account/{uuid}/stats`: `balance` + `paid`       | `/account/{uuid}/workers`           |
| 2Miners                 | `stats`: `balance`, `immature`, `pending`, `paid` | `workers`, same answer              |
| MoneroOcean, SupportXMR | `amtDue` + `amtPaid`                              | `/miner/{address}/stats/allWorkers` |
| HeroMiners              | `stats`: `balance` + `paid`                       | `workers`, same answer              |
| WoolyPooly              | `stats`: `balance`, `immature_balance`, `paid`    | `workers`, same answer              |
| P2Pool                  | the payments, added up                            | none: one computer per address      |

## nodejs-pool API

- `GET /network/stats` → `difficulty`, `value` (block reward, atomic units), `height`
- `GET /miner/{addr}/stats` → `amtDue`, `amtPaid` (atomic units), `hash`, `validShares`, `invalidShares`
- `GET /miner/{addr}/payments` → array of `ts`, `amount`, `txnHash`
- `GET /user/{addr}` → `payout_threshold` (atomic units)

Missing fields are tolerated and shown as "not available".

## Adding a pool

Add a `PoolInfo` with its documented fee, and an API adapter if it isn't nodejs-pool. Custom
pools work without an API: balance and payments are then checked on the pool's website.

## unMineable

A Bitcoin address, or `LTC:…`, `DOGE:…`, `USDT:T…`, as the main payout goes through unMineable
(`BTC:<address>.<worker>`, TCP port 3333, hosts per algorithm in `coins.rs`): no account needed.
