# Same-world overview: deep-link acceptance baseline

Only test inputs and receipts. No new public URL contract, drawing layer,
fallback renderer, deployment, or change to the old /map/ entry.

## Three intents, five boundaries

- Ordinary overview opens the same document as walking. A lookup selects an
  exact entity; navigation requests a destination (and optional origin and mode).
  A target never becomes the walking spawn. No guessed room, nearby building,
  stale selection or straight-line fallback for an unknown ID.
- For room links, the published room parent is the floor. An explicit floor is
  honored only for the same building and a registered floor. Unknown floor
  numbers cannot create geometry. Without matching geometry in the pinned
  scene, retain known text only; never draw a substitute marker.
- Shanghai lookup time is separate from live solar time. Missing room/day
  data does not suppress a valid selection. A displayed time parameter does
  not prove occupancy is available.
- Do not wait for a slow timetable/network request before the first useful
  frame. A supplied unknown explicit origin means no route, not silent
  geolocation. No explicit origin remains a destination-only intent until
  valid location/selection. Bike mode is intent, not evidence of bike access.
- Candidate implementation still needs repeatable checks for return/browser
  history, late failed requests, invalid or duplicate query keys and mixed
  place/nav input, and external links staying out of the world WebView.
  Ambiguous input precedence and native dispatch are not fixed by this fixture.
  Keep Default's prepared-but-origin-unreachable test separate from browser
  offline mode; this receipt tests neither offline mode nor hardware.

## Evidence and reproduction

Cases include the Default checklist's place, room, floor, conflicting floor,
destination-only, explicit route, invalid origin and invalid ID; plus
out-of-range floor, class lookup time and explicit bike input.
Using the frozen 2026-12-10 data / map-v1.1.2, the preflight verifies eleven
encoded inputs against the hashed release, entities, model and network bytes:

    node scripts/world/overview-intents/check.mjs CORE_DIRECTORY RELEASE_JSON

The [browser receipt](browser-baseline.json) independently reruns seven old
/map/ cases on 92f932a's local production snapshot, using Chromium 143 software
rendering. The class-time URL retained 09:42 and displayed room 201 on floor 2;
this does not measure occupancy. The explicit walking route gives 350 m and ten
steps. The invalid origin leaves the destination but no steps. Only exact
entity/floor existence has been checked for cases not in this browser receipt.

To repeat, extract Default's check-offline-map.cjs from StuDev commit
fbe6dfba0954f44fd305b2bf05619e81f8c0a1af into a temporary directory, apply
baseline-cases.patch in that directory, and run the following with its usual
frozen data mirror and release manifest. Compare headings, route steps and
query, not an incidental worker activation order.

    MAP_ONLINE_ONLY=1 CHROME_BIN=/path/to/chrome-headless-shell       PLAYWRIGHT_MODULE=/path/to/playwright-core       node check-offline-map.cjs DIST PUBLIC_DATA RELEASE_JSON browser-baseline.json

## Handoff for the new scene package

The deployed baseline receipt pins aa73326 / archive 337051db… . Its unchanged
prepare-next.py validates 25 files / 2,230,492 uncompressed bytes and exact
W1/P4 camera inventory. The [static ray check](scene-baseline.json) finds ground
at P4 and W1, not a controller walk. There is no South Gate spawn in that
archive. A diagnostic South Gate stage cannot replace the package or reassign
W1 to make the current fixed-camera gate pass.

    WORLD_NEXT_ARCHIVE=/path/to/official.tar.gz python scripts/world/prepare-next.py
    python scripts/world/overview-intents/audit-stage.py public/world/next/assets

For an independently locked candidate, first rerun archive hashes, declared
file inventory, exact previous camera compatibility and new spawn support.
Any change to the closed camera inventory must be explicit, not bypassed with
a local pin or alias. Record the named eyes, physical support and immutable
collision data; then confirm the same build can actually walk in the two
intended areas, with identical key input length, screenshots and trajectory.
P4 is a library-area comparator; the baseline has no South Gate spawn, so
report missing old spawn separately rather than claiming an equal-spawn A/B.
