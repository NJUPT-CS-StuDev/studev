# Frozen west-stair device preflight

**Scope:** the private P17 Astro **dev** fixture, not live /world/next/,
not the published 80b28fa preview, and not a recommendation to enable debug
lighting switches in a release. No native-shell or renderer changes here.

| Lock | Value |
|---|---|
| Runtime | `71cc4051018ad0f42fa99fdd3a788a26f804e764` |
| Appearance | `njupt-map@3a8e6d2` |
| QA manifest SHA-256 | `d26465782547a9862c30a02d4bd8611c9631928a58fba2739ec07afa35bdf66d` |
| Runtime library GLB SHA-256 | `b1ac45744ca0e2bdb0f991a4fdd57908d512886ddfe309c8e524e4370cd01f72` |
| Library spec SHA-256 | `54b44f2bca9139d48d3aab7330ac1407c0f1b78ae3a56819868eed5ff4e72a4e` |

## Build and cloud preflight

Follow the pinned runtime's [frozen stair assembly and device fixture](https://github.com/NJUPT-CS-StuDev/studev/blob/71cc4051018ad0f42fa99fdd3a788a26f804e764/scripts/world/WORLD-NEXT.md#device-lighting-fixture-private-astro-dev-only).
In particular use 1.0.26 inputs, Blender 4.3.2 and the west-rails recipe.
Read the frozen camera from the existing private handoff, not from a new
look-alike scene. Use [verify-stage.py](verify-stage.py) to compare the rebuilt file hashes and
install the unchanged canonical QA manifest, then place the derived files under
`public/world/next/assets`. The cloud rebuild checks the 23 referenced
scene assets plus two Basis decoders, in addition to the manifest itself. It doesn't copy the
private calibration, rendering assets or captures into this repository.

Start the standalone Astro dev server on loopback (`127.0.0.1:4378`
below). With the pinned web checkout as current directory, the local helper
adds per-resource auditing to a copy of the existing smoke. It makes no
runtime edits.

```sh
NATIVE=/path/to/native-checkout/scripts/world/native-world-next-stair
OUT=$(mktemp -d)
export CHROME_BIN=/path/to/chromium
python "$NATIVE/prepare-receipt.py" scripts/world/device-lighting-smoke.mjs \
  scripts/world/device-lighting-native-local.mjs
for backend in webgl2 webgpu; do
  RECEIPT="$OUT/$backend"
  mkdir -p "$RECEIPT"
  node "$NATIVE/gzip-loopback.cjs" 4378 "$RECEIPT/port" "$RECEIPT/http.jsonl" &
  proxy=$!
  until test -s "$RECEIPT/port"; do sleep .2; done
  WORLD_NEXT_ORIGIN="http://127.0.0.1:$(cat "$RECEIPT/port")" \
    WORLD_NEXT_EVIDENCE="$RECEIPT" WORLD_NEXT_BACKEND="$backend" \
    node scripts/world/device-lighting-native-local.mjs > "$RECEIPT/route.json"
  kill "$proxy"
done
python "$NATIVE/audit-receipt.py" "$OUT"
```

The audit checks the actual bytes of completed encoded HTTP response bodies
against Chromium ResourceTiming. It distinguishes gzip vs identity, and
separately reports completed decoded bytes. It excludes headers and any
partial in-flight bytes. The DEV shell/module graph and buffering proxy make
the cold counts and timings **QA-only**, not production CDN measurements.
The screenshot checks validate controls and visible output; they don't
supply first displayed frame or physical frame rate.

## One device session checklist

1. **Before collecting:** reserve the Windows interactive seat or an
   identified physical mid-range Android. Keep the QA origin on device
   loopback (Android may use authorized `adb reverse`) or approved private
   HTTPS. Use a QA WebView host with an explicit URL; do not send this DEV
   fixture through a release binary/production endpoint. The older static
   [Windows](../native-world-next-windows/README.md) and
   [Android emulator](../native-world-next-android/README.md) runners are
   references for tracing/hosting, **not** drop-in runners for these URLs.
   No app release, new signing credential or emulator benchmark is needed.
2. **Pin and log:** verify both hashes above in the tested origin, and
   record device model, OS/WebView engine version, refresh rate, canvas
   backing pixels, CSS size/DPR, AC or battery/thermal state and actual
   renderer. Test each supported backend separately; record unavailable
   WebGPU as unavailable rather than silently using GL. Cold navigation
   has a fresh profile, no service worker or browser cache hits.
3. **Stationary:** on `/world/next/`, use `camera=west-profile` and
   `camera=P4`. For each, append `backend=webgl2` (or `webgpu`) and
   `shadow-check=off|on&ao-check=off|on` (all four combinations). Do not
   append `light-check=walk`. Verify effective flags and same buffer size.
   Warm every cell equally and record the same steady interval (initial
   suggestion: 5 s warm-up, 10 s visible capture). Take a single screenshot
   outside the scored window. Keep recording overlays, extra tabs and input
   out of that window.
4. **Walking:** use
   `/world/next/?camera=walk-stair&light-check=walk&backend=webgl2`
   (or `webgpu`), with default shadows and AO. Hold real W or the on-screen
   forward control from E=48.5 m to E≥65.08 m and ΔY>4.60 m, then stop.
   Score a position-aligned portion through the platform, not equal
   wall-clock inputs on devices with different cadence. Preserve initial,
   ≥5 cm, and finish positions plus focus status. Diagnose stuck runs by
   checking approach contact, effective rise/tread and callback gaps
   before considering controller changes; no tuning in a scored run.
5. **Telemetry:** capture navigation to an attributable scene presentation
   independently of the `world-next:first-scene-submission` mark. Export
   completed `encodedBodySize` at `first-motion-submitted` and
   `initial-spawn-models-submitted` (near scene submission, not display).
   Verify the six expected initial files and record decoded bytes and
   position/timing separately. For steady cadence use the owned WebView2
   compositor presentation records on Windows; on Android attribute
   SurfaceFlinger present-to-present to the world-content layer. If only
   shell updates are visible, label that cadence shell-only and use a
   focused attribution trace or report world FPS as unverified. Report
   median/P95/worst frame time only from the accepted presentation series;
   never use rAF, screenshots or renderer callbacks alone for the 30 fps
   gate. Store private raw screen evidence alongside the QA handoff.

If comparing power, shadow or AO modes, keep scene digest, backend,
pixel size, warm-up and route constant. A difference attributed to CSM or
GTAO requires the corresponding other setting unchanged.

## Cloud receipt

Linux Blender 4.3.2 rebuilt the frozen spec and GLB byte-for-byte.
Chromium 149.0.7827.0 software rendering at 480×270: each backend verified
the four CSM/GTAO combinations at each fixed view, preserving the default
walking image within the smoke's unchanged-profile tolerance. Continuous
W crossed the west stairs onto the locked upper landing on each backend.
[The audited JSON](receipt.json) retains derived walk data and transfer
totals; private captures and per-URL accounting are not committed.

Both the first ≥5 cm movement and the initial nearby submission were
accounted separately. At each of those cutoffs, both backends counted
**9,432,807 B** of completed local DEV response bodies: 9,432,397 B gzip
and 410 B identity, 106 responses, 32,715,869 B decoded. No known in-flight
response crossed these cutoffs. The DEV module graph and local compression
make this intentionally incomparable with the deployed download budget.
No device presentation times or native FPS were measured.

| Actual software backend | Eastward travel | Climb | Final E | Fixed cells |
|---|---:|---:|---:|---:|
| WebGL2 | 16.60 m | 4.738 m | 65.101 m | 8/8 |
| WebGPU | 16.59 m | 4.735 m | 65.087 m | 8/8 |
