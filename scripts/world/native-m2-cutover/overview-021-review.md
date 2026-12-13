# Independent v0.2.1 overview check: 911b245

Baseline StuDev `ca7e73b3af085dca8b068292289b54b7c74bf9d0`; candidate
`911b2455322f3a8633b2390d1535e5e1fc5d7440`. The public v0.2.1 manifest
used for the scheduler replay has SHA-256
`cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`.
The candidate does not change that scene lock. The newer handoff branch
`3ec4f11` adds a device A/B harness and notes, not a runtime fix.

## Finding: slow overview-only work can block walking after early return

The 52° orthographic view uses the existing scene; the candidate does
not introduce a second renderer. But `world-preview.ts` switches the
shared loader to campus-wide work and back without releasing any
in-flight slots. `chunk-stream.ts` admits at most two pending requests,
irrespective of the current view. Returning before both requests settle
can leave walk-relevant work behind unrelated distant terrain.

Replayed the actual loaders and walking visibility code against the
same manifest. After three walking ticks at the public South Gate start
and two overview ticks, hold only the requests started during overview,
then immediately return to walk. Walk-position inputs are E=48.5,
S=828.5, north-facing, 65° vertical FOV, 1363×936 viewport.

| Runtime | Held on return | New walking requests over 600 mock ticks |
| --- | --- | ---: |
| ca7e73b | The single flat atlas | 48 |
| 911b245 | Both slots: `terrain/-1_0.json`, `terrain/-2_0.json`; ≈702/722 m away, both outside walk sight | 0 |

The candidate stayed at four attached / two pending; releasing just
one distant request let `bookshop.glb` start on the next tick. These
are scheduler ticks, not a measurement of a 30-second freeze, and
do not establish that already loaded ground cannot be walked on.
This is an early-return progress regression, even though a completed
overview can return to the correct position. Request a corrected candidate
and a regression covering early return with both slots slow. Preserve
integrity checks and the normal retry behavior.

From a checkout where both revisions and their source blobs are available,
using Node 24 and a copy of the v0.2.1 manifest:

```sh
node scripts/world/native-m2-cutover/replay-overview-early-return.mjs /path/to/v0.2.1-manifest.json
```

The separate existing focused suite passed **32/32 in eight files**
with Vitest 5.0.5 and Three 0.187.0 from the lock. Typecheck, production
build and browser outcomes reported by the author were not repeated here.

## Lighting and device scope

The fixed-temporal preview's hemispherical fill changes 0.43 → 0.70;
sun angle, direct intensity, exposure and source materials are
unchanged. On the supplied, already-used teaching-area 1152×720 A/B
frames (same eye, 58 attached tiles each, no failures), independent
recalculation of the same selection boxes yielded 8-bit luma medians:
shaded grass 12 → 22, path 51 → 77, wall 51 → 75; sunlit wall
161 → 168. This is a check of the supplied local screenshots, not an
independent render or live comparison. The overview's single shadow map replaces the active walking
cascades while there. This inspection does not certify real-sun
exposure, nighttime or visual parity. The existing tree caster mask
depends on the walking position at attachment (72 m); a campus
overview initialized from a different spawn can have different tree
shadow inputs even if its camera is identical. Track this separately
from the early-return regression.

For later physical-device A/B use P17's `3ec4f11` handoff, one matched
production build of each side, same manifest, actual hardware backend
and comparable viewport, cache and encoding. The existing A/B harness already waits for all 239 attachments, 38
tree tiles and two animation frames. It then checks the eye immediately
after switching back; this settled-return check does not substitute for
the early-return regression. Capture actual
presentation of the last attached geometry/tree tile, then switch back
and verify a **new walking frame** plus real input-to-displacement.
`pending=0` by itself does not mean the final ready item was attached
or drawn. Keep initial movement, overview fill and steady frames as
separate results. Existing Android/Windows shell freeze `c8df02d`
was not touched. No device, deployment or release sign-off.
