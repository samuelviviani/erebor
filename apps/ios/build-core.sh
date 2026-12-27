#!/bin/sh
# Xcode build phase: compile the Rust side (bridge/) for the platform being built and leave
# liberebor_ios.a where the linker looks for it.
set -eu
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:$PATH"
command -v cargo >/dev/null || { echo "error: Rust is missing: https://rustup.rs"; exit 1; }
case "$PLATFORM_NAME" in
  iphonesimulator) target=aarch64-apple-ios-sim ;;
  *) target=aarch64-apple-ios ;;
esac
rustup target list --installed | grep -qx "$target" || rustup target add "$target"
profile=debug flag=
[ "$CONFIGURATION" = Release ] && profile=release flag=--release
cd "$SRCROOT/../.."
# Build scripts run on the Mac: without Xcode's iOS SDK in their environment.
env -u SDKROOT IPHONEOS_DEPLOYMENT_TARGET="$IPHONEOS_DEPLOYMENT_TARGET" \
  cargo build -p erebor-ios --target "$target" $flag
mkdir -p "$CONFIGURATION_BUILD_DIR"
cp "${CARGO_TARGET_DIR:-target}/$target/$profile/liberebor_ios.a" "$CONFIGURATION_BUILD_DIR/"
