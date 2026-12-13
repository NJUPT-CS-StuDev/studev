# v0.2.1 pin and visual tree adapter

This small candidate is v0.2.1 lock `1641cc4` plus the released tree
adapter. It contains no shadow-cache, draw-budget or diagnostic
performance changes. Window bands arrive already authored in the
release; the runtime does not infer additional windows.

For `kind: trees`, verify the usual member digest and decode the tile's
species dictionary and E/N/U instances. Shared bark and foliage from
the manifest and existing plant geometry are reused. The starter rows
and streamed rows share a deduplication set. A tile is requested in a
visible walking view, after essential nearby terrain and models. It
does not contribute to collisions, spawn support, or the separate atlas.

The 38 exact released members contain 1,702 new placements. A loopback
browser compares cold starts against **the same v0.2.1 lock with no
adapter**, verifies all four public starts, then turns in four directions
at the library and a test-only northern spawn supported by the original
released terrain. The latter only changes the test manifest's start
dictionary; all tile hashes and geometry still match the published pack.

```sh
WORLD_NEXT_BASE_DIST=/path/to/lock-only/dist \
WORLD_NEXT_EVIDENCE=/path/to/output WORLD_NEXT_CHECK_ALL_TREES=1 \
CHROME_BIN=/path/to/chrome node scripts/smoke/world-next-tree-tiles.mjs
```

This is a production-build loopback check, not public-site or hardware
sign-off. After authorised deploy, use the real
`/world/next/?camera=south-gate-photo` and compare the exact observed
manifest digest and rendered tree-tile counters on the live route.
