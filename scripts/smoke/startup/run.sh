#!/usr/bin/env bash
# Set WORLD_CHROMIUM to Chrome 151.0.7922.34 headless-shell.
set -euo pipefail
: "${WORLD_CHROMIUM:?Set the absolute path of the pinned Chrome headless-shell}"
if [[ $# -ne 3 ]]; then echo 'Usage: run.sh BASELINE_DIST CANDIDATE_DIST NEW_OUTPUT_DIR' >&2; exit 2; fi
a="$(realpath "$1")"; b="$(realpath "$2")"; mkdir "$3"; dest="$(realpath "$3")"
cd "$(dirname "$0")/../../.."
cmp "$a/world/release.json" "$b/world/release.json"
diff -qr "$a/world/assets" "$b/world/assets"
export WORLD_RTT_MS=120 WORLD_RETURN=1
for row in desktop:1:AB mobile:1:BA desktop:2:BA mobile:2:AB desktop:3:AB mobile:3:BA; do
  IFS=: read -r WORLD_PROFILE pair order <<< "$row"; export WORLD_PROFILE
  for ((idx=0;idx<2;idx++)); do
    label="${order:idx:1}"; export WORLD_DIST="$a"; if [[ "$label" = B ]]; then WORLD_DIST="$b"; fi
    export WORLD_OUT="$dest/$WORLD_PROFILE-$pair-$label.json"
    printf '%s %s %s\n' "$WORLD_PROFILE" "$pair" "$label"; node scripts/smoke/world-startup.mjs
  done
done
python3 scripts/smoke/startup/summarize.py "$dest" > "$dest/result.json"
