# Collision declaration across a source change

The consumer selects the authored gate collision only from the manifest's
`collision_authoring` declaration. It no longer uses `ground_source`
to select a physics path. Manifest/source/asset hashes remain checked
by staging and the existing asset loader. This change does not alter
the pinned archive, elevations, volume inventory, pool, or the other
models' collision.

Absent metadata is the older preview format. A present but malformed
declaration fails startup rather than falling back to appearance meshes.
The parser checks volume roles and vertical intervals, water records,
finite coordinates, closed rings and nondegenerate area; the current
declaration still covers only the South Gate GLB, not the other models.

To replay against the pinned build in a cloud browser:

```sh
WORLD_NEXT_CHANGED_SOURCE=1 WORLD_NEXT_SCENARIO=pool \
  WORLD_NEXT_BACKEND=webgl2 WORLD_NEXT_EVIDENCE=/path/to/output \
  CHROME_BIN=/path/to/chrome node scripts/smoke/world-next-pool.mjs
```

Repeat for WebGPU. The test changes only the two source fields in the
served manifest; the declared geometry and all asset bytes stay identical
to v0.1.2. This is a test-only stand-in for a future source SHA, never a
publication or a relaxation of production staging. It verifies the
player can reach the coping while the visual GLB is delayed, cannot
enter the basin, and still cannot enter after the GLB appears.

Result: both backends served the synthetic new source and reached
east ≈50.025 m, at the inner coping. After the GLB arrived, another inward
attempt moved 0 mm horizontally; measured eye height stayed at ≈−14.800 m,
not the old water-supported −15.880 m. No application errors. The static
build, typecheck and 14 focused tests passed. This is not a test of any
unpublished real archive or a deployment verification.
