<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/erebor-mark-dark.svg">
  <img src="brand/erebor-mark-light.svg" alt="Erebor" width="96">
</picture>

<h1>Erebor</h1>

<p><b>Cryptocurrency mining, simplified.</b><br>
A local-first, non-custodial mining manager for your computers, rigs and ASICs.</p>

<p>
<a href="https://github.com/samuelviviani/erebor/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/samuelviviani/erebor?style=flat-square&color=E6A93C&label=release"></a>
<a href="LICENSE.md"><img alt="License: BSL 1.1" src="https://img.shields.io/badge/license-BSL%201.1-0a0a0a?style=flat-square"></a>
<img alt="Windows · macOS · Linux" src="https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-0a0a0a?style=flat-square">
</p>

<p>
<a href="https://samuelviviani.com/erebor/"><b>Website</b></a>
&nbsp;·&nbsp;
<a href="https://samuelviviani.com/erebor/download/"><b>Download</b></a>
&nbsp;·&nbsp;
<a href="https://samuelviviani.com/erebor/docs/"><b>Docs</b></a>
&nbsp;·&nbsp;
<a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="Erebor's home screen: mining on this PC, monthly estimate and live hardware charts" width="880">
</picture>

<sub>Screenshots use the built-in demo mode: every figure is simulated.</sub>

</div>

## What it does

- **Picks the coin.** Detects your hardware, reads public profitability data and mines what
  pays most, or what you choose.
- **Runs only verified miners.** Official XMRig, SRBMiner-MULTI, lolMiner and cpuminer-opt
  releases, checked against a SHA-256 pinned in this repository.
- **Shows real earnings.** Estimates net of pool fees, miner fees and electricity, with time
  bands, solar surplus and heating taken into account.
- **Manages every machine.** Other PCs and rigs pair with a one-time code, ASICs are read
  through their own API. No account, no cloud.

Erebor only needs a public address and never holds funds. Mining starts only when you say so.

> [!WARNING]
> Mining uses a lot of power and **guarantees no return**: check the estimate before you start.

**Fees.** The app is free. When it mines on your computers, 2% of the mining time goes to the
project; ASICs and your wallet are never touched. [Details](https://samuelviviani.com/erebor/fees/).

## Get started

Download the app for Windows, macOS or Linux from the
[website](https://samuelviviani.com/erebor/download/). For the command line on Linux, macOS
or WSL2:

```bash
curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh
```

Guides for every platform, the CLI, the agent and ASICs are in the
[documentation](https://samuelviviani.com/erebor/docs/).

## Repository

| Path | Contents |
|---|---|
| `crates/erebor-core` | The engine: miners, coin choice, earnings, pools, hardware, storage, device management |
| `crates/erebor-agent` | Background process that owns the engine and serves the local socket |
| `crates/erebor-cli` | The `erebor` command |
| `crates/erebor-tui` | Terminal dashboard |
| `apps/desktop` | Desktop app (Tauri 2, React, TypeScript) |
| `docs/` | User guides published on the website, plus the developer notes below |

```bash
pnpm install
pnpm --filter @erebor/desktop dev   # UI in the browser with a simulated backend (?demo)
pnpm check                          # everything that must pass before a push
```

For contributors: [Development](DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Protocol](docs/PROTOCOL.md) · [Pools](docs/POOLS.md) · [Simulation](docs/SIMULATION.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

[Business Source License 1.1](LICENSE.md): free to use on up to 10 devices with the official
releases; larger setups need a [commercial licence](mailto:contact@samuelviviani.com). Each
version becomes open source (GPLv3) four years after its release. Releases up to 0.2.1 remain
under the Erebor Source-Available License they shipped with.

The miners are separate projects with their own licences and are not bundled: Erebor
downloads them from their official releases ([third-party notices](THIRD_PARTY_NOTICES.md)).
