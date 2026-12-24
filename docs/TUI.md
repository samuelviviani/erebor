# Erebor TUI (`erebor monitor`)

A terminal console (ratatui + crossterm) that works in any terminal, SSH included. It talks
to the agent over the local socket, so it shows **the same state** as the app and the CLI:
this computer, and every computer it manages.

```bash
erebor            # opens the console (first run: guided setup)
erebor dashboard  # same thing (alias of erebor monitor)
```

If Erebor is not already running in the background, it starts.

Three views: `1` **This computer**, `2` **Devices**, `3` **Log** (or Tab). The top line
is always there: the views, Devices with how many need attention (`⚠3`). It keeps your
terminal's own background and text color, light or dark. From December 1st to January 6th it
snows, only where nothing is written.

## 1 · This computer

![The console on a computer mining Pearl (simulated data)](screenshots/terminal-console.png)

```text
 Erebor    1 This computer    2 Devices 13 ⚠3   3 Log                             v1.0.0

 ● Running  1h 02m 03s   Monero (XMR) · rx/0 · auto
  ▄  █▀█   █▀▀ █▀█                          █ █   ▀▀█ █▀▀
 ▀█▀ █ █   ▀▀█ █ █                          ▀▀█   █▀▀ ▀▀█
     ▀▀▀ ▀ ▀▀▀ ▀▀▀  EUR/day net               ▀ ▀ ▀▀▀ ▀▀▀  kH/s
 0.82 EUR/day earned · 0.32 electricity · 24.60 EUR/month
╭ Hashrate 4.25 kH/s ──────── 5 min · avg 4.24 kH/s · min 4.10 kH/s · max 4.31 kH/s ╮
│⠤⠤⠤⠤⠒⠒⠒⠒⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠒⠒⠒⠒⠒⠒⠒⠒⠒⠒⠒⠒⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤⠤│
╰───────────────────────────────────────────────────────────────────────────────────╯
╭ Mining ────────────────────────────────╮╭ Hardware ─────────── stops above 85 °C ╮
│ Shares    148 ✓  2 ✗  1.3% rejected    ││ Power  96 W                            │
│ Pool      ● xmr.kryptex.network:7029   ││ CPU                 67 °C              │
│ Worker    attic                        ││ GPU 0  RTX 3070     58 °C  120 W  98%  │
│ Miner     XMRig 6.27.0                 ││                                        │
│ CPU use   balanced · 50% of threads    ││                                        │
╰────────────────────────────────────────╯╰────────────────────────────────────────╯
 Log
 [12:01:05] pool   accepted (148/2) diff 120001 (41 ms)

 P pause   X stop   R restart   C coin   E power   Tab view   ? help   Q quit
```

- **On top**: what a day leaves after electricity (needs `energy.pricePerKwh`; without it,
  what it earns) and the speed. In a terminal under 22 rows they are plain text.
- **Hashrate**: the engine's last 5 minutes of readings (the same the app charts), with
  average, minimum and maximum: a drop or an unstable miner shows at a glance. Left out when
  there is no room for it.
- **Mining**: shares, pool (● connected, ◌ connecting), worker, miner, CPU or GPU share.
- **Hardware**: power, CPU and each GPU with temperature (yellow 15 °C below the limit, red at
  5 °C), power and load.
- `C` opens the **coin chooser**: Auto first, then what this computer can mine, best
  estimate first, with the measured hashrate; coins it can't mine are greyed with the
  reason. `E` cycles the **power** level eco → balanced → max. Both go through the engine,
  which validates them like the app does.

## 2 · Devices

![Every computer in one list, problems first (simulated data)](screenshots/terminal-devices.png)

Every device in this installation's list, **problems first** (errors, then warnings), the
same rows as `erebor status --all`:

```text
 8 devices · 7 online · 6 mining · 980 W   ⚠ 2 need attention
  ▄  ▀▀█   ▀█  █▀█
 ▀█▀ █▀▀    █  █ █
     ▀▀▀ ▀ ▀▀▀ ▀▀▀  EUR/day net
 7.32 kH/s rx/0 ×3   193.50 TH/s pearlhash ×2

   NAME            KIND    STATE        HASHRATE     ALGO       TEMP  POWER   NET/DAY  ISSUE
▌✓ office          PC      ● offline    —            —          —     —       —        offline
   gaming          PC      ● mining     67.50 TH/s   pearlhash  86°C  118 W   0.18     hot 86 °C
   studio          PC      ● mining     126.00 TH/s  pearlhash  61°C  160 W   0.47
╭ office ────────────────────────────────────────────── 1 marked · sort: problems first ╮
│ 10.0.0.21:7420 · PC      · —                                                          │
│ ✗ the device does not answer                                                          │
╰───────────────────────────────────────────────────────────────────────────────────────╯
```

- Totals on top: devices online and mining, power, net per day, hashrate per algorithm.
- The detail under the table is the row under the cursor: address, hardware, OS, version,
  coin, pool, shares, and its error in words.
- `Space` marks a device, `a` marks every device shown (again: none). `S` `X` `R` start,
  stop or restart the marked devices, else the one under the cursor; one result line says
  how many worked and names the first that didn't. **Stopping or restarting more than one
  device asks for `y` first**; any other key cancels.
- `/` filters by name, address, algorithm, coin or kind (Enter keeps it, Esc
  clears it). `o` sorts by problems, name, hashrate, temperature or net per day.
- Below 110 columns, kind and algorithm leave the table (the detail still shows them).

With the agent running, the list streams from its device controller. When the desktop app
owns the engine instead, the console reads the same registry itself and polls every device
every 10 s.

## 3 · Log

The engine log, full screen. `↑` `↓` `PgUp` `PgDn` scroll, `Home`/`End` oldest/newest.

## Keys

| Key                                     | Where      | Action                                                         |
| --------------------------------------- | ---------- | -------------------------------------------------------------- |
| `1` `2` `3`, Tab                        | everywhere | this computer · devices · log                                  |
| `?`                                     | everywhere | help (any key closes it)                                       |
| `Q`, `Esc`, `Ctrl-C`                    | everywhere | quit **without stopping mining**                               |
| `S` `X` `R`                             | computer   | start · stop · restart mining                                  |
| `P`                                     | computer   | pause / resume (only if the miner supports it)                 |
| `C`                                     | computer   | choose the coin                                                |
| `E`                                     | computer   | power: eco → balanced → max, processor and graphics card alike |
| `↑↓` `j` `k` `PgUp` `PgDn` `Home` `End` | devices    | move                                                           |
| `Space` / `a`                           | devices    | mark one / all shown                                           |
| `S` `X` `R`                             | devices    | start · stop · restart marked (else current)                   |
| `/` · `o`                               | devices    | filter · sort                                                  |

The bottom line shows only the keys that make sense now (`P` only if the miner can pause);
on a narrow terminal the least needed go first. Every action is verified: the status line
says `done`, `already …` or the error (for example `wallet_missing`).

## Behaviour

- This computer refreshes every second, the device list every 3 s while it is shown;
  resizing is handled (≥ 76 columns: two columns; below: one; very small terminals are
  clipped without errors).
- Values that aren't available show as `n/a` or `—` (temperature, power, earnings without a
  price): never estimated. Power is the measured draw of the hardware that mines.
- Agent unreachable: an "Offline" screen with the command to start it; it retries every
  second.
