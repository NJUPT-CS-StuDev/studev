# Authored South Gate collision candidate

Review only. The production lock and current deployment are unchanged.
The v0.1.2 test fixture is the same 965,195-byte archive as the original
reproduction. Use the lock and stage instructions in README.md.

The archived South Gate authoring metadata now installs its static prisms
before appearance streaming. This is scoped to the frozen world source:
only the South Gate GLB skips render-mesh colliders; the other five GLBs
and the original base ground support are unchanged. The pool remains
visible, the hollow coping is solid, and the inner edge of that coping
limits horizontal movement into declared nonwalkable water. There is no
support plane, oversized collider, change to the controller's step
height, or dependency on GLB material names and transparency.

Reproduce with Node 24 and the usual cloud browser prerequisites:

```sh
node scripts/world/preview-012/collision-probe.mjs web/public/world/next/assets --boundary
WORLD_NEXT_BACKEND=webgpu WORLD_NEXT_EVIDENCE=/path/to/output \
  node scripts/smoke/world-next-pool.mjs
# Repeat with webgl2. WORLD_NEXT_SCENARIO=gate or P4 exercises the
# full dry opening round trip or the unchanged original library start.
# WORLD_NEXT_SCENARIO=P4-stairs also attempts the approach and ascent.
```

Offline, the new boundary stopped the old entry challenge at E 50.024,
with no airborne steps; a dry rail-free round trip and the solid column
positive/negative controls were unchanged. A separate cross-section from
E 49 to E 65 at S 195 climbed 4.864 m continuously on the installed
library stair support; this is **not** a browser walk from the P4 camera.
Raw browser traces and screenshots are kept separately from this code.
The local run uses software rendering, not a device or production
performance measurement.
