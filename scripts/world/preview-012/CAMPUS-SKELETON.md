# Runtime candidate for the campus skeleton

Candidate locks the released v0.2.0 archive from producer 0631832. It
does not deploy itself. The previous v0.1.2 is the paired baseline,
not a full-campus acceptance artifact.

## Pack boundary

- Coordinates are the existing local east/up/south units. The package
  owns `terrain.bounds` (west, north, east, south) and `minimumUp`.
  Overview fits all four edges, with sky in the aspect-ratio margins.
  It suppresses aerial distance fog only in overview; walking keeps its
  original fog and player position.
- Keep the existing startup `context`. The old JSON mesh chunk format
  accepts optional `kind: "terrain" | "skeleton"`. Only support groups
  in terrain/startup meshes create ground colliders; a water-only tile
  may draw but cannot add support. Before adjacent terrain arrives the
  walker brakes at the loaded edge. For a named start outside the startup
  context, only the necessary support tile is added to startup work.
- Walking admits nearby support and geometry within the horizontal
  view up to 700 m; this is independent from the near-physics radius.
  The six authored model requests are admitted on entry, not held back
  by the old 52 m rule. Startup support is rendered before the first
  background queue tick. Distant terrain geometry keeps its collider
  work pending until the walker approaches. A signed overview asset
  is requested only in overview; when present it replaces, not
  overlays, the detailed scene. Two in-flight/prepared items share the
  queue, at most one attach per render frame.
- The start ground already ships the verified tree records. The
  renderer uses their original seats/dimensions (including small
  plants); procedural instanced crowns and palette follow the cited
  njupt-map implementation. Plants never become colliders or photo
  textures. Near trees cast shadows; distant tree LOD is cheaper.
- The published fixed photo eye is selectable at
  `/world/next/?camera=south-gate-photo`. It is read-only, not a spawn
  or independent holdout. Click a camera mode to exit the fixed eye.
  Use the [pinned source camera](https://github.com/hicancan/njupt-map/blob/8ab1383d181fc3682705fc03421c58099dda430c/world-three/poses/south-gate-photo.json)
  and the already-used 960×540 reference crop.
- The picker lists only declared starts from the pack. The coordinated
  public keys are `south-gate`, `library`, `teaching-area`, `meiyuan`;
  never guess their positions. Pack may optionally select one default.
  Existing explicit W1/P4 camera probes remain available.

## Reproduce

Stage the exact archive and lock using the regular verified staging step.
Build the baseline and candidate separately. Use matching compression
for a meaningful transfer comparison; this loopback harness uses
identity bodies for both.

```sh
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/evidence \
WORLD_NEXT_BASE_DIST=/path/to/baseline/dist WORLD_NEXT_BACKEND=webgl2 \
  node scripts/smoke/world-next-campus.mjs
```

Run again for WebGPU. Default tests require all four starts, actual
walking, campus bounds, and all coarse assets requested before the
overview screenshot. For compatibility with v0.1.2 only, set
`WORLD_NEXT_STARTS=south-gate`. This measures local browser cadence,
not real handset/desktop GPU performance. Also run the independently
split, held-then-released terrain test:

```sh
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/seam \
WORLD_NEXT_BACKEND=webgl2 node scripts/smoke/world-next-terrain-seam.mjs
```

The seam test injects a flat two-strip fixture on loopback only. It does
not certify seams, collision topology, frame rate or download size
of an unreleased full-campus pack.

For the online comparison **after an approved deploy**, use the actual
public route, no mocked assets/headers, and confirm the expected manifest:

```sh
WORLD_NEXT_LIVE=1 WORLD_NEXT_EXPECTED_MANIFEST=<signed-sha256> CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/private-evidence WORLD_NEXT_REFERENCE_GROUND_TRUTH=/path/to/private-960x540-reference.png   node scripts/smoke/world-next-south-gate-photo.mjs
```

Without `WORLD_NEXT_LIVE` this is a local runtime diagnostic only.
Do not commit a reference image to the public repository.

The same seam tool with `WORLD_NEXT_REAL_SEAM=1` retains the verified
v0.2.0 ground bytes and withholds `terrain/0_7.json` before restoring it.
The only manifest injection is a test spawn at E42, S894.8 facing the
real starter boundary S896. It is not a product start.

## Initial exact-package release screen (not a sign-off)

In the local WebGL2 SwiftShader pair at South Gate, v0.1.2 main and the
v0.2.0 candidate had first-frame markers at 707 and 816 ms and first
successful movement at 1,014 and 2,121 ms. Identity bytes up to movement
were 9,009,782 and 9,276,013. The 31 early RAF intervals had P95 267 and
633 ms. This single paired software screen **does not clear** the
performance gate, establish statistical variance or certify device FPS.
All four published starts walked in this run; overview fetched and drew
its separate atlas, and continuous input could cross the real withheld
terrain seam after the tile arrived. The screenshots on this build are
not public-site visual acceptance.
