# Managing devices

Erebor can mine on this computer **and** manage your other ones (the gaming PC, the
desktop in the other room, a home server) from one place. Both work at the same time; the
first-start choice ("Set up this computer" / "Manage other PCs") only decides the setup you
see first.

No account, no Erebor server: the desktop app (or the CLI) talks directly to each device.

```text
 Erebor Desktop / erebor CLI  (controller: registry, dashboard, alerts)
        │  TLS 1.3, mutual certificates pinned at pairing, port 7420
        └──────────────► erebor-agent  (your other PCs: each mines locally, keeps mining offline)
```

## Alerts with the app closed

The controller (registry, live state, samples, alerts and their messages) runs where Erebor
runs. With the desktop app alone, that is while the app is open. If one of your computers is
always on, such as a home server, it can watch the others all the time: install the agent
there as a service ([AGENT-LINUX.md](AGENT-LINUX.md): `install-agent.sh`, systemd;
[AGENT-WINDOWS.md](AGENT-WINDOWS.md)). The agent runs the engine and the controller; add
the other computers with `erebor devices …` on it.

- Alerts reach Telegram and a webhook from the agent itself (Settings → Notifications in
  Erebor on that computer, or `erebor config set notify.telegramToken …`), one message per burst.
- A desktop app on the same computer uses the agent's controller instead of opening its own.

## Device types and states

| Type                                                      | How Erebor reaches it                   |
| --------------------------------------------------------- | --------------------------------------- |
| This computer                                             | in-process (or its local agent)         |
| Another computer (PC, or a server when it has no desktop) | `erebor-agent` on that computer, paired |

Connection: `online`, `offline`, `connecting`, `unreachable` (wrong address or not an
Erebor agent), `unauthorized` (not paired, or access revoked).
Mining: `idle`, `starting`, `mining`, `stopping`, `error`, `maintenance` (miner install
in progress).

Values a device doesn't report are shown as "—" (`null` in JSON), never estimated.

**Only managing other computers** (this one never set up for mining): this computer has no
row on Home; Add a computer → "Mine on this computer too" brings it back. The other way
round, its own window has "Mine on this computer" → Stop.
**Demo mode** fills the Devices section with simulated devices and history
([Simulation](SIMULATION.md#demo-mode-in-the-app)).
Simulated devices (demo agents) are always marked **Simulated**.

## Add a computer (pairing)

1. On the other computer, install the CLI and prepare it for pairing:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh -s -- --agent
   ```

   If Erebor is already installed, run `erebor pair`. It starts the agent if
   needed, enables remote access without interrupting a running miner, and shows a
   single-use code valid for 10 minutes. If an older agent is still running, update and
   restart it before retrying.
   On a computer with Erebor Desktop: **Devices → Add device → Show code** instead.

2. In Erebor Desktop: **Devices → Add device**, type the code, pair.
   No address: the code alone finds the computer, on the same network or on another one
   (no port forwarding, no VPN; see "Outside the LAN" in PROTOCOL.md). From a terminal:

   ```bash
   erebor devices add --code ABCD-EFGH-JKMN
   ```

   Both computers need Internet access for this. On a LAN without it, pair by address
   (`erebor devices add 192.168.1.20 --code …`, TCP port 7420 reachable).

What pairing does: both sides prove they know the code with an HMAC bound to both TLS
certificates, so nobody in the middle can splice in. Afterwards the controller pins the
agent's certificate fingerprint and the agent trusts the controller's certificate; the code
is never used again. Five wrong codes burn it; repeated failures from one address lock that
address out for 10 minutes.

Revoke a controller on the agent: `erebor-agent controllers`, then
`erebor-agent revoke <name or fingerprint>`. Removing a device in the app also tells its
agent to forget this computer. A new agent key (`erebor-agent rotate-key`) requires pairing
again: the app shows the device as unauthorized with the reason.

## Remote networks and VPN

Erebor never needs a public port on your router. The agent listens on `0.0.0.0:7420` by
default; any network that routes to it works: LAN, WireGuard, Tailscale, NordVPN Meshnet,
ZeroTier.

- Add the device by its VPN address (`100.x.y.z` for Tailscale/Meshnet, the WireGuard peer
  IP). LAN discovery doesn't cross a VPN: type the address.
- To accept controllers **only** through the VPN: `erebor-agent init --listen 100.64.0.5:7420`
  (the agent's VPN address) and restart the agent.
- If the agent's address changes (DHCP, new VPN IP), pair again or edit the address by
  re-adding: the record and its history are kept (`device_repaired`).
- Clocks: requests older/newer than 10 minutes are refused (`clock_skew`), keep NTP on.

## Computers

The home screen shows today, midnight to midnight, on one line per computer: what it mined,
what it will mine by its own rules, and what the day leaves after electricity. Past figures are
recorded, the rest of the day is an estimate. The line on top is the electricity price of the
picked computer. A search field appears from nine computers on.

Click a computer for its controls: start, stop (or stop for a while), coin, power level and
when it mines. "Stop all" and "Start all" act on every reachable computer; at most 8 are
contacted at a time, one failure never stops the others, and failures are listed per computer.

Click it again for the live charts of what it mines with (the other chips are a small line below): load, temperature, draw and speed of the last
5 minutes. Its name in the panel opens everything else about it: payouts, electricity, hours, limits. A computer that doesn't answer keeps its recorded day and says why, with a way to try again.

## Energy and profitability

A computer has one electricity price: its own Energy settings (price, bands, dynamic tariff),
the same one its Home uses, so the two always agree. Cost = measured (or estimated)
power × 24 h × price. Revenue is the computer's own estimate from current network data, after
pool and miner fees. None of these figures is a guaranteed income: the pool balance is what you are paid.

Samples are stored once a minute while the app is open (`controller.db`), averaged into
15-minute rows after two days, deleted after the retention (30 days by default, or kept for good).

## Alerts

Device offline / back online, not authorized, miner crashed or stopped, temperature above
its limit (its own maximum temperature), hashrate below its
recent average (30%), power above it (50%), rejected shares (5%), pool not connected, agent
update available, plus the alerts each agent raises itself. Each alert fires once per device
and then waits for the cooldown (6 hours, `alerts.cooldownMinutes`). The thresholds are each computer's own,
stored in its config as `alerts` (`erebor config set alerts.hashrateDropPercent 40` on it).
New warnings
and errors appear in the app and as system notifications (also while Erebor sits in the
tray); the history stays on the Alerts page.

## Non-custodial

Erebor only needs a public address and never holds funds. It never creates wallets and
never changes a payout address on its own: pools pay the public addresses you set.
Controllers add nothing on top of what each computer's own engine does.

## Command line

```bash
erebor devices                      # totals + table (JSON with --json)
erebor devices discover             # agents on this LAN
erebor devices add --code CODE   # HOST before --code: by address
erebor devices inspect gaming-pc
erebor logs gaming-pc
erebor devices rename ID NAME | remove gaming-pc
erebor devices events
erebor start --device gaming-pc | stop -d gaming-pc -d office-pc | status --all
```

Exit codes: 0 ok · 1 failed · 2 usage · 3 local agent unreachable · 4 some devices failed.

## Troubleshooting

| Shown                  | Check                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unreachable / offline  | Agent running (`erebor-agent status`)? Remote control on (`erebor-agent init`, then restart)? Firewall allows TCP 7420? Same VPN? |
| `pairing_not_active`   | No code on the agent, or it expired (10 min) or was burnt (5 wrong tries): `erebor pair` again                              |
| Not authorized         | Access revoked or agent key changed: pair again                                                                                   |
| `fingerprint_mismatch` | A different machine answers at that address, or the agent was reinstalled: verify, then pair again                                |
| `clock_skew`           | Fix the clock (NTP) on either computer                                                                                            |
| No history             | It fills while the app is open, one reading a minute                                                                              |

More: [Protocol](PROTOCOL.md) · [Simulation](SIMULATION.md) ·
[Security](../SECURITY.md#remote-management)
