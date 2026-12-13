# Library west-entrance risers

The published ground already contains the author's mural and its bind to
36 vertical rows (72 triangles). The runtime creates a UV chart and
partitions only the GPU draw indices within the original stone mesh.
No horizontal tread is selected; the ground object, positions, support
indices, winding, capsule parameters and Rapier input remain unchanged.
The source of the artwork is the staged author data, not a reference photo
or a new external texture asset. The author runtime's original drawing
recipe is reused.

The smoke uses the exact ce2af67 stage (manifest 7b53e079…, ground
35495248…). Both sides stand at the same revised library start. The
unpainted runtime has the same map and pose as the new runtime. Use the
normal published asset lock for actual deployment; this branch intentionally
does not set StuDev to the held ce2af67 archive.

```sh
WORLD_NEXT_BASE_DIST=/path/to/v021/runtime/dist \
WORLD_NEXT_DIST=/path/to/this/runtime/dist \
WORLD_NEXT_RISER_ASSETS=/path/to/exact/ce2af67/stage \
WORLD_NEXT_EVIDENCE=/path/to/output \
CHROME_BIN=/path/to/chromium \
node scripts/smoke/world-next-library-risers.mjs
```

The run checks all 36 rows were attached by the initial ready marker,
captures the foot-of-stairs view and sends trusted W on the forecourt.
It does not claim a complete stair ascent, real device timings, approval of
the separate teaching asset, or that the unpublished start is online.
