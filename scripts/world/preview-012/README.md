# World Three v0.1.2 walking review

This is a review candidate, not a production pin. The source commit is
`40b97ec6d68538f3152b9eef818d354e82c1c848`; the archive is pinned by
`review-lock.json`. The shipped release lock is unchanged. Use a throwaway
worktree and the standard production build prerequisites for this revision:

```sh
cp scripts/world/preview-012/review-lock.json world-next.release.json
npm run build
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/compare \
  WORLD_NEXT_CASES=W1,P4 node scripts/smoke/world-next-named-walk.mjs
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/gate \
  WORLD_NEXT_BACKEND=webgpu WORLD_NEXT_CASES=south-gate \
  node scripts/smoke/world-next-named-walk.mjs
```

For the old production comparison, use its unmodified v0.1.0 dist with
`WORLD_NEXT_DIST` and only `W1,P4`. The old pack does not have a South Gate
spawn. On both releases, the script runs the actual page and Rapier controller
with trusted browser keyboard input and collects its eye position per rendered
frame, along with screenshots. It blocks off-origin traffic and records those
URLs separately. Wall-clock holds are fixed; distance is not an FPS benchmark.
The smoke tests successful input and evidence collection, not approval of the
pool crossing. No real device or held-out image is involved.

## What happened

* W1 and P4 started at the same horizontal positions under WebGL2 and walked.
  W1 moved 0.650 m (old) and 0.780 m (new); P4 moved 3.640 m and 2.860 m.
  The largest resting eye-height difference at either start was below 0.1 mm.
  At W1 new flank block storey lines are visible; the library shows more of
  its layered silhouette, but the road and lawn still have no tree crowns.
  This was a short P4 walk, not up the steps. Neither run is a speed comparison.
* South Gate WebGPU, 640×400: trusted W for 15 s then D for 7.5 s moved 9.107 m
  net from `[48.5,-14.87990,828.5]` to `[53.61034,-15.88030,820.96198]`
  (east/up/south). The gold text and pool are visible, but the player steps
  into the pool and rests on the water: subtract the controller's 1.6 m eye
  height and 0.02 m spatial tolerance, yielding -17.5003 m, versus the declared
  water level -17.5 m. This is not a walk through the gate.
* Source cross-check: no ground triangle from any group covers the end
  coordinate. The water primitive (36 indices; flat Y) is in south-gate.glb.
  The terrain path respects `support:false`, but `attachModel` generates a
  collider from every GLB mesh, including this primitive. Explicit authored
  collision must be consumed separately from appearance; do not infer
  collision from a material name, transparency, or local palette.
* Tree and paving/riser author records exist in the pack, but this production
  base consumes only context mesh groups and model geometry, not those fields.
  Don't treat the absence as a streaming failure or fix it in individual
  models. Need explicit cross-line contract before adding those consumers.
  No switch, live deployment, performance sign-off or independent likeness
  sign-off was done.
