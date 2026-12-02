# Erebor — guide for coding agents

Mining manager: Rust core + Tauri 2 desktop app (React) + `erebor` CLI/TUI + remote agent.
This file is the map: start here, open the one file the task names, and read
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) only for the why. Commands and conventions:
[DEVELOPMENT.md](DEVELOPMENT.md). Non-negotiable rules: [CONTRIBUTING.md](CONTRIBUTING.md).

`cargo` lives in `~/.cargo/bin` (may not be on PATH): use `~/.cargo/bin/cargo` if `cargo`
is not found.

## Checks before saying done

```bash
pnpm check   # typecheck, vitest, fmt + clippy -D warnings, cargo test, pnpm/cargo audit
```

GitHub Actions is off for this account, so `pnpm check` *is* the CI: `release-local.sh` refuses
to release unless it passes. `cargo audit` needs `cargo install --locked cargo-audit` once.

Faster loops while working (then run `pnpm check` once at the end):

| Changed | Run |
|---|---|
| Engine (`engine/*`) | `cargo test -p erebor-core engine::` |
| Devices (`controller/*`, `remote/*`, `asic*`) | `cargo test -p erebor-core -- controller:: remote:: asic` |
| One core module | `cargo test -p erebor-core <module>::` (e.g. `install`, `wallet`, `earnings`) |
| CLI | `cargo test -p erebor-cli` |
| UI | `pnpm --filter @erebor/desktop typecheck && pnpm --filter @erebor/desktop test` |
| Formatting | `cargo fmt --all` (clippy runs with `-D warnings`: fix, don't `allow`) |

## How a command flows

```text
page → api.ts engine("cmd") → Tauri "call" (src-tauri/main.rs) → rpc::call → Engine method
CLI  → ipc socket (agent or app owns the engine) ───────────────→ rpc::call → Engine method
another computer selected in the sidebar → fleet_engine → TLS (LAN, or iroh tunnel remote/p2p.rs when away) → agent remote/server.rs → rpc::call
```

One engine per data folder (file lock). No frontend duplicates engine rules: validation is
`AppConfig::validate`, start conditions are `Engine::can_start`.

## Where things live

| To change… | Look in |
|---|---|
| A command the UI/CLI sends (`get_status`, `start_mining`…) | `crates/erebor-core/src/rpc.rs` (one dispatcher) → `Engine` method |
| Engine state, shared types (`Status`, `Alert`) | `crates/erebor-core/src/engine/mod.rs` |
| Start/stop, crash restart, pool routes, power-limit search | `engine/lifecycle.rs` |
| Which coin to mine, auto-switch, projections | `engine/coin_choice.rs` |
| Every-2-s work: samples, pool target switching, temperature, holds, schedule | `engine/tick.rs` |
| Settings changes, CSV, delete data | `engine/settings.rs` |
| Status/stats views, market data | `engine/views.rs` |
| Miner install/update, benchmark, background loops | `engine/jobs.rs` |
| Engine tests | `engine/tests.rs` (mock miner, temp data dir: copy a nearby test) |
| Config fields and validation | `crates/erebor-core/src/config.rs` (`AppConfig::validate`) |
| Other devices (registry, live state, alerts, bulk ops) | `crates/erebor-core/src/controller/` (see `mod.rs` header) |
| Agent protocol, pairing, TLS, what a remote may call | `crates/erebor-core/src/remote/` (`server.rs`: `REMOTE_ENGINE`, `ENGINE_MUTATING`) · [docs/PROTOCOL.md](docs/PROTOCOL.md) |
| Notification texts (system notifications, Telegram) | `crates/erebor-core/src/notify.rs` |
| Tray, system notifications, window, app startup | `apps/desktop/src-tauri/src/main.rs` |
| Launch window (Discord-like: update check, then main window), update icon | `src/Splash.tsx` + `components/Updater.tsx`; hand-off in `src-tauri/src/main.rs` |
| macOS menu bar panel (click on the pickaxe) | `src-tauri/src/panel.rs` (window) + `src/TrayPanel.tsx` (view) |
| `erebor` commands | `crates/erebor-cli/src/args.rs` (clap) → `main.rs::run` → `status.rs` / `mining.rs` / `settings.rs` / `agent.rs` / `fleet.rs` |
| First-run setup in the terminal | `crates/erebor-cli/src/onboard.rs` |
| Terminal dashboard | `crates/erebor-tui/src/lib.rs` |
| UI ↔ Rust types and calls | `apps/desktop/src/lib/api.ts` (mirror of the serde structs, camelCase) |
| UI state, polling, selected computer | `apps/desktop/src/lib/store.ts` |
| UI text | `apps/desktop/src/lib/i18n/en.ts` and `it.ts` (same keys, type-checked) |
| Pages / navigation | `apps/desktop/src/pages/*`, `App.tsx` (`PAGES`), `components/Layout.tsx` (nav) |
| Reusable UI pieces | `components/ui.tsx` (primitives), `components/rows.tsx` (settings rows) |
| Browser-only dev backend | `apps/desktop/src/dev/mockBackend.ts` + `mockFleet.ts` (keep in step with new commands) |
| Public website | `apps/website/app/*` (Next.js static export), shared values in `apps/website/site.ts` |

### `erebor-core` modules, one line each

| Module | Holds |
|---|---|
| `miner` + `xmrig` · `srbminer` · `lolminer` · `cpuminer` | `MinerAdapter` trait, one adapter per miner (args, API parsing) |
| `install` + `*-manifest.json` | pinned miner releases, download, SHA-256, extraction |
| `coins` | coin catalog, market data, benchmarks, profitability |
| `pools` | pool catalog, reachability, pool APIs ([docs/POOLS.md](docs/POOLS.md)) |
| `earnings` · `energy` | reward/cost estimates · price bands, solar, heating credit |
| `hardware` | CPU/GPU detection, power and temperature per platform |
| `store` | SQLite, migrations via `user_version` |
| `wallet` | address validation per coin |
| `ipc` · `fleet` | local socket + verified control · this computer's versioned snapshot |
| `controller/` · `remote/` · `asic` | managed devices · agent protocol · CGMiner API dialects |
| `sim` · `asic_sim` | simulated agents and ASICs for demo mode and `erebor sim` |
| `autostart` · `update` | start at login · signed CLI self-update |

## Seeing the UI

`pnpm --filter @erebor/desktop dev` serves the app at `http://localhost:1420` with the mock
backend. Query parameters (`src/main.tsx`):

- `?demo` skips onboarding with simulated data and devices; `&page=<page>` opens a page
  (`dashboard`, `devices`, `stats`, `coins`, `energy`, `computer`, `settings`, …).
- `&cfg={"theme":"dark"}` merges config fields; `?tray` renders the menu bar panel.
- `?devices` adds simulated devices without demo mode.

The README screenshots in `docs/screenshots/` come from `?demo` at 1280×800, 2× scale.

## Recipes

- **New engine command**: method on `Engine` → arm in `rpc::call` → function in `api.ts` →
  case in `dev/mockBackend.ts` → test in `engine/tests.rs`. If the pages use it for another
  computer too, add it to `REMOTE_ENGINE` in `remote/server.rs` (and to `ENGINE_MUTATING`
  if it changes something).
- **Pages and the selected computer**: every `api.*` call goes to the computer picked in the
  sidebar (`store.selectDevice` → `fleet_engine` → agent `engine`). Something only this
  computer can do (file picker, its disk, login item) hides behind `useRemote()`; this
  computer's own config goes through `own.*`.
- **New config field**: field + default in `config.rs` (validate it if a user can type it) →
  `AppConfig` in `api.ts` → default in `mockBackend.ts`.
- **New alert**: `self.alert(Level::…, "code", detail)` in the engine → `alert.code` in both
  i18n files → if warning/error, its sentence in `notify::text` (it is also pushed outside
  the app). Device alerts: `controller/history.rs::check_alerts` + `fleet.ev.code` +
  `notify::device_text`.
- **New miner**: implement `MinerAdapter`, add it to `engine::default_factory` (`engine/mod.rs`), pin a
  manifest (`scripts/update-*-manifest.mjs`), test with a simulated process.
- **New page**: component in `pages/`, entry in `PAGES` (`App.tsx`) and the `Page` type
  (`store.ts`), nav item in `Layout.tsx`, title keys in both i18n files.
- **Errors** returned to the UI are string codes translated as `err.<code>` in i18n.

## Gotchas

- Changing a serde struct without `api.ts` (or the reverse) compiles on both sides and
  breaks at runtime: change them together; `mockBackend.ts` too, or the browser preview lies.
- i18n: a key missing in `it.ts` fails `typecheck`, not the tests.
- Tests never start a real miner or touch the network: keep it that way (mock miner,
  `mockIPC`, simulators).
- `target/` and `node_modules/` are huge: exclude them from searches.
- `.claude/skills/` and `.github/skills/` are tooling, not product code.

## House style

- English code/comments/docs; short doc comments that say why. No new dependency unless
  essential. No speculative abstractions: one file per responsibility, not per type.
- Never put a wallet address, token or credential in the code; never build a shell
  command from user input.
- Terms and fees are published on the website and accepted before download: README, docs
  and code comments don't describe them.
