# Architecture

## Processes

```text
 erebor (CLI)   erebor monitor (TUI)        Desktop app (Tauri/React)
      │                │                      │
      └──── local Unix socket (peer UID checked) ┘
                       │
        ┌──────────────▼──────── one engine owner per data folder ────────┐
        │ erebor-agent   or   desktop app (in-process engine)             │
        │      └─ Arc<Mutex<Engine>>  (lock on <data dir>/engine.lock)    │
        └──────────────────────────────┬──────────────────────────────────┘
                                       │ child processes
                    XMRig · SRBMiner-MULTI · lolMiner  (or the demo miner)
```

| Path                  | Role                                                                                                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crates/erebor-core`  | The engine and everything it needs: miners, coin choice, earnings, pools, hardware, SQLite, config. Also `rpc` (the single command dispatcher), `ipc` (local socket and verified control) and `fleet` (device identity and the versioned status snapshot) |
| `crates/erebor-agent` | Library + `erebor-agent` binary: owns the engine, serves the socket, handles signals and self-update                                                                                                                                                      |
| `crates/erebor-cli`   | The `erebor` binary (clap): commands, guided setup, `doctor`; embeds the agent and the TUI                                                                                                                                                                |
| `crates/erebor-tui`   | Terminal dashboard (ratatui/crossterm)                                                                                                                                                                                                                    |
| `apps/desktop`        | Tauri 2 app; owns the engine and serves the socket, or connects to a running agent; runs the device controller                                                                                                                                            |

Principles:

- **One source of state.** The engine lives in exactly one process per data folder (file lock;
  a second owner fails with `engine_busy`). The owner serves the socket; everyone else sends
  it the same `rpc::call` commands. Config changes always go through the engine's
  `update_config`, with the same validation for every frontend.
- **The agent owns the lifecycle when it runs.** A desktop app opened after the agent does
  not create a second engine or a second miner: it becomes a client.
- **Rules live in the engine.** `can_start` refuses real mining without a payout or a miner;
  the `DevFeeManager` (`devfee.rs`) is the only time-split logic. No frontend duplicates these rules.
- **Verified control** (`ipc::control`): the CLI and the TUI report success only when the
  engine state actually changed.

More: [CLI](CLI.md) · [Agent](AGENT.md) · [TUI](TUI.md)

## Engine modules

```
┌──────────────────────── apps/desktop ────────────────────────┐
│ React UI (Vite, Tailwind, Zustand, Recharts)                  │
│   └─ src/lib/api.ts ── invoke("call", {cmd, args}) ─┐         │
│ src-tauri/src/main.rs ── rpc::call  <───────────────┘         │
│   └─ Arc<Mutex<Engine>> + engine loops (tick 2 s, market 10 min)
└───────────────────────────────┬──────────────────────────────┘
                                │
┌──────────────────── crates/erebor-core ──────────────────────┐
│ engine/   mod (state, types) · lifecycle · coin_choice · tick  │
│           (sampling, safety, holds) · settings · views · jobs  │
│ miner     MinerKind, MinerAdapter trait, DemoMiner            │
│ xmrig · srbminer · lolminer   one adapter per miner           │
│ coins     catalog, market data, benchmarks, profitability     │
│ devfee    DevFeeManager (state machine, persisted ledger)     │
│ earnings  estimates: gross → fees → net → electricity         │
│ pools     catalog, reachability, pool APIs                    │
│ hardware  sysinfo + per-platform GPU/power/temperature        │
│ install   pinned manifests, download, SHA-256, extraction     │
│ update    signed self-update of the CLI                       │
│ store     SQLite (rusqlite), migrations via user_version      │
│ wallet    address validation (Kryptex, Monero, Bitcoin, …)    │
│ config    JSON config, validation, atomic writes              │
│ autostart start at login (LaunchAgent / XDG / Run key)        │
│ notify    texts for system notifications, Telegram, webhook   │
└───────────────────────────────────────────────────────────────┘
```

### Design choices

- **One core crate.** The modules are small and tightly linked; one crate tests them
  without Tauri. Split only when a second consumer needs part of it.
- **No shared JS packages.** The app and the website share nothing. The TS types in
  `apps/desktop/src/lib/api.ts` mirror the serde structs (camelCase): change both together.
- **Miners are child processes, installed at runtime** from a manifest with a SHA-256 (built in, or a newer official release found by `miner_releases`)
  (`crates/erebor-core/*-manifest.json`, URLs limited to each project's GitHub releases).
  Erebor's packages never redistribute miner code. A binary the user picks by hand is
  marked "not verified" and never auto-updated.
- **No shell.** Miners start with `Command::new(binary)` and fixed arguments; every user
  value is validated (`AppConfig::validate`) before it reaches a miner config.
- **Miner APIs on loopback only**, on a random free port with a per-session token where the
  miner supports one; config files are `0600`.
- **Reliable stop.** Stopping kills the child process without relying on its API. The PID is
  written to `miner.pid`, so an orphaned miner is killed on the next start after a crash.
- **Polling.** The UI calls `get_status` every 2 s: simpler than events and good enough.
- **System notifications** come from the Tauri shell (`notifier` in `src-tauri/src/main.rs`),
  not the webview: it polls the engine's alerts and the controller's events every 5 s, so
  they work while the window is hidden in the tray.

### Coin choice

In automatic mode the engine ranks the coins this computer can mine by hashrate × network
reward per hash × price, net of pool and miner fees and, when a kWh has a price, of the
electricity the coin takes (its own measured draw, else that of a coin with the same algorithm,
else the GPU table's, else the highest seen on that device), and mines the best one. Hashrates are
measured on this PC once a coin has run; before that, GPU coins use the expected hashrate of
the GPU model (and its draw, for a card tuned for mining) from `crates/erebor-core/gpu-hashrates.json` (refreshed by
`scripts/update-gpu-hashrates.mjs`). It re-checks every 30 minutes and switches only with a
clear margin (10% of what the current coin brings in). Market data comes from WhatToMine, Kryptex pool stats and CoinGecko.

The normal speed of a coin moves slowly and never learns from a slowdown: below 90% it is
frozen, below 70% for 5 minutes the miner restarts once, and after half an hour an alert says so.
It starts over with another miner version, power limit or intensity. A measured speed under half
of the model's expected one is flagged and not used to rule the coin out: it is measured again.

### Earnings

Every sample (10 s) stores the average hashrate, target, shares, the net BTC per hash at that
moment, the power (marked as an estimate when no sensor said it), the price per kWh,
temperatures and where the work is paid (`dest`). Gross earnings
count only `User` samples; other targets are reported separately and never subtracted twice.

### What a computer can earn

`Engine::discover` (`engine/discover.rs`) answers for the app, the CLI and the guided setup. It
uses the same hashrates, draws and fees as the coin choice, needs no wallet and starts nothing.
Each coin's month (30 days) is hashrate × reward × price, minus pool fee, miner fee and Erebor's
share of the time, each once, minus watts × hours × price. Each figure says how it is known
(`measured`, `estimated`, `simulated`); without a draw or a price there is no net, and without
coins `missing` says why. The draw is the graphics card's (or the processor's); `energy.otherWatts`
adds the rest. A processor has no table: only the optional 90-second test, or mining, tells.

### Next payout

`payouts.rs` turns the settings into routes: which pool or account holds the coins, its minimum,
and its public API if it documents one ([POOLS.md](POOLS.md)). `engine/payouts.rs` keeps the last
readings in the store and reads them every 30 minutes (3 while somebody looks), sending only the
public address to the pool that already has it. Where there is no API the engine adds up the
samples paid to that `dest`, on top of a balance the user may type; nothing mined is subtracted
for electricity, which never leaves the pool. The route's key is the same on every computer, so
the app counts a pool's balance once and adds up only each computer's own estimate.

### Demo mode

`DemoMiner` starts no process and uses no network; market data is fixed and flagged `demo`;
statistics go to a separate database (`erebor-demo.db`).

### Device identity and snapshot

- `<data dir>/device.json`: a random 128-bit id generated once (never derived from hardware
  serials) and a name (default: hostname), shown by `erebor config get name`.
- `fleet::Snapshot` (schema 1) is the typed status that `erebor status --json` prints
  ([format](CLI.md#json-output)). New optional fields don't bump the schema; removing a
  field or changing its meaning does. `ipc::PROTOCOL_VERSION` versions the socket protocol.

### Local data

The data folder (Tauri `app_data_dir`, shared by app, CLI and agent): `config.json`,
`erebor.db`, `erebor-demo.db`, `device.json`, `miners/<miner>-<version>/`, `run/` (miner
configs), `miner.pid`, `engine.lock`, `agent.sock`, `agent.log`.

## Multi-device

```text
 Desktop app ─┐                                     ┌─ erebor-agent (your other PCs) ── engine ── miners
 erebor CLI  ─┼─ controller (Fleet) ── TLS 7420 ────┤
              │   controller.db, remote/ identity
              └─ this PC (in-process engine / local agent)
```

| Module           | Role                                                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `remote`         | Protocol v1: identity (self-signed cert), pinned TLS 1.3 both ways, pairing proofs, trust list, audit log, line framing                                                                                                                                                                             |
| `remote::server` | Agent side: allowed commands (dispatches to `rpc::call` and `ipc::control_via`), event stream, discovery, rate limiting                                                                                                                                                                             |
| `remote::client` | Controller side: `Link` (pinned connection), `pair`, `discover`                                                                                                                                                                                                                                     |
| `controller/`    | `Fleet` (`mod.rs`), split by job: `registry` (devices, export/import), `live` (connections, streams), `rows` (table and totals), `ops` (bulk operations), `history` (samples, events, alerts), `commands` (`fleet_*` dispatcher). SQLite `controller.db` with versioned migrations and foreign keys |
| `fleet`          | Shared models: device identity, `Snapshot`, `Telemetry`                                                                                                                                                                                                                                             |

Choices: std threads like the rest of the core (no async runtime): one stream thread per
agent (256 KiB stack), bulk operations with 8 workers. JSON lines
over TLS instead of HTTP/WebSocket: one framing for requests and events, documented in
[PROTOCOL.md](PROTOCOL.md) with the REST equivalents. The controller lives in whichever
process asks (desktop app with background work; the CLI one-shot), sharing the same
database and certificate.

Measured (`load_many_devices`, release build, Apple M-series): table + totals for 200 devices in ~1 ms; 720 000 samples (500 devices ×
24 h) compacted to ~24 000 rows / 3.5 MB; a 30-day fleet history query ~2 s on that raw data.
Agent idle: ~10 MB RSS, ~0% CPU.
