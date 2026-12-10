#!/usr/bin/env bash
# Build the Android shared libraries shipped in the React Native npm tarballs.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"

if [[ $# -eq 0 ]]; then
  set -- arm64-v8a armeabi-v7a x86_64 x86
fi

graphviz_crate="$repo/crates/graphviz-anywhere"
graphviz_output="$repo/target/android-graphviz"
plantuml_graphviz_output="$repo/target/android-diagram-graphviz"
plantuml_graphviz_soname=libsupramark_plantuml_graphviz.so
graphviz_args=()
for abi in "$@"; do
  graphviz_args+=(--abi "$abi")
done

ANDROID_API=24 GRAPHVIZ_ANDROID_SONAME=libgraphviz_api.so \
  BUILD_DIR="$repo/target/android-graphviz-build" INSTALL_DIR="$graphviz_output" \
  bash "$graphviz_crate/scripts/build-android.sh" "${graphviz_args[@]}"

# PlantUML uses a separate Graphviz library with HTML labels for relationship text.
ANDROID_API=24 GRAPHVIZ_ANDROID_SONAME="$plantuml_graphviz_soname" \
  INSTALL_DIR="$plantuml_graphviz_output" \
  bash "$graphviz_crate/scripts/build-android.sh" --with-expat "${graphviz_args[@]}"

native_output="$repo/target/android-diagram-native"
markdown_android="crates/supramark-markdown/packages/react-native/android/src/main"
graphviz_android="$graphviz_crate/packages/react-native/android/src/main"
mkdir -p "$graphviz_android/jni/include"
cp "$graphviz_crate/capi/graphviz_api.h" "$graphviz_android/jni/include/"

export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }-C link-arg=-Wl,-z,max-page-size=16384,-z,common-page-size=16384"
for abi in "$@"; do
  GRAPHVIZ_ANYWHERE_DIR="$plantuml_graphviz_output/$abi/lib" \
    cargo ndk --target "$abi" --platform 24 --output-dir "$native_output" build --locked --release \
      -p supramark-markdown-native -p supramark-d2-native -p supramark-mermaid-native \
      -p supramark-plantuml-native

  mkdir -p "$markdown_android/jniLibs/$abi" "$graphviz_android/jniLibs/$abi"
  cp "$native_output/$abi/libsupramark_markdown_native.so" "$markdown_android/jniLibs/$abi/"
  cp "$graphviz_output/$abi/lib/libgraphviz_api.so" "$graphviz_android/jniLibs/$abi/"

  for engine in d2 mermaid plantuml; do
    destination="crates/$engine-little/packages/react-native/android/src/main/jniLibs/$abi"
    mkdir -p "$destination"
    cp "$native_output/$abi/libsupramark_${engine}_native.so" "$destination/"
  done
  plantuml_destination="crates/plantuml-little/packages/react-native/android/src/main/jniLibs/$abi"
  cp "$plantuml_graphviz_output/$abi/lib/libgraphviz_api.so" \
    "$plantuml_destination/$plantuml_graphviz_soname"
done
