#!/usr/bin/env bash
# Build the Android shared libraries shipped in the diagram adapters' npm tarballs.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"

if [[ $# -eq 0 ]]; then
  set -- arm64-v8a armeabi-v7a x86_64 x86
fi

graphviz_output="$repo/target/android-diagram-graphviz"
graphviz_soname=libsupramark_plantuml_graphviz.so
graphviz_args=()
for abi in "$@"; do
  graphviz_args+=(--abi "$abi")
done

# PlantUML loads its own Graphviz library even in apps using the separate DOT adapter.
ANDROID_API=24 GRAPHVIZ_ANDROID_SONAME="$graphviz_soname" INSTALL_DIR="$graphviz_output" \
  bash crates/graphviz-anywhere/scripts/build-android.sh "${graphviz_args[@]}"

native_output="$repo/target/android-diagram-native"
export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C link-arg=-Wl,-z,max-page-size=16384,-z,common-page-size=16384"
for abi in "$@"; do
  GRAPHVIZ_ANYWHERE_DIR="$graphviz_output/$abi/lib" \
    cargo ndk --target "$abi" --platform 24 --output-dir "$native_output" build --locked --release \
      -p supramark-d2-native -p supramark-mermaid-native -p supramark-plantuml-native

  for engine in d2 mermaid plantuml; do
    destination="crates/$engine-little/packages/react-native/android/src/main/jniLibs/$abi"
    mkdir -p "$destination"
    cp "$native_output/$abi/libsupramark_${engine}_native.so" "$destination/"
  done
  graphviz_destination="crates/plantuml-little/packages/react-native/android/src/main/jniLibs/$abi"
  cp "$graphviz_output/$abi/lib/libgraphviz_api.so" "$graphviz_destination/$graphviz_soname"
done
