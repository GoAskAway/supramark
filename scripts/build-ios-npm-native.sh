#!/usr/bin/env bash
# Build the iOS inputs consumed by build-macos-xcframeworks.sh and npm pack.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
GRAPHVIZ_ROOT="${REPO_ROOT}/crates/graphviz-anywhere"
cd "${REPO_ROOT}"

for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  if ! rustup target list --installed | grep -qx "${target}"; then
    echo "missing Rust target: ${target}" >&2
    exit 1
  fi
done

# Graphviz is linked into PlantUML. Select the matching platform slice for
# every Cargo invocation, including the two distinct arm64 platforms.
bash "${GRAPHVIZ_ROOT}/scripts/build-ios.sh"
link_smoke_dir="$(mktemp -d "${TMPDIR:-/tmp}/supramark-ios-link.XXXXXX")"
trap 'rm -rf "${link_smoke_dir}"' EXIT
for mapping in \
  'aarch64-apple-ios|iphoneos-arm64|iphoneos|arm64-apple-ios15.1' \
  'aarch64-apple-ios-sim|iphonesimulator-arm64|iphonesimulator|arm64-apple-ios15.1-simulator' \
  'x86_64-apple-ios|iphonesimulator-x86_64|iphonesimulator|x86_64-apple-ios15.1-simulator'; do
  IFS='|' read -r target slice sdk clang_target <<< "${mapping}"
  graphviz_lib="${GRAPHVIZ_ROOT}/output/ios/${slice}/lib"
  test -f "${graphviz_lib}/libgraphviz_api.a"
  # LTO folds the same Rust runtime and metrics callback into multiple native
  # adapters. Those archives cannot coexist in one iOS app. Build the iOS
  # archives without LTO so the linker can share their common object files.
  IPHONEOS_DEPLOYMENT_TARGET=15.1 GRAPHVIZ_ANYWHERE_DIR="${graphviz_lib}" \
  CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 \
    cargo build --release --target "${target}" \
      -p supramark-markdown-native \
      -p supramark-d2-native \
      -p supramark-mermaid-native \
      -p supramark-plantuml-native
  xcrun --sdk "${sdk}" clang -target "${clang_target}" \
    -isysroot "$(xcrun --sdk "${sdk}" --show-sdk-path)" \
    scripts/ios-native-link-smoke.c \
    "target/${target}/release/libsupramark_markdown_native.a" \
    "target/${target}/release/libsupramark_d2_native.a" \
    "target/${target}/release/libsupramark_mermaid_native.a" \
    "target/${target}/release/libsupramark_plantuml_native.a" \
    "${graphviz_lib}/libgraphviz_api.a" -lc++ -lexpat -lz \
    -o "${link_smoke_dir}/${target}"
done

mkdir -p target/ios-sim-universal/release
for library in \
  libsupramark_markdown_native.a \
  libsupramark_d2_native.a \
  libsupramark_mermaid_native.a \
  libsupramark_plantuml_native.a; do
  lipo -create \
    "target/aarch64-apple-ios-sim/release/${library}" \
    "target/x86_64-apple-ios/release/${library}" \
    -output "target/ios-sim-universal/release/${library}"
  architectures="$(lipo -archs "target/ios-sim-universal/release/${library}")"
  if [[ " ${architectures} " != *" arm64 "* || " ${architectures} " != *" x86_64 "* ]]; then
    echo "missing simulator architecture in ${library}: ${architectures}" >&2
    exit 1
  fi
done
