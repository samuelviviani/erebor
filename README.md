<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/erebor-mark-dark.svg">
  <img src="brand/erebor-mark-light.svg" alt="Erebor" width="96">
</picture>

<h1>Erebor</h1>

<p><b>Cryptocurrency mining, simplified.</b></p>

<p>
A local-first, non-custodial mining manager.<br>
It mines on your computer and runs your other PCs, rigs and ASICs from one calm dashboard.
</p>

<p>
<a href="https://github.com/samuelviviani/erebor/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/samuelviviani/erebor?style=flat-square&color=E6A93C&label=release"></a>
<a href="https://github.com/samuelviviani/erebor/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/samuelviviani/erebor/total?style=flat-square&color=0a0a0a"></a>
<a href="LICENSE.md"><img alt="License: ESAL" src="https://img.shields.io/badge/license-ESAL-0a0a0a?style=flat-square"></a>
<img alt="Windows · macOS · Linux" src="https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-0a0a0a?style=flat-square">
</p>

<p>
<a href="https://github.com/samuelviviani/erebor/releases/latest"><b>Download</b></a>
&nbsp;·&nbsp;
<a href="#command-line"><b>Command line</b></a>
&nbsp;·&nbsp;
<a href="#documentation"><b>Docs</b></a>
&nbsp;·&nbsp;
<a href="CONTRIBUTING.md"><b>Contributing</b></a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="Erebor's home screen: mining Monero on this PC, monthly estimate, mode selector and live CPU, temperature, power and hashrate charts" width="880">
</picture>

<sub>Screenshots use the built-in demo mode: every figure is simulated.</sub>

</div>

<br>

## Why Erebor

Mining from a home computer sounds simple and isn't. You pick a coin among dozens, find a
pool, download a miner from a site you hope is the real one, write its command line, and then
keep up as profitability moves every day. Erebor does that work for you, in the open.

<table>
<tr>
<td width="50%" valign="top">

**It picks the coin**<br>
Recognises your graphics card, reads public profitability data (WhatToMine, Kryptex) and
mines what pays most today, re-checking every 30 minutes. You can always choose yourself.

</td>
<td width="50%" valign="top">

**It runs only verified miners**<br>
Official XMRig, SRBMiner-MULTI, lolMiner and cpuminer-opt releases, checked against a
SHA-256 pinned in this repository before they run. They stay up to date on their own.

</td>
</tr>
<tr>
<td valign="top">

**It shows what it really earns**<br>
Estimated earnings minus electricity, with time bands, solar surplus and winter heating
taken into account, next to a link to your real balance on the pool.

</td>
<td valign="top">

**You stay in charge**<br>
Mining starts only when you say so, stops when you quit, and stops by itself when the
computer runs too hot. Erebor never holds funds or asks for a seed phrase.

</td>
</tr>
</table>

> [!WARNING]
> Mining uses a lot of power and **guarantees no return**. With expensive electricity it can
> cost more than it earns: check the estimate before you start.

## Every machine, one view

Pair other computers and rigs with a one-time code, read ASICs through their own API, and see
them all in one table: status, hashrate, temperature, power and net per day, with the
devices that need you listed first. No account, no cloud, no open router ports.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/devices-dark.png">
  <img src="docs/screenshots/devices-light.png" alt="All devices: five machines with online, mining, power and monthly revenue totals; an offline server, a GPU rig losing money and an ASIC above its temperature limit are listed first" width="100%">
</picture>

<table>
<tr>
<td width="68%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/energy-dark.png">
  <img src="docs/screenshots/energy-light.png" alt="Energy settings: electricity price, time bands, mine only when it pays, schedule, idle-only mining, solar panels and winter heating" width="100%">
</picture>

**Energy-aware.** Your tariff and time bands, mine only when it pays, only when the PC is
idle, only on solar surplus, or as a heater in winter.

</td>
<td width="32%" valign="top">

<img src="docs/screenshots/menu-bar.png" alt="macOS menu bar panel: 24-hour profit, hashrate, power and the state of every device" width="100%">

**Always one click away.** The menu bar panel shows profit, hashrate and every device
without opening the window.

</td>
</tr>
</table>

## What it mines

Everything the [Kryptex pool](https://pool.kryptex.com) offers that a computer can mine. By
default earnings arrive in BTC on your own Bitcoin wallet through
[unMineable](https://unmineable.com) (no account); a Kryptex account works too. If you already
mine, send each coin to your own wallet on the pool you prefer (2Miners, HeroMiners,
WoolyPooly, MoneroOcean, your P2Pool node or any stratum pool), with a backup pool.

| Hardware | Coins | Miner |
|---|---|---|
| Graphics card | Pearl, Ethereum Classic, EthereumPoW, Ergo, Ravencoin, Xelis, Quantus, Quai, OctaSpace · with your own wallet or unMineable: Qubitcoin, Firo, Zano, Neurai, Iron Fish | SRBMiner-MULTI |
| Graphics card | Alephium, Conflux, Nexa, Kaspa, Tari (SHA3x, C29) · with your own wallet or unMineable: Beam, Karlsen, Radiant | lolMiner |
| Processor | Monero, Zephyr, Tari (RandomX) | XMRig |
| Processor, Windows | Bitcoin, Bitcoin Cash, Bitcoin SV, eCash, Fractal Bitcoin, DigiByte, Litecoin, Quai (SHA-256, Scrypt) | cpuminer-opt |

The last row is ASIC territory: a PC can mine those coins but earns almost nothing, so Erebor
never picks them on its own. Each coin's sheet in the app lists what it needs on your PC and
what is missing.

## Install

| System | File | |
|---|---|---|
| **Windows 10/11** | `Erebor_x.y.z_x64-setup.exe` | |
| **macOS** | `Erebor_x.y.z_universal.dmg` | Apple Silicon and Intel |
| **Linux** (Ubuntu 22.04+) | `Erebor_x.y.z_amd64.deb` | `sudo apt install ./Erebor_*.deb` |

Get them from **[Releases](https://github.com/samuelviviani/erebor/releases/latest)**. Once
installed, Erebor updates itself from signed releases. Every release carries `SHA256SUMS`:
how to check it is in [INSTALLATION.md](INSTALLATION.md).

> [!NOTE]
> Windows Defender flags every mining program as "CoinMiner". Erebor explains why and, only
> if you agree, excludes its own miners folder (Windows asks for administrator approval).

## Command line

CLI, terminal dashboard and background agent for **Linux, macOS and WSL2**. One command
downloads the signed binary, checks its SHA-256, installs it into `~/.local/bin` (no root)
and starts the guided setup:

```bash
curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh
```

```bash
erebor                 # live dashboard (first run: guided setup)
erebor start           # start mining; it keeps running in the background
erebor stop            # stop mining
erebor status          # quick summary
erebor service on      # always mine, also after a reboot
erebor demo on         # try it with a simulated miner
```

The CLI, the terminal dashboard and the desktop app drive **the same engine**: one miner,
one state.

### Managing other machines

```bash
curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh -s -- --agent   # on the other computer
erebor devices add --code XXXX-XXXX-XXXX                 # here, from any network, or Devices → Add device
erebor mining start --group "GPU rigs"
erebor sim --pair                                        # try it all with simulated devices
```

Agents talk over mutual TLS on your LAN or any VPN. On Linux, setup adds UFW rules for
private networks when UFW is active; other firewalls may need manual rules. Discovery uses
LAN broadcast; across VPNs or subnets, enter the address.

Guides: [Devices](docs/DEVICES.md) · [Agent](docs/AGENT.md) ([Linux](docs/AGENT-LINUX.md),
[Windows](docs/AGENT-WINDOWS.md)) · [ASICs](docs/ASIC.md) · [CLI](docs/CLI.md) ·
[TUI](docs/TUI.md) · [Protocol](docs/PROTOCOL.md)

## Architecture

```mermaid
flowchart LR
    GUI["Desktop app<br/>Tauri + React"] --> CORE
    CLI["CLI / TUI<br/>erebor"] -- local socket --> AGENT["Agent"]
    GUI -- mutual TLS --> RAGENT["Agents on other PCs and rigs"]
    GUI -- CGMiner API --> ASIC["ASICs<br/>direct or via a gateway agent"]
    AGENT --> CORE
    CORE["erebor-core<br/>Rust engine"] --> MINERS["XMRig · SRBMiner · lolMiner · cpuminer-opt"]
    MINERS -- stratum --> POOL["Pool"]
    POOL -- payouts --> WALLET["Your wallet"]
```

| Path | Contents |
|---|---|
| `crates/erebor-core` | The engine: miners, coin choice, earnings, pools, hardware, SQLite, local IPC, remote protocol, device controller, ASIC adapters |
| `crates/erebor-agent` | Owns the engine and the miners, serves the local socket |
| `crates/erebor-cli` | The `erebor` command |
| `crates/erebor-tui` | Terminal dashboard (`erebor monitor`) |
| `apps/desktop` | Tauri 2 app (React, TypeScript, Tailwind) |
| `apps/website` | Public website (Next.js, static export) |

The why behind it: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

```bash
pnpm install
pnpm --filter @erebor/desktop dev         # UI in the browser with a simulated backend
pnpm --filter @erebor/desktop tauri dev   # full desktop app (needs Rust + Tauri deps)
pnpm check                                # typecheck, tests, fmt, clippy, cargo test, audits
```

Open `http://localhost:1420/?demo&devices&page=devices` for the demo data used in the screenshots
above (`?demo` alone shows the website's set: one Antminer S21 Pro mining Bitcoin). Full guide in [DEVELOPMENT.md](DEVELOPMENT.md); please read
[CONTRIBUTING.md](CONTRIBUTING.md) before a pull request.

## Documentation

| Using Erebor | Building Erebor |
|---|---|
| [Installation](INSTALLATION.md) · [Pools](docs/POOLS.md) | [Architecture](docs/ARCHITECTURE.md) · [Development](DEVELOPMENT.md) |
| [CLI](docs/CLI.md) · [TUI](docs/TUI.md) · [Agent](docs/AGENT.md) | [Protocol](docs/PROTOCOL.md) · [Simulation](docs/SIMULATION.md) |
| [Devices](docs/DEVICES.md) · [ASICs](docs/ASIC.md) | [Changelog](CHANGELOG.md) |
| [Security](SECURITY.md) · [Privacy](PRIVACY.md) | [Third-party notices](THIRD_PARTY_NOTICES.md) |

## License

Erebor is released under the [Erebor Source-Available License (ESAL)](LICENSE.md).
XMRig (GPLv3), SRBMiner-MULTI, lolMiner and cpuminer-opt (GPLv2) are separate projects and
**are not bundled**: Erebor downloads them from their official releases and verifies them
with SHA-256.

<br>

<div align="center">
<sub>Built with Rust, Tauri and React.</sub>
</div>
