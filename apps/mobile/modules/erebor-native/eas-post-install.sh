#!/bin/sh
# EAS Build hook (package.json: eas-build-post-install): the iOS build machines have Xcode
# but no Rust. Install the pinned toolchain from rustup and build the xcframework.
set -eu
[ "${EAS_BUILD_PLATFORM:-}" = "ios" ] || exit 0
if ! command -v cargo >/dev/null 2>&1 && [ ! -x "$HOME/.cargo/bin/cargo" ]; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
fi
"$HOME/.cargo/bin/rustup" target add aarch64-apple-ios aarch64-apple-ios-sim
PATH="$HOME/.cargo/bin:$PATH" sh "$(dirname "$0")/build-ios.sh"
