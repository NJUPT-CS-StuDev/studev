# World Next pilot: web checkpoint

The candidate has a standalone, unlinked, noindex `/world/next/` route. It does
not import or stage the Luanti world and currently shows a waiting state. Do
not deploy/merge it as a playable scene before the model checkpoint.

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
