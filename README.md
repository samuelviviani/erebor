<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="brand/erebor-mark-light.svg">
  <img src="brand/erebor-mark-dark.svg" alt="Erebor" width="112">
</picture>

<h1>Erebor</h1>

<h3>Mining. Made simple.</h3>

<p>
Every machine. The coin that pays. Everything in one place.<br>
A better way to manage cryptocurrency mining.
</p>

<p>
<a href="https://samuelviviani.com/erebor/download/"><b>Download</b></a>
&nbsp;&nbsp;·&nbsp;&nbsp;
<a href="https://samuelviviani.com/erebor/"><b>Learn more</b></a>
&nbsp;&nbsp;·&nbsp;&nbsp;
<a href="https://samuelviviani.com/erebor/docs/"><b>Documentation</b></a>
</p>

<sub>Windows · macOS · Linux</sub>

<br>
<br>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/dashboard-light.png">
  <img src="docs/screenshots/dashboard-dark.png" alt="Erebor desktop application" width="880">
</picture>

<sub>Shown in demo mode. All figures are simulated.</sub>

<br>
<br>

<h2>Less complexity. More control.</h2>

<p>
From your first mining session to your entire farm.<br>
Erebor brings everything together in one thoughtfully designed experience.
</p>

</div>

<br>

<table>
<tr>
<td width="50%" valign="top">

### Smart by design.

Erebor understands your hardware and finds the most profitable eligible coin based on available market data and your electricity costs.

Choose automatically, or decide for yourself.

</td>
<td width="50%" valign="top">

### Trust built in.

Every supported miner is downloaded from its official source and checked against a pinned SHA-256 hash before execution.

Your hardware deserves software you can verify.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Know what you earn.

See your estimated earnings after electricity, pool fees and miner fees.

With support for time-of-use tariffs, every detail matters.

</td>
<td width="50%" valign="top">

### Together as one.

Connect computers, servers and mining rigs.

Monitor performance, manage settings and control your entire setup from a single application.

</td>
</tr>
</table>

<br>

<div align="center">

<h2>Every machine. One clear view.</h2>

<p>
Your entire mining setup, beautifully organised.
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/devices-light.png">
  <img src="docs/screenshots/devices-dark.png" alt="What every computer earned, day by day" width="880">
</picture>

<p>
See hashrate, temperatures, power consumption and estimated earnings.<br>
Manage a single machine or your entire fleet.
</p>

</div>

<br>

## Your hardware. Your earnings. Your privacy.

Privacy and control are built into Erebor from the beginning.

**Private by design.**  
No account. No telemetry. No Erebor cloud. Your settings and statistics remain on your devices.

**Your earnings stay yours.**  
Mining pools pay your public wallet address directly. Erebor never holds your funds or requires access to your private keys.

**Security at every step.**  
Verified miner downloads, signed application updates and authenticated remote connections.

**Always in control.**  
You decide when to mine. Erebor monitors your hardware and automatically stops mining when configured thermal limits are exceeded.

**Connected, on your terms.**  
Pair your devices using a one-time code and manage them through secure connections, without relying on an Erebor cloud service.

<br>

## Free to download. Simple to understand.

Erebor is free to use through its official releases on up to 10 devices.

When mining on your computers, 1% of the mining time supports the development of Erebor.

Wallet balances are unaffected.

No subscription required within the free licence limits.

[Learn how the developer fee works →](https://samuelviviani.com/erebor/fees/)

> [!IMPORTANT]
> Cryptocurrency mining consumes electricity and does not guarantee a financial return. Earnings displayed by Erebor are estimates and may change with market conditions.

<br>

<div align="center">

<h2>Made for your computer.</h2>

<p>
A thoughtfully designed desktop experience.<br>
A powerful command line.<br>
An engine built for efficiency.
</p>

</div>

|                  | Platform                            |                                                               |
| ---------------- | ----------------------------------- | ------------------------------------------------------------- |
| **Desktop**      | Windows 10/11, macOS, Ubuntu 22.04+ | [Download →](https://samuelviviani.com/erebor/download/)      |
| **Command line** | Linux, macOS, WSL2                  | [Installation →](#command-line)                               |
| **Remote agent** | Windows, macOS, Linux               | [Get started →](https://samuelviviani.com/erebor/docs/agent/) |

### Command line

For those who prefer the terminal.

```bash
curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh
```

### Experience Erebor without mining.

Explore the application with its built-in demo mode. No mining hardware or wallet required.

```bash
erebor demo on
```

Demo mode is also available directly from the desktop application.

[Explore the documentation →](https://samuelviviani.com/erebor/docs/)

<br>

## Engineered from the inside out.

Erebor is built with Rust, Tauri and React, with an emphasis on performance, reliability and maintainability.

A shared Rust engine powers mining, hardware monitoring, profitability calculations, storage and device management.

```mermaid
flowchart LR
    APP["Desktop"] --> CORE
    CLI["CLI / TUI"] --> CORE
    APP -- mutual TLS --> AGENT["Remote agents"]
    CORE["Rust engine"] --> MINERS["Verified miners"]
    MINERS -- Stratum --> POOL["Mining pool"]
    POOL -- Payouts --> WALLET["Your wallet"]
```

### Project structure

| Component                             | Purpose                                   |
| ------------------------------------- | ----------------------------------------- |
| [`erebor-core`](crates/erebor-core)   | Shared mining engine                      |
| [`erebor-agent`](crates/erebor-agent) | Background services and remote management |
| [`erebor-cli`](crates/erebor-cli)     | Command-line interface                    |
| [`erebor-tui`](crates/erebor-tui)     | Terminal dashboard                        |
| [`desktop`](apps/desktop)             | Desktop application                       |
| [`docs`](docs)                        | Documentation and technical references    |

### Development

```bash
pnpm install
pnpm --filter @erebor/desktop dev
pnpm check
```

Use `/?demo` to explore the desktop interface in the browser with a simulated backend.

[Development](DEVELOPMENT.md) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Protocol](docs/PROTOCOL.md) ·
[Pools](docs/POOLS.md) ·
[Simulation](docs/SIMULATION.md)

### Contributing

Erebor's source code is publicly available for inspection and contributions under the terms of its licence.

[Contributing guidelines](CONTRIBUTING.md) ·
[Security policy](SECURITY.md) ·
[Changelog](CHANGELOG.md)

<br>

## Transparently developed.

Erebor is distributed under the [Business Source License 1.1](LICENSE.md).

- **Free use:** official releases on up to 10 devices, subject to the licence terms.
- **Commercial licensing:** available for larger deployments.
- **Future open source:** each version transitions to GPLv3 four years after its release.

For commercial licensing, contact [hello@samuelviviani.com](mailto:hello@samuelviviani.com).

Versions up to 0.2.1 remain subject to their original Erebor Source-Available License.

Third-party miners are distributed independently under their respective licences and downloaded from their official sources.

[Read the licence](LICENSE.md) ·
[Third-party notices](THIRD_PARTY_NOTICES.md)

<br>

---

<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="brand/erebor-mark-light.svg">
  <img src="brand/erebor-mark-dark.svg" alt="Erebor" width="48">
</picture>

<p><b>Erebor.</b></p>

<sub>Designed for people. Engineered for machines.</sub>

<br>
<br>

<sub>
<a href="https://samuelviviani.com/erebor/">Website</a>
&nbsp;·&nbsp;
<a href="https://github.com/samuelviviani/erebor/releases/latest">Releases</a>
&nbsp;·&nbsp;
<a href="SECURITY.md">Security</a>
&nbsp;·&nbsp;
<a href="LICENSE.md">Licence</a>
</sub>

</div>
