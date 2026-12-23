# Managing devices

Erebor can mine on this computer **and** manage other computers, servers and mining
rigs from one dashboard. Both work at the same time; the first-start choice ("Start
mining" / "Manage devices") only decides the setup you see first and the main screen
(Settings → Devices → Main screen switches it, nothing is lost).

No account, no Erebor server: the desktop app (or the CLI) talks directly to each device.

```text
 Erebor Desktop / erebor CLI  (controller: registry, dashboard, alerts)
        │  TLS 1.3, mutual certificates pinned at pairing, port 7420
        └──────────────► erebor-agent  (PC / server / rig: mines locally, keeps mining offline)
```

## Always-on controller (farms)

The controller (registry, live state, samples, alerts and their messages) runs where Erebor
runs. With the desktop app alone, that is while the app is open. For a farm, run it all the
time on a box that stays on, usually a small Linux machine on the farm's network:

Install the agent as a service ([AGENT-LINUX.md](AGENT-LINUX.md): `install-agent.sh`, systemd;
[AGENT-WINDOWS.md](AGENT-WINDOWS.md)). The agent runs the engine and the controller; add the
farm's machines with `erebor devices …` on the box, or from a laptop (below).

- Alerts reach Telegram and a webhook from the agent itself (Settings → Notifications on that
  box, or `erebor settings set notify.telegramToken …`), one message per burst.
- A desktop app on the same box uses the agent's controller instead of opening its own.
- **From a laptop or phone:** pair the box as a computer (Devices → Add), then Settings →
  Devices → _Devices managed by_ → the box. The Devices pages then show the farm, with
  every action going through the box (TLS, mutual certificates, audit log on the box). The
  box's registry export/import stays local.

## Device types and states

| Type                               | How Erebor reaches it                  |
| ---------------------------------- | -------------------------------------- |
| This computer                      | in-process (or its local agent)        |
| Computer, Server, GPU rig, CPU rig | `erebor-agent` on that machine, paired |

Connection: `online`, `offline`, `connecting`, `unreachable` (wrong address or not an
Erebor agent), `unauthorized` (not paired, or access revoked).
Mining: `idle`, `starting`, `mining`, `stopping`, `error`, `maintenance` (miner install
in progress).

Values a device doesn't report are shown as "—" (`null` in JSON), never estimated.

**Only managing other devices** (main screen "Devices" and this computer never set up for
mining): the sections about mining here (Home, its coin, power and electricity,
this PC's row) are hidden; Settings → Devices → "Set up mining here" brings them back.
**Demo mode** fills the Devices section with simulated devices and history
([Simulation](SIMULATION.md#demo-mode-in-the-app)).
Simulated devices (demo agents) are always marked **Simulated**.

## Add a computer (pairing)

1. On the other computer, install the CLI and prepare it for pairing:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/samuelviviani/erebor/main/scripts/install.sh | sh -s -- --agent
   ```

   If Erebor is already installed, run `erebor agent setup`. It starts the agent if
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

Click it again, or "Open", for everything about it: payouts,
electricity, sensors, notifications. A computer that doesn't answer keeps its recorded day and says why, with a way to try again.

## Energy and profitability

A computer has one electricity price: its own Energy settings (price, bands, dynamic tariff,
solar), the same one its Home uses, so the two always agree. Cost = measured (or estimated)
power × 24 h × price. Revenue is the computer's own estimate from current network data, after
pool and miner fees. None of these figures is a guaranteed income: the pool balance is what you are paid.

Samples are stored once a minute while the app is open (`controller.db`), averaged into
15-minute rows after two days, deleted after the retention (30 days by default).

## Alerts

Device offline / back online, not authorized, miner crashed or stopped, temperature above
its limit (its own maximum temperature), hashrate below its
recent average (30%), power above it (50%), rejected shares (5%), pool not connected, agent
update available, plus the alerts each agent raises itself. Each alert fires once per device
and then waits for the cooldown (30 min). The thresholds are each computer's own,
in its Settings ("When to warn", stored in its config as `alerts`).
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
erebor devices status | inspect rig-01 | logs rig-01
erebor devices rename ID NAME | remove rig-01
erebor devices events | export > devices.json | import devices.json
erebor start --device rig-01 | stop -d rig-01 -d rig-02 | status --all
```

Exit codes: 0 ok · 1 failed · 2 usage · 3 local agent unreachable · 4 some devices failed.

## Troubleshooting

| Shown                  | Check                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unreachable / offline  | Agent running (`erebor-agent status`)? Remote control on (`erebor-agent init`, then restart)? Firewall allows TCP 7420? Same VPN? |
| `pairing_not_active`   | No code on the agent, or it expired (10 min) or was burnt (5 wrong tries): `erebor-agent pair` again                              |
| Not authorized         | Access revoked or agent key changed: pair again                                                                                   |
| `fingerprint_mismatch` | A different machine answers at that address, or the agent was reinstalled: verify, then pair again                                |
| `clock_skew`           | Fix the clock (NTP) on either computer                                                                                            |
| No history             | It fills while the app is open, one reading a minute                                                                              |

More: [Protocol](PROTOCOL.md) · [Simulation](SIMULATION.md) ·
[Security](../SECURITY.md#remote-management)
