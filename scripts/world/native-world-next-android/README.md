# Android emulator: world preview smoke

This is a temporary Android WebView app, not a change to the production
client. It checks the same static route used on Windows in the default
renderer mode. There is deliberately no frame-rate or timing collection.

On a free Windows interactive test seat with Node 22+, JDK, Android SDK
build-tools 36.0.0, platform android-36, an existing test AVD and
`ANDROID_HOME` set:

```text
node android-webview-smoke.mjs SITE_TAR_GZ SHA256 NEW_OUTPUT_DIR studev-2
```

Use the exact trusted archive with `world/next/index.html` and
`world/next/assets/manifest.json`. The script verifies the archive hash,
starts a single read-only emulator with a disposable debug APK, serves
only that folder via device loopback and adb reverse, and writes a receipt
and the app window's PixelCopy PNG per camera. It does not use a JS bridge
or modify the browser engine's feature flags. The test reads the page's
own `data-backend` and `data-eye` markers after rendering, checks a visible
secure page, walking mode and a nonempty canvas, and waits for a WebView
visual-state callback. Only if the automatic selection fails does it retry
with explicit WebGL2. A successful emulator result is not a physical-phone
performance claim. No private signing key or prebuilt APK is needed.

For the explicit host-GPU comparison, append `host` after the AVD name.
Keep its results separate from default. The JSON's `loaded` field refers
to DOM/renderer markers; check the real device-display PNG before
marking the scene visible. The default emulator run in this receipt is
the negative example. Only the isolated emulator GPU mode changes.

## Offline: count presented world updates, not host refreshes

Separate from the emulator smoke above. Given a normalized JSON receipt
for **one** static or walking window, the offline scorer requires a
positive link from a distinct WebView content-frame sequence to an actual
SurfaceFlinger display frame on the selected physical display. It is
not a raw Perfetto trace extractor, a startup test, or a release verdict.

```sh
python presented-frames.py fixtures/feedback-with-shell-repeat.json
python test-presented-frames.py
# When a device-specific capture and audited export exist:
python presented-frames.py device-evidence.json --trace capture.perfetto-trace
```

The committed synthetic case has new content at 0 and 50 ms. The shell
recomposites the old content at 16.667 ms; Chromium feedback alone at
33.333 ms supplies no display join; the 50 ms join is repeated in the
export. The expected output is two content updates, one 50 ms interval,
one feedback-only frame and zero **proven** drops. An explicitly dropped
frame has its own regression. Trace loss or unproven attribution yields
`unverified`, no rate/percentiles, and exit 2. Synthetic success is
`fixture_pass`, never device evidence.

### Normalized export contract (schema 1)

- `window`: `phase` (`static` or `walk`), `startNs` inclusive and
  `endNs` exclusive. Fix these using synchronized phase events before
  reading timing results. Use one monotonic trace clock. Preserve
  lead-in frames, which distinguish a first update from a retained frame.
- `capture`: `startNs` / `endNs` (exclusive at end), `clock: trace_ns`,
  `coverage: complete` only with coverage of the relevant sequences
  and layer lifetime, `loss: none` only after checking the selected
  trace's loss statistics. Unknown/missing is not clean. For device scope,
  supply the raw trace SHA-256, actual WebView provider/version and the
  versioned exporter identity (`traceSha256`, `webViewProvider`,
  `extractor`); the command verifies the raw trace hash.
- `content`: lock a real `displayId`, `layerId`, trace process instance
  `ownerUpid` and surface lifetime `generation` as strings, not a layer
  label or reusable PID. Set `role: world` only after a short positive
  canvas-change capture and negative shell-only change control; preserve
  distinct trace/query references in `worldChangeWitness` and
  `shellControlWitness`. If WebView draws inside the app surface, an
  audited WebView-frame → host-buffer → actual-display token chain can
  qualify the world frame, but the host buffer alone cannot. If a usable
  chain is unavailable, report unverified.
- `displays`: entries include `id`, `token`, actual presentation
  `timeNs`, and `source: sf-actual-display` only with evidence of actual
  display presentation. Never put expected, submit, latch or Chromium
  feedback timestamps into this table. Preserve trace slice/token IDs in
  the export or accompanying extraction record.
- `surface`: repeat the locked layer/process/lifetime, source
  `timeNs` and a stable `frameId` for a **new content frame**, not the
  recyclable graphic-buffer slot/ID or host repaint counter. A `joined`
  row has `displayId`, `displayToken`, and proof source `sf-layer-join`
  or `sf-webview-chain`. Use `dropped`/`sf-explicit-drop` only for a
  proven SurfaceFlinger drop. A renderer-only `feedback` row cannot
  establish presentation or a drop. Reuse the same `frameId` when
  an unchanged world frame is recomposited. Do not synthesize a join
  by choosing the nearest timestamp.

Frame times are between confirmed updates; repeat rows do not shrink
gaps. P95 is nearest-rank. The summary reports the count over the
entire marked window and separately the interval rate between first
and last confirmed updates. Neither silently fills missing intervals
nor assumes a refresh rate. For unverified windows, counts are
diagnostics, not FPS. A device report marked `attributed` depends on
the upstream export having verified the capture and cited its anchors;
it is not an automatic 30 fps or M1 sign-off.

See [Perfetto FrameTimeline](https://perfetto.dev/docs/data-sources/frametimeline)
for actual vs. expected frames and
[Perfetto trace loss](https://perfetto.dev/docs/concepts/buffers#detecting-data-loss)
for writer packet loss and buffers overwritten/discarded. A
[Chromium WebView path](https://chromium.googlesource.com/chromium/src/+/dcc13dad0d15cbe4b887a417513a569589d72388/android_webview/browser/gfx/hardware_renderer.cc#730)
can synthesize presentation feedback; this is not a claim about which
path the installed phone provider uses. The trace exporter and its
device-specific token chain still need to be qualified against an
actual capture. No emulator performance run is required for this
offline suite.

### Public raw-trace diagnostic export

Use the [official Trace Processor CLI](https://perfetto.dev/docs/analysis/trace-processor)
(v59.1 tested). For a plain Android trace, the exporter first inventories
actual FrameTimeline rows and separately gathers trace-loss counters.
No WebView assertion is needed to run it, and it does not produce an
input receipt for the scorer above.

```sh
python export-frametimeline.py capture.perfetto-trace ./new-evidence-dir
python test-frametimeline.py
```

`actual-frames.csv` keeps raw slice / process / token fields, explicit
drop states, unresolved and ambiguous joins, and the matched display
slice/time candidate where there is exactly one eligible SurfaceFlinger
row. Display candidates come from actual closed SurfaceFlinger display
slices, not the app's slice end or the expected timeline. In the tested
parser, display rows had a null surface-token sentinel; the test suite
also covers the documented zero sentinel. Rows from different layers
may connect to the same display token; they are not separate display
updates. This CSV cannot establish the physical-display ID, WebView
content-frame identity, or provider-specific composition chain on its
own.

`loss-counters.csv` preserves trace-wide counters including writer
packet loss and overwritten/discarded buffers. Missing standard
counters, positive counters and no loss indicated are distinct.
Even entirely zero counters do not establish coverage or layer
attribution for a scored window.

The [public replay receipt](fixtures/frametimeline-public-receipt.json)
pins the two Google Perfetto suite fixture URLs and SHA-256 values;
download each `fixtureSource`, verify `traceSha256`, and run the export
above. On `webview_jank.pb` the parser produced 1,031 rows, including
309 eligible display candidates and 720 surface-to-display token joins.
On `android_startup_real.perfetto_trace` it produced 2,028 rows, 519
eligible display candidates, 1,504 token joins, and two explicit drop
rows. All counts are diagnostics (not world frame counts), both
attributions remain unverified, and neither emits scene FPS.
