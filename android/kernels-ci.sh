#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
twin_rev="$(tr -d '\r\n' < android/twinview.rev)"
if [[ ! "$twin_rev" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Twinview must use a full commit ID." >&2
  exit 1
fi
work="${RUNNER_TEMP:-/tmp}/studev-kernels"
rm -rf "$work"
mkdir -p "$work" "$root/android/kernels/jniLibs/arm64-v8a" "$root/android/kernels/jniLibs/x86_64" "$root/android/kernels/kotlin"

if ! command -v cargo-ndk >/dev/null 2>&1; then
  cargo install cargo-ndk --locked
fi

build_kernel() {
  local repo="$1" package="$2" library="$3"
  local release repository tag
  release=$(node -e 'const p=require("./package.json"); const u=new URL(p.dependencies[process.argv[1]]); const m=u.pathname.match(/^\/([^/]+\/[^/]+)\/releases\/download\/(v[^/]+)\//); if(u.hostname!=="github.com"||!m) throw new Error("kernel must use an immutable GitHub release"); process.stdout.write(m[1]+" "+m[2]);' "$repo")
  read -r repository tag <<< "$release"
  git clone --depth 1 --branch "$tag" "https://github.com/${repository}.git" "$work/$repo"
  pushd "$work/$repo" >/dev/null
  cargo ndk -t arm64-v8a -t x86_64 -P 21 -o native/build/jniLibs build \
    --locked --release --package "$package" --lib
  # The same API 26-compatible Android cleaner settings as kernels.ps1.
  sed 's/^\[bindings.kotlin\]/[defaults.bindings.kotlin]/' native/uniffi.toml > "$work/$repo-android.toml"
  printf '\nandroid = true\nandroid_cleaner = false\ndisable_java_cleaner = true\n' >> "$work/$repo-android.toml"
  cargo run --locked --release --package "$package" --features bindgen \
    --bin uniffi-bindgen -- generate "native/build/jniLibs/arm64-v8a/lib${library}.so" \
    --language kotlin --config "$work/$repo-android.toml" --out-dir native/build/kotlin --no-format
  popd >/dev/null

  for abi in arm64-v8a x86_64; do
    cp "$work/$repo/native/build/jniLibs/$abi/lib${library}.so" \
      "$root/android/kernels/jniLibs/$abi/"
  done
  cp -R "$work/$repo/native/build/kotlin/"* "$root/android/kernels/kotlin/"
}

build_kernel wasm-search wasm-search-native wasm_search_native
build_kernel wayfind wayfind-native wayfind_native
build_kernel docstream docstream-native docstream_native

# Build the embedded host from the exact revision used by the local Android build.
twin_src="$work/twinview"
twin_output="$root/android/kernels/twin"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME or ANDROID_SDK_ROOT}}"
git init --quiet "$twin_src"
git -C "$twin_src" fetch --depth=1 --no-tags https://github.com/hicancan/twinview.git "$twin_rev"
git -C "$twin_src" checkout --quiet --detach FETCH_HEAD
test "$(git -C "$twin_src" rev-parse HEAD)" = "$twin_rev"
rm -f "$twin_output/REVISION"
python3 "$twin_src/android/host/build.py" --ndk "$sdk/ndk/28.2.13676358" --out "$twin_output"
printf '%s\n' "$twin_rev" > "$twin_output/REVISION"
