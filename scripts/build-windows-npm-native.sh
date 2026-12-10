#!/usr/bin/env bash
# Build Windows native inputs for one architecture.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
arch="${2:-x64}"
case "$arch" in
  x64) build_arch=x86_64 ;;
  arm64) build_arch=arm64 ;;
  *) echo "Expected x64 or arm64, got: $arch" >&2; exit 1 ;;
esac
output="${1:-$repo/target/npm-windows-native/$arch}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"

INSTALL_DIR="$output/graphviz-anywhere" \
  bash "$repo/crates/graphviz-anywhere/scripts/build-windows.sh" --arch "$build_arch" --with-expat

for crate in supramark-markdown d2-little mermaid-little plantuml-little; do
  # PlantUML reuses the merged Graphviz static archive. The Graphviz RN module
  # independently links the DLL import library from the same build.
  GRAPHVIZ_ANYWHERE_DIR="$output/graphviz-anywhere" \
    INSTALL_DIR="$output/$crate" \
    bash "$repo/crates/$crate/scripts/build-windows.sh" --arch "$build_arch"
done
