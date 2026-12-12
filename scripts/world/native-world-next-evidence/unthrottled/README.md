# Natural stream-in and encoded cold-start checkpoints

The same QA camera from [the held-control run](../stream-walk/) now uses an
unthrottled local HTTP server. The test does **not** intercept, gate, delay or
rewrite resource requests. It uses a fresh desktop browser context and
disables the local HTTP cache on each navigation. It records one run per
camera/backend, not performance distributions.

| Input | Lock |
|---|---|
| Web source | `80b28fa5ad1f369d42a9a380653b9d3f0ed9e263` |
| Appearance compiler | `aa73326de5a28c2ab458b54b401a08a2bb67fd22` |
| Source map | `84e6b7a96ea00ffe655516219d68446366c33663` |
| QA manifest SHA-256 | `083e2f1265cb01f91211fed63a8051cd0870a3870af0489c0ff9edf32fca45c1` |
| QA site archive SHA-256 (this build) | `828420fa1a2eaa538af0336ce1f4ddafba38aa3883845a3e64a3c3052214df51` |

The fixture adds `camera=seam`; it is not the production archive
`337051db…`. The ground, proxy and model bytes match the pinned manifest.
Use the same [assembly](../README.md#build-inputs-and-local-serve) with the
update above and `--seam-fixture` when staging the ground.

## Reproduce

Point the [loopback server](../../native-world-next-windows/serve.cjs) at
the unpacked QA site. It serves gzip when smaller and otherwise serves the
original bytes. Copy [the Playwright runner](../../native-world-next-unthrottled.mjs)
to a web checkout with `playwright-core`. Supply a recent Chromium with the
SwiftShader features listed in the runner and Pillow for the analyzer.

```sh
NATIVE=/path/to/native-checkout
WEB=/path/to/web-checkout
DEPLOY=/path/to/unpacked-qa-site
OUT=$(mktemp -d)
node "$NATIVE/scripts/world/native-world-next-windows/serve.cjs" \
  "$DEPLOY" "$OUT/port" "$OUT/http.jsonl" &
SERVER=$!
trap 'kill "$SERVER"' EXIT
until test -s "$OUT/port"; do sleep .2; done
export CHROME_BIN=/path/to/chromium
export WORLD_NEXT_ORIGIN=http://127.0.0.1:$(cat "$OUT/port")
export WORLD_NEXT_EVIDENCE="$OUT"
for backend in webgl2 webgpu; do
  WORLD_NEXT_BACKEND="$backend" node "$WEB/native-world-next-unthrottled.mjs"
done
python "$NATIVE/scripts/world/analyze-native-unthrottled.py" "$OUT"
```

## What each signal means

- **First actual movement:** first pose at least 5 cm away horizontally
  after trusted W keydown. **Initial surroundings ready:** initial ground and
  model already attached and all expected initial stream entries resident
  with no pending/failed entry. For W1 this reconciles the ground, bookshop,
  two proxy blocks, manifest and the two Basis resources, not just a
  generic `pending = 0`. Seam initially requires only manifest and ground;
  the library is not part of its initial surroundings.
- **First observed visible scene:** first W1 Chromium screencast frame with
  scene contrast after the app starts submitting scene draws. The capture
  interval is variable. The actual first compositor-presented frame or
  display scanout could differ, and the only reported W1 display-like
  timestamp is explicitly a sampled observation. For seam we start the
  capture later, to witness the initially absent library while walking.
- **Response body accounting:** completed same-origin navigation and
  resource entries at each cutoff, using Chromium `encodedBodySize`.
  Reconciled path-by-path to local HTTP Content-Length, encoding and original
  bytes. There were no recorded in-flight responses crossing either cutoff.
  No headers, TLS/frame overhead, remote domain traffic or decoded sizes
  are counted toward the body total. The server journal also contains
  setup manifest verification requests; these are not page ResourceTiming
  entries and are not added. No browser resource body is counted twice.
- **Seam movement:** no camera switch or teleport; W from S≈191 to ≥227 m,
  with the library naturally requested inside its 52 m distance-to-bounds
  radius. A change in the left-hand sky patch corroborates composited
  library pixels. The nearest preceding pose is an approximation, not
  compositor-latched camera metadata.

[Summary](summary.json) · [Local HTTP receipt](http.jsonl)

## Observed result

Chromium 149.0.7827.0, SwiftShader, 960×760, loopback. Times are from
navigation; the first visible W1 compositor sample is not the first submitted
render. Neither is a Windows or Android device measurement.

| Actual backend | W1 first scene submission | W1 first visible sample | W1 first ≥5 cm | W1 initial surroundings ready |
|---|---:|---:|---:|---:|
| WebGL2 | 1,234.0 ms | 2,478.3 ms | 1,410.6 ms | 1,303.8 ms |
| WebGPU | 609.2 ms | 1,972.1 ms | 1,705.3 ms | 1,705.3 ms |

Both cutoff readings on both backends: W1 **2,799,875 B** response bodies
(2,761,074 B gzip + 38,801 B identity, 37 responses, 8,151,975 B decoded);
seam **2,486,950 B** (2,448,149 B gzip + 38,801 B identity, 32 responses,
7,237,953 B decoded). They are equal here because the same responses had
completed at the two separately recorded milestones. The library payload
arrived after these seam cutoffs: 33,459 B gzip vs 128,552 B decoded,
plus the two separate Basis requests (262,788 B gzip total). Neither the
later library nor its decoders were charged to the seam cold cutoffs.

| Actual backend | Library requested at S | Resident at S | First sampled west eave at S | Still walking through S |
|---|---:|---:|---:|---:|
| WebGL2 | 216.946 m | 217.205 m | ≈219.155 m | 227.127 m |
| WebGPU | 216.940 m | 217.199 m | ≈217.589 m | 227.077 m |

[WebGL2 W1](webgl2/W1/first-scene.png) ·
[WebGL2 seam before](webgl2/seam/before-library.png) / [visible](webgl2/seam/library-visible.png) ·
[WebGPU W1](webgpu/W1/first-scene.png) ·
[WebGPU seam before](webgpu/seam/before-library.png) / [visible](webgpu/seam/library-visible.png).

One run per cell; no conclusion about GPU/GL device speed ordering, native
frame rate, production CDN compression, or readiness of the later lighting
candidate.
