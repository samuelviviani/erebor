# Development

Everything needed to build, run and test Erebor from a checkout. How the pieces fit is in
[ARCHITECTURE.md](docs/ARCHITECTURE.md); the rules for a pull request are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Requirements

- Node.js ≥ 20.9, pnpm 10
- Rust stable (via [rustup](https://rustup.rs)) with `rustfmt` and `clippy`
- Tauri 2 system dependencies:
  - **Linux (Ubuntu 22.04+)**: `sudo apt install build-essential curl wget file libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
  - **Windows**: Microsoft C++ Build Tools, WebView2 (preinstalled on Windows 11)
  - **macOS**: Xcode Command Line Tools

The CLI, agent and TUI alone need only Rust ([docs/CLI.md](docs/CLI.md#build-from-source-ubuntu)).

## Commands

| Command                                             | What it does                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm install`                                      | JS dependencies                                                                                  |
| `pnpm --filter @erebor/desktop tauri dev`           | desktop app with hot reload                                                                      |
| `pnpm --filter @erebor/desktop dev`                 | UI only, at http://localhost:1420, with a simulated backend (`src/dev/mockBackend.ts`, dev only) |
| `pnpm --filter @erebor/desktop tauri build`         | installers for the current platform                                                              |
| `pnpm -r typecheck` / `pnpm test` / `pnpm -r build` | JS checks                                                                                        |
| `pnpm format`                                       | Prettier on the desktop app and scripts (`pnpm lint:js` checks it)                               |
| `pnpm lint:rust`                                    | `cargo fmt --check` + `clippy -D warnings`                                                       |
| `pnpm check`                                        | everything above + `cargo test` + dependency audits: run before every push and release           |
| `cargo test --workspace`                            | Rust tests (no real mining: miner processes are simulated)                                       |

## iPhone app

Open `apps/ios/Erebor.xcodeproj` and run the `Erebor` scheme (iOS 26; the build compiles the Rust
bridge and adds its target if missing). `apps/ios/Checks/run.sh` checks the day's logic;
`node apps/ios/strings.mjs` copies the desktop's error and event sentences after they change.

## Build variables

| Variable                | Use                                                                            |
| ----------------------- | ------------------------------------------------------------------------------ |
| `EREBOR_DEV_FEE_WALLET` | the project's Kryptex ID (compile time). **Never** put an address in the code. |
| `EREBOR_DEV_FEE_BTC`    | the project's Bitcoin address (compile time)                                   |
| `EREBOR_REPO_URL`       | repository URL shown in the app's About section                                |

## Installer artwork

`python3 brand/installer-art.py` redraws the Windows installer sidebar and header and the
macOS DMG background (`apps/desktop/src-tauri/installer/`) from the brand marks. They are
wired in `tauri.conf.json` (`bundle.windows.nsis`, `bundle.macOS.dmg`).
`python3 brand/social-preview.py` redraws `brand/social-preview.png`, the image GitHub shows
when the repository is shared (upload it in Settings > Social preview).

## Pinning a miner version

```bash
node scripts/check-miner-versions.mjs                # which pinned miners are behind their latest stable release
node scripts/update-xmrig-manifest.mjs 6.27.0          # downloads SHA256SUMS + archives, verifies, writes the manifest
node scripts/update-srbminer-manifest.mjs <version>
node scripts/update-github-manifest.mjs lolminer 1.98a
cargo test -p erebor-core install                      # the tests validate every manifest
```

Manifests are compiled into the binary (`include_str!`). Installed miners older than the
pinned build update themselves (`autoUpdateMiners`).

`scripts/update-gpu-hashrates.mjs` refreshes `crates/erebor-core/gpu-hashrates.json`
(expected hashrate per GPU and algorithm); the app also fetches the latest copy from `main`.

## Tests and real mining

Automated tests never start a real miner or contact a pool: the engine uses a mock miner and
the frontend uses Tauri's `mockIPC`. A manual test with real mining needs a Kryptex ID of your
own.

## Conventions

- Command errors are string codes (`wallet_missing`, …) that the UI translates in
  `src/lib/i18n/` (`err.*`).
- UI text: English only, in `i18n/en.ts` (`Key` is its type). Notification texts sent outside the app
  (system notifications, Telegram, webhook) are in `crates/erebor-core/src/notify.rs`.
- Shared types: change the Rust struct and the interface in `apps/desktop/src/lib/api.ts`
  together.
- Code, comments and documentation are in English.
