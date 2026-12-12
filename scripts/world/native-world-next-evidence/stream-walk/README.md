# Stream a non-resident model while walking

This verifies a transition the shorter W1 Windows benchmark did not exercise.
The previous seam smoke deliberately holds all appearance assets until after
both crossings; it tests physical support without appearance, not an asset
appearing during movement. This receipt is a software-Chromium QA fixture,
not Windows WebView2 or Android performance.

- Web: `6667ca12063e78d127059146d7803564ec037871`; no runtime edits.
- Appearance compiler: `aa73326de5a28c2ab458b54b401a08a2bb67fd22`;
  map truth `84e6b7a96ea00ffe655516219d68446366c33663`.
- World v1.0.26 pack SHA-256:
  `ab8dc0e35cd33a131b1f6cb2ad6cb44d9eab1676db806feb4539263198c16ca6`.
- QA manifest SHA-256:
  `083e2f1265cb01f91211fed63a8051cd0870a3870af0489c0ff9edf32fca45c1`.
- Real checkpoint payload: `library-sw.glb` (128,552 B), SHA-256
  `b9c2336584b629515917b072b22b71108fcb2a1f2b51b59eb993af8554eea282`.

## Repeat

1. Use the pinned inputs and build steps in [the native receipt](../README.md).
   Add `--seam-fixture` to `stage-next-ground.py` and use a clean output
   directory. This adds the QA camera, not new ground or an artificial chunk.
2. Run [the native fixture builder](../../build-native-world-next.sh) on the
   staged assets, unpack its archive, and serve it from localhost. Copy
   [the runner](../../native-world-next-stream-walk.mjs) to the prepared web
   checkout root with `playwright-core` installed. Run:
   ```sh
   CHROME_BIN=/path/to/chromium WORLD_NEXT_ORIGIN=http://127.0.0.1:4368 \
     WORLD_NEXT_EVIDENCE=/tmp/world-next-stream-walk \
     node ./native-world-next-stream-walk.mjs
   python /path/to/native-checkout/scripts/world/analyze-native-stream-walk.py /tmp/world-next-stream-walk
   ```
   The analyzer uses Pillow and reads the raw screencast PNGs and trace JSON.
3. A fresh context starts at S≈191 m on the north approach of `仙林/way/0490`
   in walking mode. Press W continuously south across S=192 (no camera
   switch or teleport). Once the live pose enters the model's 52 m bounding
   box radius at S≈216.846 m, the real loader requests the only appearance
   asset on this path. Parking the one request at the transport layer
   preserves its URL/hash and leaves the actual ground, renderer and walker
   running. In the control keep it held; in the test resume at S≥219 m.
   Keep W held until S≥227 m in both runs.

Request interception, HTTP response, successful local scene attachment and
browser-compositor capture are separate signals. Attribution of the loaded
counter to the library is valid here only because the script rejects any
other appearance request and verifies the received bytes. The mutation
marks observation of that frame's attachment (after the synchronous main
loop returns), not GPU presentation. The compositor evidence is sampled by
CDP screencast, not a display scanout; report the first *observed* visible
sample, not the exact first displayed frame or an FPS estimate.

## Observed result

Chromium 149.0.7827.0, SwiftShader WebGL2, 960×760 localhost, one fresh
withheld control and one fresh release run. The request was first intercepted
at S≈216.857 m in the release run, not at the nominal S=192 ground seam.
W stayed down through S≈227.123 m. The timestamps below are from
[the receipt](summary.json); distances at compositor samples are estimated
from the nearest preceding browser pose.

| Event | S coordinate | Time from request interception |
|---|---:|---:|
| Library request intercepted | 216.857 m | 0 ms |
| Hold released | 219.108 m | 1,980.4 ms |
| HTTP 200 observed | — | 1,992.0 ms |
| Scene attach marker (loaded 0 → 1) | 219.498 m | 2,742.6 ms |
| Last sampled frame with sky still visible | 220.191 m | 3,518.8 ms |
| First matched sample with the west library eaves visible | ≈221.361 m | 5,070.8 ms |
| End of held W | 227.123 m | 14,327.4 ms |

The sky patch changes by >32 levels in 28,929 of 29,000 RGB pixels when
the library appears; the withheld control, within 0.562 m along the same
track at that sample, still shows sky. The largest successive height
change in the release run was 17.4 mm. Ground was fetched once, with no
duplicate asset URLs; all data were served locally without compression.
The initial intercept hold and variable software/compositor capture
latency are part of this experiment. In particular, the 2.328 s from attach
marker to first observed visible sample is **not** a display or production
streaming latency measurement.

[Before](before.png) · [First observed visible](first-observed-visible.png) ·
[Withheld control](held-at-matching-pose.png) · [Released trace](released-trace.json) ·
[Withheld trace](held-trace.json)
