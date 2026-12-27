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

| Provider                          | Minimum                                                      | Paid                     | Balance and payments                                                  | Source                                                                                                               |
| --------------------------------- | ------------------------------------------------------------ | ------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Kryptex account (`krx…`)          | 0.00025 BTC on-chain (Lightning 0.00001; others on the site) | when the user asks       | no public API (`403` for account IDs): local estimate + typed balance | [payouts](https://www.kryptex.com/en/articles/payouts-en)                                                            |
| Kryptex pool, own wallet          | per coin, from the API                                       | by itself                | `/miner/balance/{address}`, `/miner/payouts/{address}`                | [openapi.yaml](https://pool.kryptex.com/openapi.yaml)                                                                |
| unMineable (BTC, LTC, DOGE, USDT) | from the API: 0.00075 BTC, 0.00075 LTC, 30 DOGE, 1.5 USDT    | by itself, once a day    | `/address/{address}?coin=`, `/account/{uuid}/payments`                | [API reference](https://unmineable.s3.eu-west-2.amazonaws.com/apidocs.html), [BTC](https://unmineable.com/coins/BTC) |
| 2Miners                           | from the API (`config.minPayout`)                            | by itself                | `/accounts/{address}`                                                 | [API docs](https://apidoc.2miners.com/)                                                                              |
| MoneroOcean, SupportXMR           | from the API (`payout_threshold`)                            | by itself                | nodejs-pool, below                                                    | the pools' own API                                                                                                   |
| HeroMiners, WoolyPooly            | published on the pool                                        | by itself                | no documented API: local estimate + typed balance                     | the pool's page of the coin                                                                                          |
| P2Pool                            | none                                                         | straight from each block | nothing is held                                                       |                                                                                                                      |

An endpoint that answers but isn't documented is not used.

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
