# Contributing

Thanks for helping. Erebor runs software that spends people's electricity and points at their
wallets, so the bar is simple: every change must be easy to read, tested, and honest about what
it does.

## Reporting

- **Bugs and ideas:** open an [issue](https://github.com/samuelviviani/erebor/issues/new/choose).
  Include the Erebor version, your system and what you saw.
- **Security problems:** never in a public issue. Follow [SECURITY.md](SECURITY.md).
- **Questions about using Erebor:** the [documentation](https://samuelviviani.com/erebor/docs/)
  answers most of them.

## Before a pull request

1. Read [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [DEVELOPMENT.md](DEVELOPMENT.md).
2. Add tests for new logic, above all money, processes and validation.
3. Update [CHANGELOG.md](CHANGELOG.md) when behaviour changes.
4. Run `pnpm check`. It is the project's CI: typecheck, tests, formatting, clippy and
   dependency audits (`cargo install --locked cargo-audit` once).

## Rules that don't bend

- No mining without the user's action, no hidden start, no obfuscation.
- No wallet address, token or credential in the code.
- No shell command built from user input.
- No invented numbers: missing data is shown as "not available".
- New dependencies only when essential, with a compatible licence, listed in
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## New miners

Implement `MinerAdapter` (`crates/erebor-core/src/miner.rs`), add it to the engine's miner
factory, pin a manifest with SHA-256 and test it with a simulated process. Don't claim support
until it has run on real hardware.

## Licensing of contributions

Erebor is offered under the [Business Source License](LICENSE.md) and under separate commercial
licences. So that both stay possible, by submitting a contribution you confirm that you wrote it
or have the right to submit it, and you grant Samuel Viviani a perpetual, worldwide,
non-exclusive, royalty-free, irrevocable licence to use, modify, sublicense and distribute it
under any terms, including commercial ones. You keep the copyright of your contribution.
