# Offline collision contract probe

Reproduce using the exact v0.1.2 review archive and the standard stage
instructions in README.md. With the stage prepared:

```sh
node scripts/world/preview-012/collision-probe.mjs
```

The probe locks the complete manifest hash and its ground content hash. It
builds an independent Rapier scene using only the authored support triangles
and 125 authored prisms (50 solid, 75 overhead). The pool rim is a polygon
with an interior ring, kept hollow. It does not consult, load or change a
render mesh. The fixed-tick controller uses the same shape, speed, offset,
snap and autostep settings as the production preview. It is not the production
animation loop, doesn't enact its emergency reset, and produces no screenshots
or performance claims. Rendered water and the original false support have
already been observed in the separate browser replay.

The following checks deliberately distinguish three different results:

1. **Water cannot support a foot.** The inspection ray at the original browser
   endpoint hits nothing in this scene. Adding just a thin surface at -17.50 m
   makes the ray hit it; the mutation would fail the no-support assertion.
2. **A solid rim does not enforce dry traversal.** The support probe still
   hits the original -16.42 m rim. The same capsule can step onto it from dry
   ground at -16.50 m and continue over the inside edge. The targeted pool
   approach records 119 airborne steps after dropping off support rather than
   standing on water. Replacing render-derived colliders is necessary but not
   sufficient: the runtime needs a policy for entering a declared nonwalkable
   area. Do not increase the physical rim, fill the pool with an invisible
   support plane or tune the general step height to hide this result.
3. **Dry opening and columns are separate.** A deliberately chosen diagnostic
   path, west of the pool and through the authored inner opening, returned
   251.80 m in 14 legs with 5,928 grounded steps and no pool or airborne
   steps. Some ground ahead is classified as grass; this is not validation
   of designed public paths. A separate attempt into the near square column
   touches that exact collider and stops ~1.00 m before its center target;
   removing only the column family lets the same input reach the target.

Next: use the authored semantics for a bounded candidate, keep W1/P4 model
collision unchanged until their coverage is verified, and prove the water
boundary, dry passage and column contacts on both actual browser backends.
If appearance runs behind physics, hold a GLB response while attempting an
already-ready solid. Keep glass, paving and library steps as separate
regression cases; do not use an alpha or name heuristic. This receipt does
not repin or deploy, establish completeness of the authored volumes outside
South Gate, or certify physically continuous pedestrian routing.
