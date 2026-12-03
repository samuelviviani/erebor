# Erebor Mobile

The phone companion: watch and control the computers running Erebor (hashrate, power,
net per day, per-GPU numbers, 24 h / 7 day charts, start/stop, power limit, electricity
price, alerts). It never mines on the phone and never handles wallets or keys.

The phone is a **controller**, like the desktop app: it sends the same `fleet_*` commands
(`crates/erebor-core/src/controller/`). In the installed app they go to the Rust controller
compiled in (pairing by code, TLS pinning, iroh outside the LAN: [docs/PROTOCOL.md](../../docs/PROTOCOL.md));
in demo mode to `src/lib/demo.ts`.

## Layout

| Path | Holds |
|---|---|
| `src/app/` | Screens (Expo Router), one stack: `welcome`, `pair` (modal), `home` (overview; settings and alerts from its header) → `home/[id]` (device) → `coin`, `wallet`, `hardware`, `energy`, `earnings`, `logs`, `settings` |
| `src/lib/api.ts` | Types (mirror of the serde structs, like `apps/desktop/src/lib/api.ts`) and the `fleet` calls |
| `src/lib/demo.ts` | Simulated devices answering the same commands (App Store review, tests, Expo Go) |
| `src/lib/store.ts` | State, 5 s refresh while the app is open, preferences |
| `src/lib/live.ts` | Polling while a screen is focused, a computer's status and config (`fleet_engine`, `fleet_config`) |
| `src/lib/command.ts` | Confirmation → Face ID / fingerprint → haptics for commands that change a computer |
| `src/lib/i18n.ts` | English and Italian text (same keys, type-checked) |
| `src/components/` | UI primitives, the SVG chart, the mode selector, coin logos (from `apps/desktop/public/coins`), icons from Lucide like the desktop |
| `e2e/demo.yaml` | Maestro flow: demo → dashboard → device → stop/start |

## Try it on your iPhone (Expo Go)

1. Install **Expo Go** from the App Store.
2. From the repo root: `pnpm install`, then `pnpm --filter @erebor/mobile start --go`
   (`--go`: without it the QR targets a development build).
3. Scan the QR code in the terminal with the iPhone Camera app (same Wi-Fi as the Mac;
   otherwise add `--tunnel`).
4. Tap **Try the demo**.

Expo Go can't load native code, so pairing real computers needs a development build
(below). Everything else (screens, navigation, demo, QR scanner, Face ID prompt, haptics)
works in Expo Go.

Browser preview (no phone needed): `pnpm --filter @erebor/mobile web`, then
http://localhost:8081.

## Checks

```bash
pnpm --filter @erebor/mobile typecheck
pnpm --filter @erebor/mobile test      # Jest: format, demo engine, home → detail → stop/start
```

Both also run in `pnpm check` at the repo root.

E2E with [Maestro](https://maestro.dev) needs a development build on a simulator or
emulator (iOS Simulator needs Xcode installed; Android needs the Android SDK):
`maestro test e2e/demo.yaml`.

## Development build and stores

Needed for real pairing (the Rust controller) and push notifications.

- **Android**: free, `npx eas-cli@latest build --profile development --platform android`.
- **iOS**: EAS Build for a device requires the Apple Developer Program (99 $/year). Without
  it, `npx expo run:ios --device` builds locally with a free Apple ID (Xcode must be
  installed, never opened; the build expires after 7 days and has no push).

### Rust controller (iOS)

`modules/erebor-native` wraps `crates/erebor-mobile` (the desktop's device controller behind
three C functions) as an Expo module. `pnpm --filter @erebor/mobile build:rust-ios` builds
`ios/EreborCore.xcframework` (needs Xcode for the iOS SDK and
`rustup target add aarch64-apple-ios aarch64-apple-ios-sim`); EAS does it by itself in the
`eas-build-post-install` hook. Android has no native module yet: that build shows the demo only.

### Push notifications

Each paired computer pushes its own warnings through Expo's push service (`notify::expo`),
so there is no Erebor server. Setup, once: `npx eas-cli@latest init` (writes the project id
into `app.json`), then on iOS the Apple Developer Program for the push certificate. Turn it
on in Settings → Notifications; quiet hours stay on each computer. A computer that is off
when you turn it on gets the token at the next app start.

App Store review: the reviewers can't pair a computer, so point them to **Try the demo**
in the review notes.
