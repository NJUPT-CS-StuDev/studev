# World Next native checkpoint

The measured page is P17's `/world/next/` at
[`6667ca1`](https://github.com/NJUPT-CS-StuDev/studev/commit/6667ca12063e78d127059146d7803564ec037871),
not the separate boxes probe. P14's
[`aa73326`](https://github.com/hicancan/njupt-map/commit/aa73326de5a28c2ab458b54b401a08a2bb67fd22)
authors and the pinned 1.0.26 truth generate both actual GLBs, context and
W1/P4 cameras. P17’s welded ground has 40,851 triangles and 19 visual proxy blocks. The earlier `2b3d77a` was the separate start-of-task baseline; the new streaming revision landed during Windows tests and was pinned for a separate run. This is the
walking preview's default asset assembly, not a locked final art or Cycles
lighting review. No reference photos, generated assets, or deployment are
included in this commit.

## Build inputs and local serve

1. At the pinned njupt-map checkout, make its `world-three/truth/sources.json`
   truth commit available locally. Install its locked Python and
   `world-three/runtime` npm dependencies, use the expected Blender 4.3.2,
   and run `python world-three/tools/build_checkpoint.py --pack WORLD_PACK --out OUT`.
   Verify WORLD_PACK and the resulting files against [inputs.json](inputs.json).
   World terrain comes from the pack at the site’s pinned revision, not from
   the voxel mesh renderer.
2. At the pinned StuDev checkout, install its lockfile. Retrieve the
   public `campus-pointer-v5.json` snapshot for SiteLayout and check the
   recorded digest. This shell pointer is not scene truth.
3. Run P17's `python scripts/world/stage-next-ground.py --source MAP_CHECKOUT --pack WORLD_PACK --checkpoint OUT/static --out STAGED` using the map environment from step 1. Do not pass `--seam-fixture` for these samples.
   Build the actual World Next page with
   `../build-native-world-next.sh WEB_CHECKOUT WEB_SHA STAGED CAMPUS_RELEASE_JSON OUTPUT_TAR_GZ`.
   The desktop and emulator use the same page archive. The build retains the
   actual Astro layout and excludes the unrelated search-only build hook;
   it omits unrelated pages and audio from the archive. Compare served files against the receipt; the generated Astro-island
   HTML ID may differ by build path.
4. Use a local trusted loopback origin and `/world/next/?camera=W1&backend=webgpu`
   (or `P4` / `webgl2`). The standalone WebView hosts are for measurement
   only. Production settings, native rendering, and deployed assets are
   unchanged.

## Windows WebView2 results (6667ca1)

Four independent cold-profile first navigations on Windows build 26300 /
WebView2 **158.0.4370.61**, AC online, 2800×1840 display and 250% scale.
Host client 2220×1510 physical pixels; draw buffer 1269×561 in all cells.
Visible WebView captures and filtered presentation events are included.
One sample per cell, with 5 s warm-up and 10 s stationary window. No GPU flags.

| Spawn | Actual backend | Stationary presented FPS | Cold first scene presentation | Cold local HTTP body |
|---|---|---:|---:|---:|
| W1 | WebGPU | 60.00 | 928.348 ms | 2,789,547 B |
| W1 | WebGL2 | 59.80 | 1,258.618 ms | 2,789,547 B |
| P4 | WebGPU | 60.00 | 843.051 ms | 2,772,869 B |
| P4 | WebGL2 | 59.90 | 884.800 ms | 2,772,869 B |

| W1 fixed walk: S 6 s, W 6 s | Travel | Median | P95 | Worst |
|---|---:|---:|---:|---:|
| WebGPU | 30.781 m | 16.6625 ms | 17.036 ms | 17.366 ms |
| WebGL2 | 30.496 m | 16.655 ms | 17.053 ms | 33.822 ms |

Out/back followed the preview’s Rapier walker with the default W1 heading;
horizontal endpoints were within 0.0012 m and 0.1311 m of start. This stays
inside the initially loaded blocks, with no new download during the walk.
At W1 the first presentation after both initial background blocks attached
was 1,195.247 / 1,308.809 ms (GPU / GL). P4 did not request proxy blocks
from its spawn in these runs. All successful encoded
response bodies use gzip level 6 when beneficial, excluding headers; the
local server's totals agree with WebView Resource Timing.

A presented frame needs matching renderer/compositor display feedback in the
Chromium trace. This is not page callback FPS, hardware panel scanout, whole
app launch, mobile performance, or the production network gate. The short
route is not a test of an active streaming boundary. The isolated, interrupted
Windows sample was excluded, not averaged.

[Windows raw receipts](windows/) · [Recomputed summary](windows/summary.json) ·
[Reproduction and sampling method](../native-world-next-windows/README.md) ·
[Previous revision, separate baseline](windows-baseline/summary.json).

Captures: [W1 GPU](windows/W1-webgpu.jpg) · [W1 GL2](windows/W1-webgl2.jpg) ·
[P4 GPU](windows/P4-webgpu.jpg) · [P4 GL2](windows/P4-webgl2.jpg).

## Android emulator compatibility (6667ca1)

Same pinned site and manifest as Windows. Android 36 x86_64 emulator,
Google Android System WebView **133.0.6943.137**. For both W1 and P4 the
Auto page reported **WebGL2**, `loaded=true` and no pending/failed blocks.
Nevertheless, both screenshots show the shell and a dark scene canvas
rather than the campus. **Default emulator (SwiftShader) did not pass visible scene
loading.** The page exposed `navigator.gpu`, which does not establish the
backend used. The intentionally isolated host blocked the external campus
metadata request; the matching console warning is not an asset-load error.

On a separate emulator run with only the emulator's `-gpu host` option
changed (NVIDIA RTX 5060 Laptop via the host), both W1 and P4 visibly
rendered. The actual backend was **WebGL2** in Auto for both. This
distinguishes the observed GPU modes; it does not establish the root
cause of the default-mode blank canvas or imply WebGPU support.

No emulator frame timing, FPS, or inference about a physical phone.
[Default receipts and captures](android/default/) · [Host-GPU receipts and captures](android/host/) ·
[Emulator test fixture](../native-world-next-android/README.md).

## Stream-in during walking

Separate cloud QA: [mapped seam route, held control, release run, and compositor witnesses](stream-walk/).
This does not add a Windows or Android device measurement.

At the locked 80b28fa web baseline, [the unthrottled replay](unthrottled/)
adds both software backends, initial-movement / nearby-readiness byte
cutoffs, and an independent reconciliation to gzip HTTP bodies.

For the later frozen west-stair lighting candidate, see the
[cloud preflight and physical-device checklist](../native-world-next-stair/README.md).
It locks different appearance inputs from this preview baseline.
