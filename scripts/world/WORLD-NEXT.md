# World Next pilot: web checkpoint

The candidate has a standalone, unlinked, noindex `/world/next/` route. It does
not import or stage the Luanti world and currently shows a waiting state. Do
not deploy/merge it as a playable scene before the model checkpoint.

## First implementation plan

One web scene is the eventual target for desktop browsers and both native
shells. Walk and map will be camera/control policies over the same scene,
coordinates, entity IDs and streaming scheduler, not separate renderers.
Do not migrate features or remove the production voxel path in M0. The
live voxel stack receives production fixes only.

| Layer | Runtime boundary |
| --- | --- |
| Truth | Read-only, version-pinned njupt-map terrain, route graph, building/floor/room IDs and places. Convert coordinates once at load and retain the source ID. |
| Appearance | Read-only versioned blocks from P14: original authored and baked GLB/KTX2 plus collision derived from the same map inputs. Load spawn support and visible nearby blocks first, and share cache/visibility between cameras. Never treat a render mesh or texture as a new truth source. |
| Dynamic | Time, weather, timetable, room occupancy, events and pedestrian state are overlays keyed to stable IDs, with explicit timestamps. In M0 use a frozen capture time. Attach future players, campus vehicles and NPCs through an actor root with pose, input and collision separate from author data. |
| Play | Keep interactive state, tasks and user-authored construction in a separate layer/log against the world pin; no writes to truth, appearance, or published collision. Preserve hooks, not feature implementations. M4 can add walking, bike and campus bus interactions, schedule-driven NPCs, events and original modular building. No borrowed assets, names or art style and no violence. |

M0: consume only the two proof-of-quality places, pin the producer receipt,
and render the fixed W1/P4 cameras without altering the old world. At each
place, review references first, compare the capture, and fix the single
largest observed mismatch before considering extra detail. Builders do
not score their own scenes. M1 begins only after the M0 quality checkpoint
is accepted: walk South Gate to South Canteen 1, add the overhead camera,
and connect existing search, labels and floor UI to the same entities.
M2 expands to the whole campus and cuts over the web and native shells,
then removes the duplicated voxel/native renderers. M3 is dynamic
integration and M4 is play. Do not build future systems speculatively.

## Early handoff for native WebView checks

On a controlled development origin with this branch (no production deploy),
load `/world/next/probe/` as a top-level WebView document. For WebGPU, use
HTTPS or a loopback origin the WebView treats as secure; do not draw a
hardware-support conclusion from an insecure LAN HTTP URL.

1. Try `?backend=webgpu`, then `?backend=webgl2`, then no query for auto.
   An explicit request reports unsupported if a different backend wins.
2. Let the demo finish its 2 s warmup and 10 s recording in the foreground.
   Save the JSON and a screenshot showing the actual canvas (a blank
   canvas is a failure even if an API initialized). Run three times per
   configuration without changing viewport or power mode. Record hardware,
   OS, WebView/runtime version and any graphics errors alongside it.
3. The report gives CSS/buffer dimensions, selected backend, Rapier floor
   contact and render **submission** intervals. This deliberately simple
   instanced scene is a capability probe, not campus performance or
   screen-presented frame telemetry. Use the same pinned campus scene to
   measure the eventual actual-frame and download gates.

## Prove the browser assumptions

```sh
npm ci
CHROME_PATH=/path/to/chrome-headless-shell node scripts/smoke/world-next.mjs
```

The probe uses the repository's EdgeOne rules in a local HTTP server. It
checks that the old page and iframe keep COOP, COEP and DIP while the pilot
has none. Under that policy it checks (1) a presented WebGL2 frame, (2) a
WebGPU rendered texture readback, and (3) an automatic fallback to WebGL2
when GPU access is absent. All three simulate a Rapier contact and assert
that the page is non-isolated and SharedArrayBuffer is unavailable.
WebGPU screen presentation is a separate test: this cloud SwiftShader
build cannot allocate the swap-chain shared image, even though offscreen
render/readback works. This is not a phone or Android WebView test.

## First review slice

- Wait for P14's versioned W1 bookstore forecourt and P4 southwest library
  corner models/colliders and their manifest. Preserve the producer's
  coordinate origin, metre units, world orientation and source revisions.
  Assets are build outputs; do not commit GLB, KTX2 or reference photos.
- At both frozen second-volume eye points, keep the original camera
  direction, vertical FOV, viewport, and crop. Record exact inputs and how
  the camera is transformed. A supplemental close-up does not replace P4.
- Prepare private old/new/reference comparisons. Only expand with owner
  approval if the change is visibly more faithful than 1.0.26; otherwise
  record the diagnosis and stop the pilot's expansion.
- For the full comparison, recruit at least four new judges who have not
  seen previous volumes or built either candidate: two from Default, two
  from P17. Each judge rates both releases at all seven frozen views.
  Pair within judge and view; never infer an improvement from absolute
  scores across different panels. Lock recognition, then matching, then
  the preference ballot so later materials cannot prime earlier answers.
- Each judge gets a blinded preference pair for every view. Independently
  randomize left/right for each judge and view; allow tie or insufficient
  evidence. Ask separately which is closer to the real reference and which
  is more inviting to explore. Keep those measures separate from matching,
  strict structure, and recognition. Precommit the manifests and answer
  keys; report one row per judge with both releases and paired deltas,
  plus how many judges improved, tied, or went the other way by metric.
  Report the two-camera owner preview separately from this full panel.
- For the playable scene, check that the first displayed frame is an actual
  textured scene with spawn support ready. The eventual guardrails are
  <=5 s desktop, >=30 FPS on a real midrange mobile device, and <=30 MB
  first download. SwiftShader and desktop/mobile viewport emulation do
  not certify phone performance.

Budget this checkpoint to route/headers/loader, two camera captures and
one input/collision path. No wider campus asset production or native
integration here. Durable commits and this record are handoff points.

## M0 lighting-only A/B

In a disposable njupt-map checkout of world-three-pilot at 31a63bd, fetch
the world-v1.0.26 tag as well so the truth compiler can verify its pinned
inputs. Build the frozen static directory per P14's runtime README. Run
`node scripts/world/lighting-harness.mjs /disposable/njupt-map /built/checkpoint/static`,
then run P14's capture.py with the same W1/P4 cameras, WebGL2 and signed crop.
Set WORLD_LIGHT_LOOK=baseline and WORLD_LIGHT_LOOK=daylight to select the
two looks. Use different output files. Do not apply the harness to the
author's working tree or to the production page.

Both looks use the same bundle (Three r180 in the capture harness), exact
geometry and materials, the same fixed poses and the same frame warmup.
The solar time is a reproducible test condition, not an inferred photo
timestamp: 2026-09-15 15:15 CST, 32.1136° N / 118.9283° E; altitude 35.75°,
azimuth 247.91° from north. Changes are lower cool sky fill, one solar
direction, three feathered cascades (13/46/160 m), ACES Filmic and light depth haze.
The coplanar diagnostic ground finishes receive shadows but don't cast on
one another. This isn't a rule for future terrain and hill occlusion.
Baked indirect light and local AO aren't in this pass; don't count them
twice when P14 supplies the lightmaps. Trees and materials stay unchanged.
These are diagnostic views, not the final likeness bar or mobile signoff.

### Lighting controls for the unattended M0 loop

Use WORLD_LIGHT_LOOK=contrast for the stronger starting point: sun 4.40,
sky/ground fill 0.29 (formerly 2.95 and 0.60), the same solar position and
ACES output, initially exposure 1.12. The render receipt records all three
values. The archived daylight setting remains available for A/B. The exact
ratios are engine light settings, not measured illumination at the campus.
The comparison harness also accepts WORLD_LIGHT_FILL, WORLD_LIGHT_SUN and
WORLD_LIGHT_EXPOSURE for bounded individual overrides. In the browser these
are fill, sun and exposure query options in the static experiment only.

The contrast setting adds half-resolution GTAO for short contact shadows
from depth; WORLD_LIGHT_AO=off turns it off. GTAO is not a source of bounce
light. For Cycles-baked indirect/AO comparisons, set WORLD_LIGHT_AO=off for
**both** the baked and unbaked image (WORLD_LIGHT_BAKED=on also suppresses it
as a safety guard). Do not mistake this guard flag for loading a lightmap:
the render assets must contain the approved bake and its UVs.

The long loop may tune these using the frozen cameras without waiting at
each iteration. Record the single largest visible gap, the changes and the
render receipt per iteration. Keep the final W1/P4 captures separate for
two fresh paired judges against 1.0.26. No wider route before the M0 decision.

### Segmented runtime checkpoint

The next-segment handoff lives in the runtime lane of the private world board.
Do not run Persistent: use direct Astra 6.3 xhigh for decisions/visual review,
high only for mechanical work. Each independently reproducible checkpoint
is pushed with its evidence, next action and blocker.

For the brighter shadow detail without moving the sun, try
WORLD_LIGHT_LOOK=balanced (sun 4.40, fill 0.43, ACES exposure 1.12).
This is a candidate, not the locked art direction. The capture adapter
supports the old one-draw harness and the newer bake harness, in which the
last presentation draw must also call the selected post-processing path.
With an actual occlusion bake bound (including bake=ao) the default is to
leave runtime GTAO off. For a GTAO-only A/B use bake=off on both sides,
toggle WORLD_LIGHT_AO, and check both the runtimeAo receipt and the final
PNG hashes. For the Cycles A/B keep GTAO off explicitly on both sides.

### W1: verify the bake reaches the final pixels

This is a frozen-eye W1 diagnostic, not artwork approval. Use the P14 capture
source at `aa73326de5a28c2ab458b54b401a08a2bb67fd22`. Build the checkpoint
against the published 1.0.26 pack, replace its W1 GLB with the following
deterministic bake, and update that asset's SHA-256 in `static/manifest.json`.
Run the lighting harness adapter above once before capturing.

```sh
python world-three/tools/export.py --author world-three/authors/bookshop.py \
  --spec "$OUT/truth/bookshop.json" --output "$OUT/static/bookshop.glb" \
  --bake-size 256 --bake-samples 128 \
  --bake-light world-three/tools/daylight-a4ccadf.json

for backend in webgl2 webgpu; do
  for mode in off ao on; do
    WORLD_LIGHT_LOOK=daylight WORLD_LIGHT_AO=off \
      python world-three/tools/capture.py "$OUT/static" --camera W1 \
        --backend "$backend" --bake "$mode" --software \
        --out "$OUT/evidence/W1-$backend-$mode.png"
  done
done
```

Verify that all six captures have identical pose, sun, exposure and assets,
one W1 bake receiver, and `runtimeAo: false`. This W1 GLB reproduces the p9/p10
handoff hash `543f3eb1ef163ecdf363b153bfe6a955aa8fdf09a316ed348fe56371bcc8e0ce`.
The surrounding context was built from the published pack with the above
capture source (`4144ff3e12cddf1c3c49365595b2f73f01474ee42810609745732fbe86a8c3fd`).
The one 21,795-byte embedded KTX2 atlas hashes to
`5bae0e02414e19aa7146c7affeace2b9f73f6aee277ab88709c0f767607ceccb`:
linear transfer, `TEXCOORD_1` with the declared texture transform. Red is
glTF occlusion; GBA is square-root encoded **indirect diffuse**, not direct
sun, transparency, or a Three `lightMap`. The P14 node adapter explicitly
adds its squared channels after AO; a GLB load alone does not verify bounce.

Both WebGL2 and WebGPU (Chromium 151 software) change the same narrow
soffit band. All >2/255 RGB differences across `off` / `ao` / `on` stay in
full-frame rows 107–116. For pixels whose maximum channel difference exceeds
2/255, median Rec.709 luma decreases by 34/255 with AO alone; adding bounce
back raises it by 40/255 on both backends (measured on each step's changed
pixels). Full on vs. off is visually slight. The diagonal sun shadow and
dark storefronts do not materially change: this atlas binds, but it does
not illuminate the doors. Do not use more exposure as a fix for any missing
receiver coverage.

Separately, with WebGL2, `WORLD_LIGHT_LOOK=balanced`, bake on and GTAO off
in both frames, move only `WORLD_LIGHT_FILL` from 0.29 to 0.43. At the fixed
door-shadow sample [140,127,156,140), Rec.709 median luma rises 33.1→47.1/255.
That is direct evidence for W1 at this frozen eye, not P4, the newer photo
diagnostic eyes, or a hardware-performance measurement.

### Walk ↔ overview minimum

Use the staged stream bundle below at `/world/next/`, not the P14 capture
page itself. The page defaults to W1; `?camera=P4` selects the other spawn.
`backend=webgpu|webgl2` forces the requested backend. Local loopback or HTTPS
is required by WebGPU and the asset digest check.

The mode buttons set the view of one Three scene on one canvas. Overhead
follows the player's horizontal location where the ground fits, with north
at the top. Walking and look controls are paused in that mode. Returning to
walk preserves facing and uses the same Rapier body and collider. There are
no map labels, search, layers or native integration yet. This interaction
sample does not replace the lighting capture harness or certify art or hardware
frame rate.

With the checkpoint staged and the dev server running on port 4368:

```sh
CHROME_BIN=/path/to/chrome-headless-shell node scripts/world/camera-smoke.mjs
```

This smoke drives keyboard movement, coarse-pointer hold on a 411×740
emulated screen, and walk/overview/walk on software WebGL2 and WebGPU. It
checks the player remains fixed overhead, then returns to the same spot
without re-requesting any resident asset. Screenshots go to
`WORLD_NEXT_EVIDENCE` (default `/tmp/world-next-camera-smoke`).

### Continuous ground and streamed appearance

Use the pinned P14 compiler (`aa73326de5a28c2ab458b54b401a08a2bb67fd22`)
and its matching checkpoint. The previous fan-shaped checkpoint is a capture
input, not a runtime bundle. Stage a clean directory then copy its contents
under the gitignored `public/world/next/assets/`:

```sh
python scripts/world/stage-next-ground.py --source /path/to/njupt-map \
  --pack /path/to/world-v1.0.26/world.pack --checkpoint /path/to/checkpoint/static \
  --out /tmp/world-three-stream-stage --seam-fixture
```

Omit `--seam-fixture` for a regular preview. The adapter reuses the author's
terrain and visible ground polygons, altering only the extent from camera
fans to one 512 × 576 m rectangle. Stage checks full projected triangle
area and that each interior edge has exactly two incident faces. Water is
excluded from the canonical support mesh. Builds may be compared byte for
byte; do not edit source meshes in the web checkout or treat the old pack
as a browser fallback.

The 40,851-triangle ground starts once (1,155,130 raw bytes in this fixture).
It covers the overview before detail loads; the north-up view is fitted within
its extent, including at the perimeter. Shadows refit to the active camera.
Each 64 m owner cell carries whole background buildings, drawn and queued
against their actual extents. No building is cut along a cell line. One
unmodeled backdrop is listed in `missing_proxy_authors`, not invented.
The loader queues near-to-far, downloads or holds at most two prepared
blocks at a time and attaches at most one block per rendered frame. Ground
never reloads on mode changes; overview may request more appearance blocks
once, and both cameras share the resident cache. There is no far-block
eviction in this bounded preview.

The background blocks are **visual only**. The single welded ground provides
support, and the two detailed architectural GLBs still supply temporary
obstacles. This does not replace the authored collision handoff, architectural
materials, or campus-wide streaming. No device performance claim.

With the QA fixture staged and server running, run
`CHROME_BIN=/path/to/chrome-headless-shell node scripts/world/ground-seam-smoke.mjs`.
It holds the neighbor's appearance requests open, captures the uninterrupted
ground in overview, and walks across the 192 m S tile line on map pedestrian
segment `仙林/way/0490` in both directions before releasing detail. The
ordinary camera smoke also checks both backends and emulated touch on W1.

### Review and publish the preview artifact

`world-next.release.json` names this preview's immutable archive. The archive
contains only generated scene data and the Basis decoder; no reference media,
review poses, QA spawn, or source checkout. Do not commit the generated
assets. Preview staging checks the compressed bytes, rejects unexpected
members, and validates the manifest's source, inventory and per-file hashes.

For a local production review, pass the supplied archive and run the normal
build. The existing Luanti preparation still uses `world.release.json`
unchanged. For a clean automated deployment, first attach these exact bytes
as `world-three-pilot.tar.gz` to the pinned njupt-map release; then review and
merge the code. A missing or modified release asset fails the build rather
than publishing a blank playground. The preview does not publish a release or
initiate deployment itself.

```sh
WORLD_NEXT_ARCHIVE=/absolute/path/world-three-pilot.tar.gz npm run build
CHROME_BIN=/path/to/chrome-headless-shell node scripts/smoke/world-next-production.mjs
```

The second command checks the built route's navigation and sitemap exclusion,
every preview asset hash, and the old world's three isolation headers. It
does three cold desktop trials in separate Chromium contexts. First-walk time
is navigation to the first observed 5 cm of successful keyboard movement;
first-view bytes count completed same-origin uncompressed HTTP response
bodies by that cutoff. This is a local software-rendered baseline, not CDN
transfer measurement or physical-device signoff.

### Full viewport candidate

The immersive diff starts at StuDev `80b28fa` (the existing production
preview), not the unmerged lighting branch. It changes the page box and
floating controls only; the scene release, camera math, renderer, collision,
controls, and asset URLs stay the same. `/world/` keeps its existing
head rules and embedded layout.

Build the base and candidate separately with the same release receipt. Run
the candidate against both built directories:

```sh
WORLD_NEXT_BASE_DIST=/path/to/base-dist CHROME_BIN=/path/to/chrome-headless-shell \
  node scripts/smoke/world-next-immersive.mjs
```

W1 and P4 replay with an identical 480×270 canvas and no floating UI in
the capture. These are fixed regression views, not new blind holdouts.
Check the actual full viewport separately: desktop mouse and keyboard,
411×740 touch walking and turning, both cameras, help and credits, and
a 411×740 touch run with the old site's erroneous 50px body-height rule
simulated. The WebView-size case is a browser simulation, not native testing.
Compare full-viewport device cadence at the actual backing-buffer size;
the framed lighting device run is not a substitute.

### Campus clock and photograph light

The interactive page uses the wall-clock instant and the Xianlin coordinates,
not the viewer's local hour or a date baked into the scene. The lighting rig
samples at most once a second, recalculates the solar vector at a minute
boundary (including after resume), and moves the existing sun and shadow
cascades without reloading the scene. Light colors are neutral by default,
with each original light's linear luminance retained independently.

A review pose can carry `light.referenceSun` in the local capture manifest:
`{kind:'capture-time',capturedAt:'2026-07-03T07:15:00+08:00'}` requires a
known offset and actual exposure time. Without it, an independently supported
`{kind:'shadow-estimate',azimuthDeg,altitudeDeg,evidence}` may provide an
estimated bearing (clockwise from the pose's north) and altitude, never an
invented timestamp. Save source hashes, geometry/picks and uncertainty with
the review pose. Reference sun is immutable during a capture and does not
change the live page. Archive uncertain images as such.

After building both product trees, run `scripts/smoke/world-next-solar.mjs`
with `WORLD_NEXT_BASE_DIST` and `CHROME_BIN`. It holds the old afternoon
instant for the white-balance A/B in both software backends, then modifies the
clock on the same new page through a day/night/day cycle; current time and the
fixed photo setup are tested separately. It does not attest to device FPS.

For the separate software performance receipt, build the two locked product
commits with the same published 25 scene files in each output. From the
candidate project (with its production build in `dist`):

```sh
WORLD_NEXT_BASE_DIST=/path/to/92f932a/dist \
WORLD_NEXT_EVIDENCE=/tmp/solar-performance-new-run \
CHROME_BIN=/path/to/chrome-headless-shell \
node scripts/smoke/world-next-solar-perf.mjs
```

Use an empty evidence directory: the benchmark writes and rereads its plan
before warming up or taking scored samples. Each backend runs 16 cold browser
contexts (eight per arm), paired in alternating ABBA / BAAB blocks. Both
production builds serve identical scene bytes over loopback with identity
encoding. W1 stays at the base's afternoon solar instant to isolate code
cost from lighting and shadow differences at different times of day. The
first timestamp is observed after `renderer.render`, not proof of a displayed
frame. The runner sends a real W key at the correctly sized canvas, records
first 5 cm of motion, and samples render-loop intervals while continuing to
walk for at least 1.2 seconds and eight intervals. Extremely slow software
adapters can take longer to supply eight intervals. Count only HTTP bodies finished by that first movement. Render-loop
intervals on SwiftShader are neither GPU timings nor physical WebView FPS.
The test does not certify visual holdouts or decide the release.
