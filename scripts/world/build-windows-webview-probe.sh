#!/usr/bin/env bash
# Isolate P17's exact probe sources; do not build or deploy the production site.
set -euo pipefail
if [[ $# -ne 3 || ! $2 =~ ^[a-f0-9]{40}$ ]]; then
  echo 'usage: build-windows-webview-probe.sh WEB_CHECKOUT FULL_WEB_SHA OUTPUT_TAR_GZ' >&2
  exit 2
fi
src=$(cd "$1" && pwd -P)
sha=$2
out=$(realpath -m -- "$3")
[[ ! -e "$out" && -x "$src/node_modules/.bin/astro" ]]
# Dependencies must have been installed from the pinned web commit's lockfile.
git -C "$src" show "$sha:package-lock.json" | cmp - "$src/package-lock.json"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git -C "$src" archive "$sha" src/pages/world/next/probe.astro \
  src/campus/game-next/device-probe.ts src/campus/game-next/runtime.ts \
  design/strings.json package.json package-lock.json | tar -xf - -C "$work"
ln -s "$src/node_modules" "$work/node_modules"
printf 'export default {site:"https://studev.cn"};\n' > "$work/astro.config.mjs"
(cd "$work"; ASTRO_TELEMETRY_DISABLED=1 XDG_CONFIG_HOME="$work/.xdg" ./node_modules/.bin/astro build)
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -czf "$out" -C "$work/dist" .
sha256sum "$out"
