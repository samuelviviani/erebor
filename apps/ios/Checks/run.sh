#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
xcrun swiftc -swift-version 5 -default-isolation MainActor -o "$out/checks" \
  App/Models.swift App/Day.swift Shared/Snapshot.swift Checks/main.swift
"$out/checks"
