<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/erebor-mark-dark.svg">
  <img src="brand/erebor-mark-light.svg" alt="Erebor" width="112">
</picture>

<h1>Erebor</h1>

<p><b>Cryptocurrency mining, simplified.</b></p>

<p>Your computers, rigs and ASICs, run from one calm dashboard.<br>
Local-first, non-custodial, no account.</p>

<p>
<a href="https://samuelviviani.com/erebor/download/"><b>Download</b></a>
&nbsp;&middot;&nbsp;
<a href="https://samuelviviani.com/erebor/docs/"><b>Documentation</b></a>
&nbsp;&middot;&nbsp;
<a href="https://samuelviviani.com/erebor/"><b>Website</b></a>
&nbsp;&middot;&nbsp;
<a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

<p>
<a href="https://github.com/samuelviviani/erebor/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/samuelviviani/erebor?style=flat-square&color=E6A93C&labelColor=0a0a0a&label=release"></a>
<a href="LICENSE.md"><img alt="Licence: BSL 1.1" src="https://img.shields.io/badge/licence-BSL%201.1-E6A93C?style=flat-square&labelColor=0a0a0a"></a>
<img alt="Windows, macOS and Linux" src="https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-E6A93C?style=flat-square&labelColor=0a0a0a&label=runs%20on">
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="Erebor's home screen: mining Monero on this PC, the monthly estimate, the mode selector and live CPU, temperature, power and speed" width="880">
</picture>

<sub>Screenshots come from the built-in demo mode: every figure is simulated.</sub>

</div>

<br>

Mining at home means picking a coin among dozens, trusting a miner downloaded from somewhere,
writing its command line, and guessing whether it pays for the power it burns. Erebor does that
work for you, in the open.

<table>
<tr>
<td width="50%" valign="top">

**It mines what pays**<br>
Recognises your processor and graphics card, reads public profitability data and mines the
coin that earns most today. Or the one you pick.

</td>
<td width="50%" valign="top">

**It runs verified miners only**<br>
XMRig, SRBMiner-MULTI, lolMiner and cpuminer-opt, from their official releases, checked
against a SHA-256 pinned in this repository before they ever run.

</td>
</tr>
<tr>
<td valign="top">

**It counts the real money**<br>
Earnings net of pool fees, miner fees and electricity, with time-of-use tariffs, solar surplus
and winter heating taken into account.

</td>
<td valign="top">

**It runs every machine**<br>
Other computers and rigs pair with a one-time code, ASICs are read through their own API.
Reachable from anywhere, with no cloud and no open ports.

</td>
</tr>
</table>

## Principles

- **Local-first.** No account, no telemetry, no Erebor server. Settings and statistics stay on
  your machines.
- **Non-custodial.** Pools pay your public address directly. Erebor never holds funds.
- **Verified.** Miners are checked against pinned hashes; Erebor's own updates are signed.
- **Your call.** Mining starts only when you say so, and stops by itself when the hardware runs
  too hot.
- **One clear fee.** The app is free. When it mines on your computers, 2% of the mining time goes
  to the project; ASICs and wallets are never touched.
  [How the fee works](https://samuelviviani.com/erebor/fees/).

> [!WARNING]
> Mining uses a lot of power and **guarantees no return**. Check the estimate before you start.

## Every machine, one view

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/devices-dark.png">
  <img src="docs/screenshots/devices-light.png" alt="All devices: computers, rigs and ASICs with their state, hashrate, temperature, power and earnings; the ones that need attention listed first" width="100%">
</picture>

Status, hashrate, temperature, power and net earnings for every device, with the ones that need
you listed first. Start, stop and change settings for one device, a group or all of them.

## Get started

| | Runs on | Install |
|---|---|---|
| **Desktop app** | Windows 10/11, macOS, Ubuntu 22.04+ | [Download page](https://samuelviviani.com/erebor/download/) |
| **Command line** | Linux, macOS, WSL2 | `curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh \| sh` |
| **Agent** for other machines | Linux, Windows, macOS | [Agent guide](https://samuelviviani.com/erebor/docs/agent/) |

To look around without mining, turn on the demo: `erebor demo on`, or *Try demo mode* on the
app's first screen. Every platform, the CLI, the agent and ASICs are covered in the
[documentation](https://samuelviviani.com/erebor/docs/).

## Inside

```mermaid
flowchart LR
    APP["Desktop app<br/>Tauri + React"] --> CORE
    CLI["erebor<br/>CLI + TUI"] -- local socket --> CORE
    APP -- mutual TLS --> AGENTS["Agents on other<br/>computers and rigs"]
    APP -- miner API --> ASIC["ASICs"]
    CORE["erebor-core<br/>Rust engine"] --> MINERS["Verified miners"]
    MINERS -- stratum --> POOL["Your pool"] -- payouts --> WALLET["Your wallet"]
```

| Path | What it holds |
|---|---|
| [`crates/erebor-core`](crates/erebor-core) | The engine: miners, coin choice, earnings, pools, hardware, storage, device management |
| [`crates/erebor-agent`](crates/erebor-agent) | The background process that owns the engine on a machine |
| [`crates/erebor-cli`](crates/erebor-cli) | The `erebor` command |
| [`crates/erebor-tui`](crates/erebor-tui) | The terminal dashboard |
| [`apps/desktop`](apps/desktop) | The desktop app (Tauri 2, React, TypeScript) |
| [`docs`](docs) | User guides, published on the website, and notes for contributors |

```bash
pnpm install
pnpm --filter @erebor/desktop dev   # the UI in a browser, simulated backend: open /?demo
pnpm check                          # everything that must pass before a push
```

[Development](DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Protocol](docs/PROTOCOL.md) · [Pools](docs/POOLS.md) · [Simulation](docs/SIMULATION.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Licence

Erebor is source-available under the [Business Source License 1.1](LICENSE.md).

- **Free** with the official releases on up to 10 devices.
- **Commercial licence** for larger setups: [contact@samuelviviani.com](mailto:contact@samuelviviani.com).
- **Open source in the end:** each version becomes GPLv3 four years after its release.

Releases up to 0.2.1 keep the Erebor Source-Available License they shipped with. The miners
are separate projects with their own licences and are not bundled: Erebor downloads them from
their official releases ([third-party notices](THIRD_PARTY_NOTICES.md)).

<br>

<div align="center">
<sub>Built with Rust, Tauri and React.</sub>
</div>
