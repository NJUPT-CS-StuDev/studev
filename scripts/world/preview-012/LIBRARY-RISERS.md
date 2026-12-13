# Library west-entrance risers

The published ground already contains the author's mural and its bind to
36 vertical rows (72 triangles). The runtime creates a UV chart and
partitions only the GPU draw indices within the original stone mesh.
No horizontal tread is selected; the ground object, positions, support
indices, winding, capsule parameters and Rapier input remain unchanged.
The source of the artwork is the staged author data, not a reference photo
or a new external texture asset. The author runtime's original drawing
recipe is reused.

Both sides must use the same published v0.2.1 stage (manifest
`cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`,
ground 35495248…). This keeps the original public library start and does
not use the held ce2af67 asset or its moved start. The smoke saves the
initial ready view and a second frame after the model requests and draw
ticks. No loopback manifest or asset is substituted.

```sh
npm run typecheck
npm run test:campus
WORLD_NEXT_BASE_DIST=/path/to/main/dist \
WORLD_NEXT_DIST=/path/to/this/runtime/dist \
WORLD_NEXT_EVIDENCE=/path/to/output \
CHROME_BIN=/path/to/chromium \
node scripts/smoke/world-next-library-risers.mjs
```

The run checks all 36 rows were attached by the initial ready marker,
captures the foot-of-stairs view and sends trusted W on the forecourt.
It does not claim a complete stair ascent, real device timings, approval of
the separate teaching asset, or a changed start.
