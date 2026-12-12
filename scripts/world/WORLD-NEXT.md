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
