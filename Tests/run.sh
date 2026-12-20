#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
swiftc -frontend -parse App/*.swift Shared/*.swift Extension/*.swift
swiftc Shared/Library.swift Tests/LibraryTests.swift -o "$tmp/library-tests"
"$tmp/library-tests"
for file in Extension/Resources/*.js; do node --check "$file"; done
node --test Tests/extension.test.cjs
if command -v plutil >/dev/null; then
  plutil -lint -- App/Info.plist Extension/Info.plist Shared/TabNest.entitlements TabNest.xcodeproj/project.pbxproj
fi
