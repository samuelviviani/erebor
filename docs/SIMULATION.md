# Simulation

Managing several computers can be tried without having them. Simulated devices are always flagged
(`simulated: true`, "Simulated" badge), and
their data never mixes with real data: demo agents use the demo database.

## Demo mode in the app

With demo mode on (first start → "Try demo mode", or the app's Settings → Demo mode), the
Devices section shows simulated computers: the layout below, paired automatically,
with a week of made-up history so the charts and totals are populated, alerts included (the
offline server). It lives in its own registry (`<data dir>/demo-fleet/`,
recreated at every start) and never mixes with real devices: turning demo mode off shows the
real list again, unchanged. Everything in it is marked "Simulated".

## `erebor sim`: several computers in one command

```bash
cargo build -p erebor-cli
target/debug/erebor sim --pair          # pairs everything into this computer's Erebor
# open Erebor Desktop → Devices, or:
target/debug/erebor devices
# Ctrl-C stops the simulation and removes the simulated devices (--keep keeps them)
```

It starts, on `127.0.0.1` (ports from `--base-port`, default 17420):

| Name                       | What                                               |
| -------------------------- | -------------------------------------------------- |
| sim-pc-1, sim-pc-3         | agents mining with the demo miner                  |
| sim-pc-2                   | agent, idle                                        |
| sim-gaming-1, sim-gaming-2 | agents mining with the demo miner                  |
| sim-server                 | agent shown as a server, idle                      |
| sim-offline                | agent paired and then shut down (offline handling) |

Without `--pair` it prints each agent's address and pairing code, to try the pairing flow by
hand (`erebor devices add 127.0.0.1:17421 --code …`, or the app's Add device).

What to try: start/stop/restart on a selection, revoke the controller on an agent (`erebor-agent --data-dir <its folder>
revoke …`) and watch it turn unauthorized, stop the simulation and watch devices go offline
and the alerts appear.

## Real agents together with simulated ones

Real agents on Linux or Windows pair the same way; they appear next to the simulated ones
without the badge.

## Browser-only UI

```bash
pnpm --filter @erebor/desktop dev
# http://localhost:1420/?demo&devices&cfg={"defaultView":"devices","mineHere":false}
```

`?devices` adds simulated devices to the UI's mock backend (`src/dev/mockFleet.ts`). `?page=device&device=agent:rig1` opens one device's page.

## Automated tests

```bash
cargo test --workspace                       # unit + integration (agents, pairing)
cargo test -p erebor-cli --test e2e          # real binaries: agent ↔ CLI controller
cargo test -p erebor-core --release -- --ignored load --nocapture   # scale measurement
pnpm --filter @erebor/desktop test           # UI flows against the mock backend
```

## Docker

Not provided: `erebor sim` runs the same layout in one process with no container runtime.
Real multi-host tests use real agents installed with `scripts/install-agent.sh`.
