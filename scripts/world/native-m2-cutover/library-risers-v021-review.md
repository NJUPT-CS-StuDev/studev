# Library west risers: v0.2.1 independent review

Reviewed remote `twin-world-library-risers` at
`feee75c0dbbfa3f7fece31976a398e59d6fb7fc4`, based on
`2fccf71782b309b7374eaa5e9c6b5ed91b870200`. The isolated rebase replay
`3c7782db0af215e97a0e299d291282bca089525c` had the same entire app
source, dependency files and pack lock; the remote adds only changes in
the smoke and author notes relative to that replay. The review included
fresh checks using the remote head's files.

- `npm run typecheck`: passed (exit 0).
- `npm run test:campus`: 56 files, 335 tests passed.
- `npm run build`: 46 static pages; the official v0.2.1 pack staged all
  244 files unchanged. No deployment was made.

## The actual official start on the official package

Official archive v0.2.1, manifest SHA-256
`cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`.
The published library start remained E56.16 / S193 and faces east
(VFOV 65°, observed eye up ≈−11.85 m). This is the unmodified start
from the application lock. The held teaching archive was **not** used.

Two separate 960×600 Chromium 149 software-renderer captures (one in
actual WebGL2, one in actual WebGPU) both showed only fragments of rows
**19–36: 18 of the 36 risers**. Rows 1–14 are behind the eye, 15–18
lie below the crop, and the remaining rows are laterally cropped.
Independent per-row scan lines confirmed the paint for each of those
18 rows in both screenshots. The runtime's 36-row status means the
paint exists, not that 36 rows are visible from the start.
[Evidence and screenshots](https://github.com/hicancan/njupt-photos/tree/db3cdfbbcbe22f598f9f53fd388c9edb6ce188da/review/m1/library-risers-native-v021).

Both actual backends also drew geometry overview, returned to the same
walking position, and moved east at least 0.226 m after a real W input
without reported runtime errors. That is an early functional switch
check in a minimal local shell with the actual candidate runtime and
unmodified official asset bodies. It is not a full-geometry overview
timing, native-shell test, complete stair ascent, or deployed result.

## Rapier check

Exact local replay vs its exact parent on the official package: the
actual terrain installation passed the same bytes into Rapier, and
readback from the actual colliders also matched. All 112 ground and
outer terrain inputs compared equal: 548,700 Uint32 indices (182,900
triangles), 98,160 Float32 vertices. Concatenated index SHA-256
`a32147eca2d792b765c9598ba0c1c0ddcb685f4e1b6a53d2593d58a53641875b`;
vertex SHA-256
`260fd23991d447a53c391ac1b61fad6f579cf54324ba01ab67df8daf327d1d08`.
Only GPU draw indices are partitioned into the 36 painted risers.
No change to the release lock, original support arrays, native freeze or main.

## Revised acceptance: all 36 after actual S input

Owner permits the initial-view cropping for this release and is keeping
the moved spawn with the teaching package. The independent walk-back
used the complete production build (not the earlier local test shell),
the exact official manifest and unchanged initial eye. No pose override,
asset or response substitution, or teleport. On actual software WebGPU
at 1200×540, holding a trusted S input moved the eye from
E56.160 / S193.000 to E39.721 / S193.003 (16.44 m). After key release
the full stair flight was captured with 55 loaded, no pending, failed
or runtime errors. The first slower WebGL2 software attempt walked
5.72 m before its test wait expired; it was not used as the full-view proof.

Independent projection and pixel checks found **36 visibly painted rows,
with both full lateral edges in the image**. The narrowest margin to the
edge of the frame was 47 px. The screenshot includes the toe, both
railings and the top edge.
[Full S-walk image and trusted-input receipt](https://github.com/hicancan/njupt-photos/tree/bb728451b0f192a84491203649d99bb851a1a11b/review/m1/library-risers-native-v021/production-walkback).
Image SHA-256
`2488b1a93adfbb56ec3d143011b438e9c56bcda3bf8bc7cc761b5109fef29b7f`.

From the exact candidate's built checkout, put the walk-back script
under `scripts/world/native-m2-cutover/` and run:

```sh
WORLD_NEXT_BACKEND=webgpu RISER_WALK_E=39.8 \
WORLD_NEXT_EVIDENCE=/tmp/library-walkback CHROME_BIN=/path/to/chromium \
node scripts/world/native-m2-cutover/replay-library-risers-walkback.mjs
```

Independent sign-off applies to the exact feee75c mural delta,
the unchanged v0.2.1 lock, both visual rendering paths, the checked
walking/overview switches, and the specified real walk-back. No
hardware performance, native shell, held teaching archive, or
different future SHA is approved by this receipt. Release remains
with the owner.
