# Campus overview uses the walking scene

The v0.2.1 archive's flat overview is a color grid, not a low-detail
three-dimensional model. The overview camera now renders the very same terrain,
authored GLBs, low-detail building meshes and tree instances as walking. It is
a north-up, 52° orthographic view fitted to the published campus bounds; there
is no hard-coded campus extent, color atlas, second set of buildings or change
to the movement controller. The walk camera retains its original position and
orientation. The browser smoke checks the real release archive, waits for all
coarse tiles and for all tree tiles to be attached, asserts no atlas request,
then switches back and checks the walking origin.

The overhead view uses one world-aligned shadow map, refreshed as the static
scene arrives and reused while settled. The walk camera retains its cascades.
The afternoon fill test increases hemispherical ambient irradiance only
(0.43 to 0.70 before the existing solar-height multiplier), with no change
to sun angle, direct intensity, exposure, materials, walk distance, or package
lock. The point is to retain sunlight and shadow boundaries while making the
ground inside shade readable, not to match an uncalibrated photo's exposure.

Run the focused checks with `npx vitest run src/campus/game-next` and
`npx tsc --noEmit`. Stage the locked v0.2.1 release and build the production
site. With a Chromium binary available, set `CHROME_BIN` and run:

```sh
WORLD_NEXT_DIST=dist WORLD_NEXT_EVIDENCE=/tmp/world-overview \
  WORLD_NEXT_REPEATS=1 node scripts/smoke/world-next-campus.mjs
```

Repeat with `WORLD_NEXT_BACKEND=webgpu` where supported. Local production
screenshots are a development comparison, not acceptance on the deployed
site or evidence of physical-device frame rate.

### Early overview exit under slow far tiles

Keep the resident scene and nearby downloads on return to walking; cancel
only obsolete in-flight survey requests that are not near the returned
walking camera. Discard the old completion even when an already-started
decoder cannot be stopped. This does not increase the two-slot queue and a
cancelled survey request does not consume a network retry.

With the same release staged, run `world-next-overview-preempt.mjs` to hold
two real distant tiles at the loopback HTTP boundary. It tests the walking
request and W displacement **before** either stalled response is released.
Use `WORLD_NEXT_EXPECT_PREEMPT=0` against 911b245 as a negative control.
