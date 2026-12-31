# Changelog

## [Unreleased]

## [1.3.0] - 2026-12-31

Erebor now tells the project how much is mined and on which cards, never by whom.

- Erebor now sends the project anonymous usage counts, every 15 minutes while it runs: version, system, whether it is mining, the time mined per coin, and each graphics card's model with the speed, draw and temperature measured while it mines. No identifier of any kind, wallet, computer name or pool account goes with them, and what was mined before this version is not sent. Always on, except in the demo. The code is `crates/erebor-core/src/engine/usage.rs`.
- SRBMiner 4.0.1: faster Pearl on AMD, more efficient on GeForce 50, faster Quantus, Qubitcoin and Decred, according to its authors.
- New miner versions no longer wait for a new Erebor: it looks for them every 6 hours and installs a stable release a day after it comes out, checked against the SHA-256 published by GitHub. If it keeps crashing or never reaches a speed, Erebor goes back to its own version by itself. "Update miners automatically" still turns it off.
- Fewer files in a release: one installer per system, and the terminal binaries that `install.sh` and the updates download. The separate `.sig` files, read only by `erebor` up to 0.1.5, are gone.

## [1.2.0] - 2026-12-30

Outside its mining hours a computer can now sleep, fans still, and wake by itself when they start.

- Hibernation, on Linux and Windows: outside its mining hours a computer can power off with everything kept (fans still, almost no draw) and wake by itself when they start. Never while someone uses it, and with a minute to say no. Also at once, from Home or with `erebor hibernate`, and a computer on a network cable can be woken from another one on the same network ("Wake up", `erebor devices wake`).
- A Linux computer without a swap to hibernate to sleeps in memory instead: fans still, a few watts.
- `erebor schedule 22:00-07:00 --sleep` sets the hours, the days and the sleep in between with one command; `erebor sleep` does it now.
- Mining hours also end mining that was started with the computer, or by hand during them: it used to go on until stopped.
- While it mines, a computer no longer goes to sleep by itself.
- `erebor pair` shows the code to manage a computer from another one, and starts what it needs. It replaces `erebor agent setup` and `erebor agent pair`, which are gone.
- Fewer notifications: changes of state (resumed, waiting, back online, coin switched, miner restarted or updated) and what Erebor fixes by itself are no longer told, a problem that lasts is one line and is sent again only after 6 hours. New: when the miner keeps crashing and Erebor gives up restarting it, it says so.
- New coins for graphics cards: Decred and Qubitcoin. No pool turns them into Bitcoin, so each needs your own wallet for it, in Payouts; the automatic choice picks them only then, and only when they leave more than the others.
- `erebor payout --balance` and typing in a balance are gone: what the pool measures or credits takes their place. A balance typed in before no longer counts.
- Gains have no "+" any more: only a loss has its sign.
- "≈" marks every amount no pool has credited: forecasts, and what Erebor works out itself. In the app, the tray, the terminal and the monthly notification.

## [1.1.0] - 2026-12-27

What a computer can earn is now the first thing Erebor says, and Earnings shows how far the next payout is.

- The first screen answers "What can your computer really earn?" before asking for a wallet or installing anything: the net of a month at today's market, large, with the electricity price and the hours a day beside it. A loss is shown as a loss, a few cents as a few cents. Every figure says whether it is measured or typical for the model, that the draw is the graphics card's and not the whole computer's, and up to what price per kWh it pays. What nobody knows (a new card, no price, no market data) is said, never counted as zero.
- The same estimate stays in a computer's window, under Electricity, and gets more accurate as the computer mines. In the terminal: `erebor estimate`, also before any setup; `erebor onboard` shows it first.
- For a computer that stays on only to mine, the watts of the rest of it can be added: they count in every cost.
- Earnings has the next payout: balance, minimum, what is missing and about when. unMineable, 2Miners, MoneroOcean, SupportXMR and own wallets on Kryptex give the real balance. A Kryptex account, HeroMiners and WoolyPooly don't: there it is Erebor's estimate, called that, and the balance read on their site can be typed in. Computers paid to the same wallet are never counted twice. In the terminal: `erebor payout`.
- A notification when the minimum is reached, and another one when the pool says it sent a payment.
- Earnings says what was earned in all under the month's figure, and draws the month as a line, a point a day, instead of bars.
- In a computer's window Advanced is a small button at the top instead of a row at the bottom: its options slide in, and Escape goes back.
- A second click on a computer's line on Home unfolds under it the live charts of what it mines with, graphics card or processor (load, temperature, draw, speed), instead of opening its window. The window keeps the limits and no longer has the charts.
- What needs attention, under the page, and the bell are about every computer together, not only the picked one: also problems from before the app was opened, and a computer found offline. More than three open with a click.
- A computer set to only manage the others no longer shows a code to be added elsewhere: "Show my code" appears once it mines. Mining here is turned on from Add a computer and stopped from the computer's own window: the app's settings are only about the app.
- The small chart in Home's panel is the live hashrate of the last 5 minutes, on a scale where a drop shows, instead of the day's average.
- Good news is said under the page too, for every computer: a graphics card earning what it should, a coin that earns more, the best power limit found, a payout reached or sent. They leave the panel on the right.
- 43 currencies instead of two, for the electricity bill and for every amount. Past costs follow when the bill's currency changes, and dynamic tariffs work outside the euro.
- The setup is two screens: what the computer can earn, and where earnings go. The mining programs install themselves on Home, and the first Start explains the coin, the power level and the rules right where they are.
- MacBooks: Erebor reads what the whole computer draws, so electricity is measured there too. Where nothing says it, the first screen asks for the watts right beside the price.
- In the setup the main button is always the last one, in the same place.
- Miner updates: a computer that mines all day now restarts on the new version by itself, instead of waiting for a stop that never came. Advanced has "Check now" and "Update now", which work while mining too.
- Advanced is shorter: each miner says what it mines, the Monero pool is one choice, checked at once. The benchmark is only in the estimate, and exporting the settings as JSON is gone.
- The miner's log opens from its session in Earnings, live or after it ended (the last 50 sessions keep theirs), with the problems in evidence.
- An app that only manages other computers and has none yet shows only that: how to add the first one, with the field for its code right there.
- "Erase and start over" is in the app's settings, and says what goes and what stays before doing it. Warning thresholds and Telegram are no longer in a computer's window: what was set stays, and `erebor config set` changes it.
- Adding a computer is one step: type or paste its code and it pairs by itself, with nothing else to press.
- The December snow falls behind the figures, fainter, and on Earnings too.
- The menu bar panel is new: solid, in the app's own theme, with "Open Erebor" at the top and what matters in one card. Start and stop, a break, the power level and the two rules are right there. Another computer unfolds under its line with its temperature against the limit, speed and draw, and is started or stopped from there.
- A computer with a graphics card and graphics built into its processor shows the card's hashrate and its chart again. The built-in graphics, which don't mine, are one small line.
- The menu bar icon is a solid pickaxe, the logo's, instead of two thin strokes.
- macOS: a right click on the menu bar icon only offers to quit Erebor; everything else is in the panel.
- macOS: "Hide from the Dock" in the settings keeps Erebor in the menu bar only, also with its window open.
- macOS: with its window closed Erebor leaves the Dock and goes on from the menu bar.
- Fixed: with two screens of different scale the menu bar panel opened in the middle of the screen instead of under its icon.
- The first screen no longer offers the demo: it is turned on in the app's settings.
- The December snow looks like a cartoon's: round flakes of every size that sway as they fall, and now and then a crystal.
- Erebor speaks English only: Italian is gone. Settings and history stay.
- Fixed: a coin's pool fee was Kryptex's even when it was mined on another pool.
- Fixed: market data that could not be refreshed looked new. It keeps its real time, and Erebor tries again after a minute instead of ten.
- Fixed: leaving demo mode kept its simulated prices until the next refresh.
- Without a power sensor the electricity of a graphics card is now estimated from its model, and marked as an estimate, instead of left out.

## [1.0.2] - 2026-12-24

Erebor is now for one thing: earning crypto with the graphics card of the computers you own. Nothing you use changes.

- The first screen, the command line help, the installer and the documentation speak to people with a gaming PC or a desktop, not to mining farms.
- New logo: a pickaxe cracking a mountain, white on black. While Erebor opens, it mines.
- On a computer that only manages the others, the snow and the other animations no longer stand still.
- The miner's log is readable again in the console, in `erebor logs` and in the app: SRBMiner's color codes (`[0m`, `[1m[40m[32m`) no longer show up in the text.
- A computer with several graphics cards is a computer like the others: the "GPU rig" and "CPU rig" types are gone. Computers already in the list keep their history.
- The code to pair a computer no longer comes with a QR for the phone app, and alerts are no longer pushed to phones through Expo: there is no phone app. Telegram and the webhook stay.
- `erebor sim` and the demo show gaming PCs instead of rigs.

## [1.0.1] - 2026-12-24

- Mining no longer slows down while the app's window is open: the snow and the other endless animations rest while this computer mines (they shared the graphics card with the miner, and could halve its speed on a large screen).
- No more false "limit not applied" warning right after changing the graphics card's power limit: the card's old reading was compared with the new limit.
- Linux: the graphics card's power limit is applied also where another sudo rule asks for the password (Erebor's rule is now read last), and Erebor asks for permission again when the one it has does not work. Run `erebor gpu allow` once more on a computer where the limit was ignored.

## [1.0.0] - 2026-12-24

The first stable release: a new app and console, fewer things that do more, and no feature that was never tried on real hardware. ASICs are no longer supported.

Updating keeps your settings, wallets and history. Computers managed from one another should all be updated: an app still on 0.3.0 may not open the settings of a computer already on 1.0.

- A new desktop interface. Two places instead of eight menu entries: Computers shows today on one line per computer (what it mined, what it will by its own rules, the electricity price and what the day leaves), with the picked computer's controls beside it; Earnings has a bar for each day of the month, with every computer's revenue and electricity. Everything about a computer opens in one window.
- Antivirus: the app explains calmly why every miner gets flagged, and when an antivirus blocks one (also long after setup) it notifies you and the Dashboard unblocks it: Defender exclusion, verified download again, mining resumes. Other antivirus products get their own steps and the folder to allow.
- The automatic coin choice counts electricity: it ranks coins by what is left after the energy they take, and switches when the gain is worth 10% of what the current coin brings in. Without an energy price nothing changes.
- A slowdown no longer becomes the normal speed: the reference stays, the miner restarts once, and a drop that lasts half an hour is reported, also above 70%.
- A speed far below what the card usually does (clocks locked for another coin) is flagged and no longer rules the coin out; `erebor coins remeasure` or the coin's row measures it again.
- Cancelling the power search puts the previous limit back at once.
- Administrator rights are asked for when needed: setting a power limit, starting the search or starting to mine with a limit asks for the permission there and then (Linux), and a limit allowed later applies without a restart.
- `erebor gpu`, `gpu limit` and `gpu tune`; `erebor coins` shows the coins this computer can mine, best first, and sums up the others by reason; `erebor status` and the console say when mining is slow, waiting or ignoring the limit. Every error is a sentence with its fix, never a bare code.
- `E` in the console changes the graphics card's level too.
- SRBMiner 3.9.9.
- A settings file that can't be read is kept as `config.json.broken` instead of being replaced by the defaults, wallets included.
- One name per computer: the one in the list is also its name on the pool (letters and digits). A pool name chosen before becomes the computer's name if that was never changed.
- What a computer is (PC, server, rig) is worked out from its hardware: the type to choose and `devices add --kind` are gone.
- "Mine now" when a rule makes mining wait: it ignores the rules for 1 to 24 hours, then they count again. Computers with an older Erebor need the update first.

Simpler, with less that was never tried on real hardware:

- Four coins, the ones that earn the most on current hardware: Pearl, Quantus and Conflux on the graphics card, Monero on the processor. The others and cpuminer-opt are gone; a saved choice of one returns to automatic, its wallet and pool are dropped from the settings.
- ASIC support is removed: it was never tested on a real machine. ASICs already in the device list disappear with their history, and their saved logins are deleted.
- Device groups, tags and mining profiles are removed (`erebor groups`, `erebor profiles`, `--group`, `devices tag`, CSV import, "Change settings" on a selection). Pick a computer to change its settings; all of them can be started or stopped at once.
- Smart plug readings, solar panels and the winter heating credit are removed. Time-of-use prices and dynamic tariffs stay.
- Quiet hours for notifications are removed.
- Earnings are no longer deleted after 90 days: older samples become 15-minute averages with the same totals, and Earnings goes back 12 months. The history of the managed computers can be kept for good too; how long is picked from a menu.
- Exporting and importing the list of computers is removed (`erebor devices export`, `import`): on another computer every one had to be paired again anyway. So is choosing which computer manages the others.
- A coin opens in its own row instead of a side panel: where its earnings go, its pool and the automatic choice, saved as they are changed (an address only once it is valid). What it takes is listed only when something is missing.
- The terminal console looks like the app: what a day leaves and the speed in big figures, a line for the last five minutes, cards, the terminal's own colors. The logo at launch is gone, a view opens at once, and at Christmas it snows there too.
- A computer's settings open from its name on top of Home's panel, instead of a bar under it.
- One command for each thing. Gone: `erebor mining …` (use `start`, `stop`, `status`…), `device` (`config set name <NAME>`), `devices status` (`status --all`), `devices logs` (`logs <DEVICE>`) and `hardware` (`doctor`, `gpu`). Scripts that use them need the new spelling.
- One currency for every amount, picked on the big figure of Home or Earnings and converted at the current rate, instead of two settings. The electricity bill keeps its own, picked beside the price.
- A new first setup, one screen per step with the app's own controls and a picture that follows what you choose: it also asks the electricity price and whether to mine only when it pays or when the computer is idle. The quick tour is gone. New installs start in the dark theme.
- Demo mode is in the app's settings, not in a computer's: it simulates the whole app.

## [0.3.0] - 2026-12-05

- One field for payouts: a Kryptex ID or any address. Erebor works out whether it is the main payout (BTC, or LTC/DOGE/USDT via unMineable) or the wallet of the coin to mine, and asks which coin when a format fits several.
- Fewer coins: QTC, FIRO, ZANO, XNA, KLS and RXD are gone; saved choices of them return to automatic. The thermostat is removed.
- Coins opens with the coin mining now and the next in line; the coin choice is one card.
- Lighter at idle: pages stop polling while the window is hidden, charts keep the last 5 minutes with no hole, one nvidia-smi streams the cards' readings, and connections to other computers are reused.
- An ASIC told to sleep, restart or reboot stays quiet instead of raising an outage alert; an agent that shuts down cleanly shows offline without an alert.
- Max on the graphics card gives it back its stock power limit.

- A simpler sidebar: Home, Earnings, Coins and Computer under the picked computer, Devices above, and one Settings page (the computer's own settings and energy, then the app's) instead of Energy, Settings and App settings.
- Energy curtailment for ASICs: they sleep (or go to low power) while a kWh costs more than a limit, and resume when it falls back.
- Clicking a computer among the devices opens its Home; its name, removal and details moved to its Settings and Home.
- ASIC control without custom firmware: Antminers through their web interface (restart, pools, sleep/wake, low power, locate LED) when the CGMiner API is read-only, and WhatsMiners through their API 2 (the same, after turning the API on). Start/Stop on an ASIC now wakes it or puts it to sleep; low/normal power for many machines at once. The farm's ASIC logins are set once (Settings → Devices, `erebor devices login`). Not yet verified on real machines.
- Adding a farm: search several networks at once (subnets, ranges and addresses, up to 4096 addresses) and add every machine found in one click; or import the machines from a spreadsheet (CSV: address, name, group, tags, price, gateway), also with `erebor devices import farm.csv`.
- Always-on device controller: `erebor agent` now also runs the device controller (live state, history, alerts, Telegram/webhook), so a farm's box keeps watching with no window open. A desktop app on that computer uses it; a laptop or phone paired with it can pick it in Settings → Devices → "Devices managed by" and manage the farm from anywhere.
- Licence: Erebor moves from the Erebor Source-Available License to the Business Source License 1.1. Free on up to 10 devices with the official releases and the fee enabled; larger setups need a commercial licence. Each version becomes open source (GPLv3 or later) four years after its release. Releases up to 0.2.1 keep the licence they shipped with.
- The desktop app's controls are rebuilt on one component set (shadcn/ui): selectors, menus, dialogs, charts and tooltips look and behave the same everywhere.
- Notifications open in a panel above their sidebar entry instead of a page; each can be deleted, or all at once.
- The temperature in Earnings is the mining part's (the graphics card for a GPU coin), no longer always the processor's. Samples recorded before keep the processor's reading.
- Notifications to a Telegram bot and to a webhook (JSON POST: Home Assistant, Slack, Discord, ntfy…), next to desktop notifications and paired phones. Problems of the managed devices are sent from the controller in one message per burst: a power cut that takes 50 machines offline is one message, not 50.

## [0.2.1] - 2026-12-02

- Devices outside your home network: a computer paired with this one stays reachable from anywhere, with no VPN, port forwarding or server of ours (direct encrypted connection, relayed when the networks don't allow it; the relay sees only ciphertext).
- Pairing by code alone: type the code the other computer shows, no IP address. The "Add device" window is redesigned; "Show code" lets this computer be added from another one, with a countdown.
- ASICs are found automatically on the local network (or the network of a chosen computer) and added with one click; adding by address stays as a fallback.
- One electricity price per computer: the one in its Energy settings, used by its Home and by the Devices page alike. Device, group and global prices now apply to ASICs only.
- Home says when the heating credit lowers the electricity cost (for example to 0 in winter).
- A computer's device page is an overview with buttons to its Settings and Energy; type, group and tags moved to its Settings.
- Alert limits belong to each device: a computer's in its Settings ("When to warn", temperature on its Computer page), an ASIC's on its page. They are no longer in App settings.
- The unsaved-changes bar slides away when saved or reset, without a "Changes saved" message.
- Launch window: Erebor checks for an update first, then opens the main window already filled in.
- NVIDIA power limit set by Erebor itself, after a one-time administrator approval (Linux) or the UAC prompt (Windows).
- Home: the last hour of speed and live figures beside it; it says when something outside Erebor slows mining down.

## [0.2.0] - 2026-12-01

- Devices page redesigned: one line says what needs checking, live figures in one band with what they are made of, devices to check listed first with the reason in words, start/stop from the row.
- Device page redesigned: the reason it needs checking next to its state, the same figures band, mining and hardware side by side, organisation and activity as compact rows.
- With more than one device the app opens on Devices, reachable above the computer's panel.
- A computer can be set to manage the others only (Settings → Devices): it never starts mining, from anywhere, and is listed greyed out.
- Settings split in two: App settings (bottom of the sidebar) and each computer's own Settings (under Earnings).
- Home: whether the graphics card earns what that model usually does, and a one-time offer of the efficiency search.
- `erebor power` drives the CPU and the GPU alike; `max` also drops a GPU power limit.
- GPU miners quit cleanly, so the card's stock power limit is restored (Linux and macOS).
- Charts keep each computer's readings while another one is shown; the computer's panel animates on switch.
- The window opens at 1168×704 and can't be shrunk below 1100×640.
- Groups and mining profiles are no longer tabs: make a group from the selection bar or a device's page, act on it from the list filtered to it; "Change settings…" applies a setup to a device or a selection, optionally saved as a profile.
- All devices shows the estimated monthly revenue of every device (in money, not coins); the row's start/stop key is the same as the top bar's.
- The top bar shows the picked computer and its mining only on that computer's sections.
- "Stop for…" offers 5, 15 and 30 minutes, 1 hour and 24 hours.
- Home figures never get cut: side by side while they fit, one under the other in a narrower window.
- The window's content no longer scrolls or bounces as a whole with the trackpad.

## [0.1.10] - 2026-11-29

- Pick a computer at the top of the sidebar: Home, Coins, This computer, Energy, Earnings and Settings then show and control that computer through its agent.
- macOS menu bar panel: click the pickaxe for status and quick controls without opening the window.
- New installer artwork for Windows (NSIS, English and Italian) and the macOS DMG.
- `erebor --help` lists the everyday commands; `erebor advanced` lists the rest by topic.
- XMRig 6.27.0 and SRBMiner 3.9.2.
- Add `erebor agent setup` and an `--agent` installer mode for one-step pairing, including a running miner without interruption.
- Configure UFW for trusted local networks on Linux and improve LAN discovery when broadcast is blocked.
- Refine the Devices controls, filters, tags and pairing dialog.
- Align project metadata with the Erebor Source-Available License (ESAL).

## [0.1.9] - 2026-11-28

- Pair a desktop computer directly from Devices using a one-time code, without installing the terminal agent.
- Search the local network when adding a computer, with manual address entry in advanced options.
- Detect supported device types on pairing and simplify agent setup with `erebor-agent setup`.

## [0.1.8] - 2026-11-27

### Added

- System notifications (macOS, Windows, Linux) for problems: miner crashed or not responding, overheating, hashrate drops, pool failover, and on other devices offline, not authorized, miner stopped, high temperature or power, rejected shares. Also while Erebor sits in the tray; not while its window is in front (the app shows them) or in demo mode.
- Device management: Erebor Desktop and the CLI manage other computers, servers, GPU/CPU rigs and ASICs next to this one. First start asks "Start mining" or "Manage devices" (both stay available; Settings → Devices switches the main screen).
- Remote control for `erebor-agent` (opt-in, `erebor-agent init`): TLS 1.3 with mutually pinned certificates, pairing with a one-time 10-minute code (`erebor-agent pair`), revocation, key rotation, audit log, rate limiting, timestamped requests, LAN discovery that can be turned off. Mining stays on each device when the controller is closed.
- Devices dashboard: totals, hashrate per algorithm (never summed across algorithms), power, estimated revenue, electricity and net per day, 1 h/24 h/7 d/30 d history, search, filters, grouping, table or cards, multi-select with confirmed bulk actions and per-device results; device page with configuration, log and operations history.
- Groups (with their own electricity price), tags, mining profiles applied to devices, groups or everything after a compatibility check, with rollback when mining doesn't start.
- ASICs: CGMiner/BMMiner (Antminer) and btminer (WhatsMiner, read-only) adapters with capability detection; pool change via wallet.worker; agent as ASIC gateway; explicit private-subnet scan. Unverified on physical hardware.
- Alerts with thresholds, deduplication and cooldown; statistics compacted after two days and deleted after the retention.
- CLI: `erebor devices`, `groups`, `profiles`, `mining … --device/--group/--all`, `agent init|pair|controllers|revoke|disable`, `sim`; exit code 4 for partial failures.
- Demo mode also shows device management, filled with simulated devices, a week of history and alerts, in a registry of its own (never mixed with real devices).
- Managing only other devices hides this computer's mining sections until mining here is set up (Settings → Devices).
- `erebor sim`: simulated agents, rigs, ASICs (hot, read-only, broken), a gateway and an offline agent in one command.
- Agent installers: `scripts/install-agent.sh` (Linux systemd service with its own user, macOS LaunchAgent) and `scripts/install-agent.ps1` (Windows scheduled task as LOCAL SERVICE); the release `erebor` binary acts as `erebor-agent` through a link; Windows CLI binary in releases.
- Code reorganised for easier changes: the engine, the device controller and the `erebor` CLI are split into one file per responsibility (`engine/`, `controller/`, CLI command modules), translations into `i18n/it.ts` and `i18n/en.ts`; `CLAUDE.md` maps where things live. No behaviour change.
- Graphics card modes: Eco, Balanced, Performance or a custom share on Home also when mining with the GPU, separate from the processor's mode, for people who work on the PC while it mines. SRBMiner lowers `--gpu-intensity`; lolMiner has one lighter level (`--screen`). Default stays full power.
- Notifications page in the sidebar (with an unread badge): this computer's problems and the other devices' alerts in one list, plus where they are sent (desktop notifications, quiet hours, monthly summary, Telegram, with a test that sends a real system notification) and, with devices, when they are raised.

### Changed

- Sidebar order: Home, Coins & wallets, This computer (was "Computer"), Energy, Devices, Earnings. Groups and mining profiles are tabs of Devices instead of separate sections.
- Devices: one chart with axes and a hover readout, driven by tabs that show the current power, net, revenue, electricity, temperature and hashrate per algorithm (replaces the tiles and small charts); online/offline/mining/problem counts sit in the list filters.
- Earnings: the period written as a sum (mined − electricity = net), running totals in the chart, sessions as a table.
- First start: English, without the language switch (Settings still has it); the last step shows the choices with icons, lets you pick the mode and says when mining stops by itself.
- The top bar moves the window from any empty spot (double click zooms), also on the first-start screens.

### Fixed

- Device history no longer drops at the end of every chart: the bucket still filling is left out.

## [0.1.7] - 2026-11-25

### Added

- Main payout in Litecoin, Dogecoin or USDT (TRC20) through unMineable, for experienced miners (Coins & wallets › change payout; CLI: `erebor wallet set LTC:…`). Their payout thresholds are far lower than BTC's 0.00075 BTC, so the first payout comes in days.
- Optional donation in Settings › Support Erebor: 1–3% of mining time on top of the 2%, off by default and never charged on past time.
- Tips can be hidden with ×; a hidden tip comes back only when the advice changes.
- unMineable payouts carry Erebor's referral code (lower pool fee for you, a small share for the project paid by unMineable); the Kryptex sign-up link is Erebor's Kryptex Pool referral. Both are disclosed in the app and on the fees page.
- More coins: Firo, Zano, Neurai (SRBMiner), Beam, Karlsen, Radiant (lolMiner), Iron Fish (SRBMiner, 0% miner fee) and Qubitcoin, mined with your own wallet on 2Miners, HeroMiners or WoolyPooly (Beam and Iron Fish also paid in BTC through unMineable). Bitcoin and Litecoin (+DOGE) can now go to unMineable too.
- Every coin's sheet lists what mining it takes on this PC (graphics card, system, miner, payout), met or missing, with one-click miner install. Coins the PC can't mine open too, and big coins no PC can mine (ASIC-only, proof of stake) are explained at the bottom of Coins & wallets.
- Payouts beyond Kryptex. The recommended payout is now BTC straight to your own Bitcoin wallet through unMineable (no account; Kaspa, Alephium, Nexa and Conflux added to the coins it mines). A Kryptex account remains an option.
- Coins and wallets on one page: the main payout on top, then every coin with where it is paid. A coin's sheet sets its own wallet and pool (Kryptex, 2Miners, HeroMiners, WoolyPooly, MoneroOcean, P2Pool on this PC, or any stratum pool), server region, a backup pool that takes over after 3 minutes without a connection, pool minimum payout and a link to the pool balance, and whether the automatic choice may use it. A coin the main payout can't receive offers "Add wallet" right on its row. Pool payouts (SupportXMR) moved to Earnings. Onboarding lets seasoned miners skip the main payout.
- Erebor's 2% goes to the project's BTC address on unMineable when the build has one (`EREBOR_DEV_FEE_BTC`), else to its Kryptex account; it never depends on the user's payout.
- Energy-aware mining: time-of-day price bands from your bill, solar surplus read from a meter (Home Assistant, Shelly or any JSON URL; exported energy costs its feed-in price) and a winter heating credit. "Mine only when it pays" now waits and resumes by itself instead of stopping for good; every sample stores the price it was mined at.
- Mine only when the PC is idle: waits at the first keyboard or mouse input, resumes after N idle minutes (Windows, macOS, Linux with GNOME/KDE/xprintidle).
- GPU power limit (opt-in, watts per card) passed to SRBMiner (`--gpu-plimit`, reset on exit) and lolMiner (`--pl`). Needs administrator rights.
- CSV export of the mining history: Settings › Data, or `erebor export --days N`.
- `erebor doctor` checks GPU power readings and idle detection.
- Efficiency search ("Find the best limit"): tries stock power and four lower GPU limits on the running miner, keeps the one with the best net profit at today's price.
- Thermostat: a room thermometer (Home Assistant, Shelly…) makes mining wait above one temperature and resume below another.
- GPU watchdog: a card stuck below 70% of its usual hashrate for 5 minutes gets the miner restarted once; if it stays low, that becomes the new normal.
- Per-GPU hashrate, efficiency (per watt) and a warning when a card does far less than its model usually does.
- Stop for a while: "Stop for 1 hour" on Home and in the tray menu (also 3 hours); mining starts again by itself.
- Phone notifications for crashes, overheating and hashrate drops via ntfy or a Telegram bot (outgoing only, at most once per problem every 10 minutes).
- Tray icon: closing the window keeps Erebor and mining running; "Quit" in the tray exits and stops mining. A second launch shows the running app.
- Visible updates: at launch an available update installs behind a progress screen; while running, a card with the release notes and "Update now" plus a system notification. Mining interrupted by an update resumes in the new version. Release notes come from this changelog.

### Changed

- Home figures (month estimate, per day, BTC collected) roll digit by digit to each new value (NumberFlow).
- Power use is the measured draw of the hardware that mines (summed GPUs for GPU coins); the manual "estimated watts" setting is gone and the static power tile left the Home page.
- Updates download quietly and install only while not mining; during mining a small "ready · Restart" pill replaces the banner.
- Home hides the CPU mode selector when mining on the GPU (the mode never applied there).
- Documentation and website in English, updated to the current features.
- Code cleanup: unused functions, translations, help entries and a dependency removed.

### Fixed

- Erebor's 2% on coins unMineable doesn't list (Zephyr, Tari RandomX, OctaSpace, ASIC coins) now goes through unMineable with the same algorithm instead of being skipped.
- Coins & wallets: coins you can mine come first, then the ones that only need a wallet, then the ones this PC can't mine; the "add wallet" button no longer overflows its row.
- Home: the BTC balance stays on the right and on one line, whatever its digits.
- Settings: advanced options sit in one panel, so it is clear where they start and end. Shorter demo label.
- macOS: the collapsed sidebar shows square icon buttons and the window buttons fit inside it.
- "QTC" on Kryptex, 2Miners and unMineable is Quantus, not Qubitcoin: Erebor mined it with Qubitcoin's algorithm, so shares were rejected. Quantus is now its own coin (`quantus`); Qubitcoin stays "QTC" on HeroMiners. Settings that pointed at Kryptex or 2Miners move to Quantus by themselves.
- The automatic choice never picks ASIC coins, as the app always said.

## [0.1.6] - 2026-11-24

### Added

- CLI: `erebor config` (every setting: `get`, `set`), `erebor coins` (coins with hashrate and estimated earnings, `coins set`), `erebor logs [-f]`. No hidden commands in `erebor --help`.
- One-command install: `curl -fsSL …/scripts/install.sh | sh` downloads the release binary and checks its SHA-256 (Rust no longer needed; `--from-source` to build).
- Snapshot: `earnings.energyCostPerDay` and `earnings.netPerDay`.
- Tidier releases: update signatures live in `latest.json` (the CLI's too) instead of a `.sig` file per download; release notes have a download table.

### Changed

- Terminal dashboard: the logo shows only at start; compact screen with mining, net earnings, a device table (temperature, power, load) and the log.
- Terminal setup: every option in sections (coin, CPU threads, worker, electricity price, safety, miners, startup), with a summary and a final confirmation.

## [0.1.5] - 2026-11-24

### Fixed

- Erebor fee: time mined with a version without an active fee is no longer charged after updating (it caused a long block of mining for the project right after the update).

## [0.1.4] - 2026-11-24

### Fixed

- Windows: when the antivirus blocks the miner during install, the app now says so and explains how to allow it, instead of showing "Access denied (os error 5)".
- Initial setup stuck after a failed miner install: there is now a "Retry" button.

## [0.1.3] - 2026-11-24

### Added

- New SHA-256-verified miners: lolMiner (GPU: Alephium, Conflux, Nexa, Kaspa, Tari) and cpuminer-opt (CPU, Windows only: SHA-256 and Scrypt). Every Kryptex pool coin a computer can mine, with icons.
- Miners update themselves to the latest verified build (can be turned off).

### Changed

- English is the default language; README rewritten.
- Payouts through a Kryptex account only (other options to come).

### Removed

- Remote access and `erebor-node`: Erebor works only on the local computer.

## [0.1.2] - 2026-11-23

### Added

- `erebor power eco|balanced|max`: how much CPU mining uses; while mining, the miner restarts with the new level.
- Coloured terminal output (help, status, doctor, setup); colours turn off outside a terminal or with `NO_COLOR`. Help reordered: main commands on top, the rest under "More commands".
- Automatic updates: the desktop app (Tauri updater, with an "Update" banner if it fails) and the CLI (`erebor update`, and hourly from the agent, restarting into the new version and resuming mining). Signed CLI binaries in the releases.
- `erebor service on|off`: always mine, also after a reboot (user service, `startOnLaunch`, linger on Linux); also offered by the guided setup.
- Redesigned terminal dashboard: ASCII logo, earnings per day and month, temperature bars, contextual keys, errors explained with the command that fixes them.
- Simpler CLI: `erebor` opens the dashboard, `erebor start` / `erebor stop`, the agent starts by itself when needed, help with examples.

### Changed

- No more fee acceptance inside the software (engine, `erebor consent`, setup, app welcome screen): fees and terms are described on the website and in the README. Status and dashboard still show the dev fee live.

### Fixed

- NVIDIA/AMD GPU never used by the CLI: `gpu_mining_supported` was always false, so the setup didn't install SRBMiner. The setup now installs it when a supported GPU is present, and `erebor doctor` reports an unused GPU.

## [0.1.0] - 2026-11-23

### Added

- pnpm + Cargo monorepo: `erebor-core`, Tauri 2 app, Next.js website.
- XMRig integration: JSON config, child process, loopback API, pause/resume, hot pool switch, offline benchmark, install from a SHA-256 manifest.
- GPU mining (NVIDIA/AMD, Windows and Linux) with SRBMiner-MULTI 3.8.8 pinned by SHA-256: Pearl, Ethereum Classic, EthereumPoW, Ergo, Ravencoin, Xelis on Kryptex.
- Coin choice: automatic (measures the real hashrate and mines the most profitable coin, re-checking every 30 minutes with a 10% margin) or manual.
- Market data per coin (WhatToMine, Kryptex, CoinGecko); earnings value tracked in BTC net of pool and miner fees.
- Bitcoin payouts to the user's own wallet through unMineable (`bc1`/`1`/`3` addresses validated with BIP173/350 and base58check checksums), and per-coin wallets (`coinWallets`).
- DevFeeManager (persisted ledger), Monero address validation (base58, Keccak, network).
- SQLite statistics, earnings estimates, electricity costs, scheduling, temperature and profit thresholds, crash recovery.
- UI: onboarding, dashboard, coins, wallet, earnings, settings; English/Italian; dark/light theme; demo mode; GPU monitoring.
- Guided setup `erebor onboard` (quick start / custom / demo, validated wallet, miner install, background agent, health check, summary; `--non-interactive`) and the `scripts/install.sh` installer.
- `erebor` CLI (clap): `status`, `doctor`, `mining start|stop|pause|resume|restart` with state verification, `hardware`, `wallet`, `pools`, `agent`, `demo`, `miner install`, `device`; stable `--json` output and documented exit codes ([docs/CLI.md](docs/CLI.md)).
- `erebor-agent`: owns the engine and the miners, local Unix socket (0600, peer UID checked on both sides, JSON protocol v1), clean shutdown on SIGINT/SIGTERM, single instance, optional systemd user service.
- TUI `erebor monitor` (ratatui/crossterm): live metrics, log, start/pause/stop/restart; `Q` quits without stopping mining.
- Device id and name, typed and versioned `Snapshot` (`snapshot`, `device_info`, `set_device_name` commands).
- The desktop app serves the local socket when it owns the engine and, if an agent is already running, connects to it instead of starting a second engine.
- CI (lint, typecheck, tests, build, audit).

### Changed

- Kryptex is the default pool: mine with a Kryptex ID (`krx…`, credited in BTC on the account).
- Erebor fee: 2% of effective mining time, in 2-minute blocks, to the project's Kryptex account with a single `erebor` worker.
- Three-step onboarding (where earnings go → automatic PC setup → ready); pool, miner and performance moved to Settings.
- New logo and gold accent colour.
- Start-up services (systemd user unit/LaunchAgent) restart only after a crash, not after a clean stop.
