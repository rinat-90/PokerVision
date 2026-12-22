#!/usr/bin/env bash
# Builds the Swift capture helper (macOS only).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$DIR/build"
swiftc -swift-version 5 -parse-as-library -O \
  "$DIR/native/pv-capture.swift" \
  -o "$DIR/build/pv-capture"
echo "Built: $DIR/build/pv-capture"
