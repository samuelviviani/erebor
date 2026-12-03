#!/bin/sh
# Builds crates/erebor-mobile for iPhone and the Simulator into ios/EreborCore.xcframework.
# Needs Xcode (the iOS SDK; the app is never opened) and the Rust iOS targets:
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim
# Run by EAS before `pod install` (package.json: eas-build-post-install), or by hand.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../.." && pwd)
cargo=$(command -v cargo || echo "$HOME/.cargo/bin/cargo")
export IPHONEOS_DEPLOYMENT_TARGET=15.1
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  "$cargo" build --release --locked -p erebor-mobile --target "$target" --manifest-path "$root/Cargo.toml"
done
rm -rf "$here/ios/EreborCore.xcframework"
xcodebuild -create-xcframework \
  -library "$root/target/aarch64-apple-ios/release/liberebor_mobile.a" -headers "$here/rust" \
  -library "$root/target/aarch64-apple-ios-sim/release/liberebor_mobile.a" -headers "$here/rust" \
  -output "$here/ios/EreborCore.xcframework"
