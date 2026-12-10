#!/usr/bin/env bash
# Build the Windows x64 native inputs for the npm tarballs.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
output="${1:-$repo/target/npm-windows-native}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"

for crate in graphviz-anywhere supramark-markdown d2-little mermaid-little plantuml-little; do
  # PlantUML reuses the merged Graphviz static archive. The Graphviz RN module
  # independently links the DLL import library from the same build.
  GRAPHVIZ_ANYWHERE_DIR="$output/graphviz-anywhere" \
    INSTALL_DIR="$output/$crate" \
    bash "$repo/crates/$crate/scripts/build-windows.sh" --arch x86_64
done
