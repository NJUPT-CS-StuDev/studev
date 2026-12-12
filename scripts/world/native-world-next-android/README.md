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

### Short device attribution calibration (prepare offline, run only on an authorized target)

This mode identifies which compositor stream is worth scoring later.
It is a **diagnostic capture, not M1 FPS**. It needs an authorized Android
12+ phone, the pinned production scene archive, and the disposable
probe APK. It never requires production signing. The emulator path
remains a separate check.

1. Produce the disposable APK on the SDK build computer without ADB:
   `node android-webview-smoke.mjs SITE_TAR_GZ SHA256 NEW_OUTPUT_DIR --build-only`.
   The resulting `probe.apk` and `site.json` pin the archive and
   manifest. Keep those locks with the device receipt. The probe package
   is `dev.studev.worldnext.smoke`, not the installed production app.
2. When the owner has set aside the target, serve that exact verified
   static archive on loopback. The existing
   [local receipt server](../native-world-next-windows/serve.cjs) accepts
   `DIST READY_FILE HTTP_JSONL` and writes the port to `READY_FILE`.
   Bind it only to localhost and use a free forwarded port on the target.
   Install only the disposable probe package (stop if a package with
   that name already exists; do not overwrite). Below `$serial` must
   explicitly name the authorized device; use the same isolated port for
   laptop and device.

   ```sh
   adb -s "$serial" install probe.apk
   adb -s "$serial" reverse --no-rebind "tcp:$port" "tcp:$port"
   adb -s "$serial" shell am start -W -n dev.studev.worldnext.smoke/.PreviewActivity \
     --es camera W1 --ei port "$port" --ez attribution true
   ```

3. Wait for **Start attribution**. Start the 12-second Perfetto capture,
   then tap once as it starts. This trace captures graphics /
   FrameTimeline and the probe's phase markers. It does not record
   screenshots or touch logs. System graphics events can include
   other surface names; keep the trace private and avoid notification
   overlays or app switches. Use a fresh device-side path.

   ```sh
   adb -s "$serial" push attribution-perfetto.pbtxt /data/local/tmp/world-attribution.pbtxt
   adb -s "$serial" shell perfetto --txt -c /data/local/tmp/world-attribution.pbtxt \
     -o /data/misc/perfetto-traces/world-attribution.pftrace
   adb -s "$serial" pull /data/misc/perfetto-traces/world-attribution.pftrace .
   adb -s "$serial" exec-out run-as dev.studev.worldnext.smoke cat files/W1-attribution.json > W1-attribution.json
   ```

   The first window (`wvattr.world`) is a warm W-key replay on the
   visible W1 canvas, checked by a real ≥5 cm pose change. It is
   synthetic input, not touch acceptance. The second (`wvattr.shell`)
   is a native repaint in the same Activity with the WebView hidden.
   The visibility transition is outside both windows. It is a
   shell-only **negative control**, not an attempt to measure a frozen
   visible WebView. Missing marker, insufficient motion or lost focus
   makes the attempt unusable. Retain raw trace and receipt.
4. Discover the phase markers and raw display evidence offline:

   ```sh
   trace_processor query --format csv -f attribution-phases.sql world-attribution.pftrace > phases.csv
   python check-attribution-phases.py phases.csv W1-attribution.json
   python export-frametimeline.py world-attribution.pftrace ./world-attribution-diagnostics
   ```

   The checker requires one closed, nonoverlapping marker of each
   kind on the same process and a usable host receipt; still confirm
   that both fall inside complete trace coverage. Reject incomplete markers
   or relevant loss. The Activity times are supplemental; anchors and
   actual display slice times must use the same normalized trace clock.
   Compare the positive visible world frame chain with the shell-only
   negative control. If a raw FrameTimeline app token represents both
   WebView and native chrome, it cannot establish world ownership.

If needed, repeat this calibration with `--ez browserTrace true`.
The optional provider tracing controller writes `files/W1-browser.json`
asynchronously once the phases have ended. Wait for it to finish writing
before pulling it (a missing/empty export or truncated stream is not
success). It may expose `wvattr.world.begin` / `wvattr.world.end` User
Timing anchors and compositor frame/flow IDs. Actual provider events
and joinability must be checked, not assumed. Qualify a matching
WebView producer + frame/lifetime → specific host or SurfaceFlinger
surface frame → actual display token; never infer that chain from
nearest timestamps, a phase marker, visual-state callback, RAF,
or generic Chromium presentation feedback. A device with only the
shell link is **unverified**. Optional browser tracing is for
attribution only; do not enable it for a scored performance run.

After artifact readback, stop only the temporary package, remove only
the owned reverse mapping and temporary files, and uninstall the
probe only if installed by this run. Keep device traces private; only
publish a reviewed receipt. Offline compiler/config checks do not
prove physical device compatibility or capture quality.

Offline reproduction: `python test-attribution-phases.py` covers incomplete,
duplicate or overlapping windows, a process restart, and a bad host receipt.
The [synthetic trace textproto](fixtures/attribution-phase.synthetic.textproto)
contains a probe process and two ATrace begin/end pairs only. Encode it as
`perfetto.protos.Trace` from the official Perfetto v59.1
`protos/perfetto/trace/perfetto_trace.proto`, and run
`attribution-phases.sql` and `check-attribution-phases.py` against the
[synthetic host receipt](fixtures/attribution-host.synthetic.json).
Expected windows are 1000–1230 ns and 1860–2160 ns, with
`worldAttribution: unverified`. These synthetic clock values only
exercise phase extraction, not real durations. The capture configuration
also parses as the official v59.1 `perfetto.protos.TraceConfig`.
