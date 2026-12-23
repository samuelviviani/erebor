# Erebor TUI (`erebor monitor`)

A terminal console (ratatui + crossterm) that works in any terminal, SSH included. It talks
to the agent over the local socket, so it shows **the same state** as the app and the CLI:
this computer, and every computer it manages.

```bash
erebor            # opens the console (first run: guided setup)
erebor dashboard  # same thing (alias of erebor monitor)
```

If Erebor is not already running in the background, it starts. The logo shows for a moment
on open (any key skips it).

Three views: `1` **This computer**, `2` **Devices**, `3` **Log** (or Tab). The top two lines
are always there: the views (Devices with how many need attention, `⚠3`), then this
computer's state, coin, algorithm, `DEMO` and its live hashrate.

## 1 · This computer

```text
 ▲ EREBOR   1 This computer  2 Devices 13 ⚠3  3 Log                                v0.3.0
 ● Running  1h 02m 03s   Monero (XMR) · rx/0 · auto   4.25 kH/s
── Mining ──────────────────────────────────────────────────────────────────────────────
 Hashrate  4.25 kH/s                           Earnings  0.82 EUR/day  24.60 EUR/month
 Shares    148 ✓  2 ✗  1.3% rejected           Net       0.50 EUR/day  power 0.32 EUR/day
 Pool      ● xmr.kryptex.network:7029          Power     96 W
 Worker    rig01                               CPU use   balanced · 50% of threads
 Miner     XMRig 6.27.0
── Hashrate · 5 min · avg 4.24 kH/s · min 4.10 kH/s · max 4.31 kH/s ────────────────────
▆▆▆▆▆▆▇▇▇▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆
── Hardware · stop above 85 °C ─────────────────────────────────────────────────────────
                               TEMP     POWER    LOAD
 CPU                           67 °C
 GPU 0  RTX 3070               58 °C    120 W    98%
── Log · 3 for full screen ─────────────────────────────────────────────────────────────
 [12:01:05] pool   accepted (148/2) diff 120001 (41 ms)

 P pause   X stop   R restart   C coin   E power   Tab view   ? help   Q quit
```

- **Mining**: hashrate, shares, pool (● connected, ◌ connecting), worker, miner; estimated
  earnings per day and month, net after electricity (needs `energy.pricePerKwh`), power, CPU
  share.
- **Hashrate · 5 min**: the engine's last 5 minutes of readings (the same the app charts),
  with average, minimum and maximum: a drop or an unstable miner shows at a glance.
- **Hardware**: CPU and each GPU with temperature (yellow 15 °C below the limit, red at
  5 °C), power and load.
- `C` opens the **coin chooser**: Auto first, then what this computer can mine, best
  estimate first, with the measured hashrate; coins it can't mine are greyed with the
  reason. `E` cycles the **power** level eco → balanced → max. Both go through the engine,
  which validates them like the app does.

## 2 · Devices

Every device in this installation's list, **problems first** (errors, then warnings), the
same rows as `erebor status --all`:

```text
 8 devices · 7 online · 6 mining · 980 W   ⚠ 2 need attention
 net 2.10 EUR/day   7.32 kH/s rx/0 ×3   193.50 TH/s pearlhash ×2

   NAME            KIND    STATE        HASHRATE     ALGO       TEMP  POWER   NET/DAY  ISSUE
 ● rig-04          GPU rig offline      —            —          —     —       —        offline
   rig-02          GPU rig mining       67.50 TH/s   pearlhash  86°C  118 W   0.18     hot 86 °C
   rig-01          GPU rig mining       126.00 TH/s  pearlhash  61°C  160 W   0.47
── 1 marked · sort: problems first ─────────────────────────────────────────────────────
 rig-04  10.0.0.21:7420 · GPU rig · —
 ✗ the device does not answer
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
