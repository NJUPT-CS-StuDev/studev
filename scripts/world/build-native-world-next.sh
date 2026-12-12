#!/usr/bin/env bash
# Build the unchanged World Next page with a supplied P14 checkpoint.
set -euo pipefail
if [[ $# -ne 5 || ! $2 =~ ^[a-f0-9]{40}$ ]]; then
    echo 'usage: build-native-world-next.sh WEB_CHECKOUT FULL_WEB_SHA CHECKPOINT_STATIC CAMPUS_RELEASE_JSON OUTPUT_TAR_GZ' >&2
    exit 2
fi
src=$(cd "$1" && pwd -P)
sha=$2
assets=$(cd "$3" && pwd -P)
release=$(realpath -- "$4")
output=$(realpath -m -- "$5")
[[ ! -e "$output" && -x "$src/node_modules/.bin/astro" ]]
git -C "$src" show "$sha:package-lock.json" | cmp - "$src/package-lock.json"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/web"
cd "$work/web"
git -C "$src" archive "$sha" src design product.json astro.config.mjs campus.config.ts tsconfig.json edgeone.json package.json package-lock.json public | tar -xf -
mkdir -p "$work/selected" src/data
mv src/pages/world/next.astro src/pages/world/next "$work/selected"
rm -rf src/pages
mkdir -p src/pages/world public/world/next/assets
mv "$work/selected"/* src/pages/world/
# This integration builds a separate search route. The native fixture ships
# only the two World Next routes, but retains the actual SiteLayout and CSS.
sed -i 's/webTokens(), searchPreload(), modulePreload()/webTokens(), modulePreload()/' astro.config.mjs
cp "$release" src/data/campus-release.json
cp "$assets"/{manifest.json,bookshop.glb,library-sw.glb} public/world/next/assets/
cp -r "$assets/basis" public/world/next/assets/
if [[ -f "$assets/ground.json" ]]; then
    cp "$assets/ground.json" public/world/next/assets/
    cp -r "$assets/blocks" public/world/next/assets/
else
    cp "$assets/context.json" public/world/next/assets/
fi
node --input-type=module - <<'JS'
import {createHash} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {join} from 'node:path';
const base = realpathSync('public/world/next/assets');
const manifest = JSON.parse(readFileSync(join(base, 'manifest.json')));
for (const {file, sha256} of [manifest.context, ...manifest.models, ...(manifest.chunks ?? [])]) {
    const path = realpathSync(join(base, file));
    if (!path.startsWith(base + '/') ||
        createHash('sha256').update(readFileSync(path)).digest('hex') !== sha256) {
        throw new Error('Invalid authored asset: ' + file);
    }
}
if (!manifest.cameras.W1 || !manifest.cameras.P4) throw new Error('Missing benchmark locations');
JS
# Use a physical dependency directory: symlinking across roots breaks
# Astro's resolver for the layout's bundled ClientRouter stylesheet.
cp -a "$src/node_modules" ./node_modules
rm -rf node_modules/.vite
ASTRO_TELEMETRY_DISABLED=1 XDG_CONFIG_HOME="$work/.xdg" ./node_modules/.bin/astro build
cd dist
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -czf "$output" \
    ./world/next ./_astro ./assets ./favicon.ico ./favicon.svg
sha256sum "$output" ./world/next/assets/manifest.json
