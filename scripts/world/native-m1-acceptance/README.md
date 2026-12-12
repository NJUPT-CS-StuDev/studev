# M1 Android / Windows device acceptance receipt

This is a native **evidence intake**, not an automated release or a
change to the existing M1 gates. The current real Windows preview,
emulator checks and synthetic trace tests are preparation, not M1.
Do not collect a new trace on a device or merge a candidate with this
checklist. The review owner must still inspect raw evidence, map
feature parity, visual holdouts and the rest of the release rules.

## Freeze before scheduling devices

| Owner / item | Lock in the shared run plan |
| --- | --- |
| Runtime + appearance | Exact StuDev web SHA, manifest and published scene archive SHA-256, and SHA-256 of the reviewed **whole M1 route** contract (South Gate to South-1), including protocol, ordered positions/lane legs, streaming boundaries and endpoint. W1/P4 or the teaching-court slice are diagnostic controls, not the full route. |
| Windows | Real WebView2, stable native window, display/DPI, actual CSS viewport/DPR and buffer, provider/runtime, adapter/driver, power mode, refresh rate; record exact hardware/OS build. |
| Android | Named midrange physical phone, real system WebView, OS/provider and SoC, display/insets, DPR/buffer, orientation and power/thermal state. Keep temporary shell calibration and physical scored runs separate. |
| Common | Same app page and pinned build/scene; lock lighting/time context and native viewport per device. Record requested and observed backends separately. Auto on each client; forced WebGL2 and WebGPU where supported, not substituted for Auto. Record unsupported reasons separately; do not force unsupported paths or equate API presence to a visible world. |

Plan case IDs separate backend/device/viewport and delivery scope. Run
fresh cold profiles or equivalent verified cold startup at least three
times for each case. Use the same deliberate warmup and at least 60 s
of the locked route for scored cadence. Record anomalies; don't discard
failed runs to create three good ones. Keep optional camera/pose QA
controls separate from the release route. For a product comparison,
pin the baseline independently and keep absolute time, device and
route comparable; this intake doesn't compute non-regression.

## Separate the measurements

- **Cold first frame:** host navigation to first proven compositor
  presentation of visible textured world with walkable spawn geometry.
  A script marker, RAF, blank canvas, capture wrapper or UI redraw
  does not qualify.
- **Input and readiness:** record the actual key/touch receipt and first
  verified 5 cm planar motion on the cold boot clock; report both
  navigation-to-motion and input-to-motion. Record initial nearby
  readiness separately. Warm walking onset is not cold startup. On a
  repeat of the WebGPU slowdown, keep trigger timestamp, active backend,
  actual buffer, cold-lock and the first displacement evidence in each
  sample; don't let a faster render-submission milestone hide it.
- **First download:** reconcile completed **encoded HTTP bodies**
  with the delivery ledger. Preserve totals at first actual scene
  present, first motion, nearby-ready and the declared initial-download
  cutoff after essential nearby assets are ready. Include required shell,
  scene, map and decoder payloads; capture the settled initial window
  before counting unrelated route streaming, and preserve later route
  totals separately. Unencoded bytes, headers/Resource Timing overhead,
  cached bytes and transfer estimates are not encoded bodies. HTTPS
  release or reviewed release-equivalent delivery is required to put
  this total against the release budget. A cold loopback profile is
  useful for diagnosis, not CDN measurement.
- **Cadence:** timestamp distinct *world content* presentations, not
  draw calls, repeated shell frames, or synthetic feedback. Windows:
  matching WebView2 Chromium compositor and display evidence (or a
  proven ETW join). Android: verified WebView producer/lifetime to
  surface and actual display token, with a separate
  [attribution control](../native-world-next-android/README.md),
  full coverage and no relevant trace loss. Preserve present gaps,
  record stationary control separately, and do not count multiple
  layers of one display token as multiple world frames.
- **Numbers:** report median, nearest-rank P95, worst present-to-present
  interval and worst continuous 10-second update rate. This runner checks
  the existing desktop ≤5 s, Android stable ≥30 fps and first-download
  ≤30,000,000 bytes requirements. Mark unverified when evidence isn't
  attributable; don't give it a zero or a passing estimate.

## Intake format

```sh
python check-receipts.py plan.json receipts.json
python test-check-receipts.py
```

Both JSON files use `schema:1`. The plan has `scope:"m1_native"`,
`lock:{webSha,manifestSha256,sceneArchiveSha256,routeSha256}`, and
`cases` with `{id,platform,deviceKey,requested,actual,viewportCss,buffer,delivery}`.
Hash fields are lowercase hex (web commit is 40, the other hashes 64).
The two dimensions are width/height integer pairs. `deviceKey` is an
operator-selected label, not a hardware serial. Delivery is
`release_https`, `release_equivalent_https` or `loopback_fixture`.
Never fill missing locks with an M0 branch.

A receipt bundle is `{schema:1,runs:[...]}`. For every attempted scored
run include:

- Case/provenance: `caseId`, distinct `captureId`, `hostKind:"physical_device"`,
  `evidenceKind:"m1_native_device"`, complete `lock`, `platform`, `deviceKey`,
  `deviceClass` (`desktop` or `midrange_phone`), `osBuild`,
  `providerVersion`, `deviceReceiptSha256` (fingerprint/power/thermal/
  refresh and scale reviewed separately), `requested`, `actual`,
  `viewportCss`, `buffer`, `delivery`, `coldCache`; an HTTPS staging
  case also needs the reviewed `deliveryEquivalenceSha256`.
- `display:{source,traceLoss,coverage,visibleWorld,traceSha256,witness}`:
  `webview2_world_display_join` or `surfaceflinger_webview_display_join`,
  `none` for verified loss state, `complete` coverage, and a trace
  annotation or query reference establishing actual world presentation.
- `startup:{navigationNs,firstWorldPresentNs,firstInputNs,firstMoveNs,
  nearbyReadyNs,downloadCutoffNs,firstMoveMillimeters}`: one normalized
  device trace clock, not laptop or wall-clock time.
- `network:{basis,ledgerSha256,atFirstPresentBytes,atFirstMoveBytes,
  atNearbyReadyBytes,firstDownloadBytes}`, with
  `basis:"reconciled_encoded_body"`. Totals must reconcile and not
  decrease as cutoffs advance.
- `walk:{startNs,endNs,routeVerified,evidenceSha256,presentNs}`: route
  markers on the trace clock, route/pose/continuity result, and sorted
  unique actual world presentation timestamps in that scored window.
  Cadence evaluates all continuous 10-second subwindows inside it
  including the idle gaps (count on `(t,t+10s]`).

The check validates declarations, identity consistency, and timing
arithmetic. It does not prove the device, validate private artifacts
from their hash strings, or establish the active backend on its own.
Review the raw artifacts and signatures in private; do not pass
rewritten summaries as source traces. Exit 2 means at least one case is
incomplete, unverified or out of the specified bounds. Zero means ready
for human review of **native evidence**, not publish authorization.
The tests read the existing real old Windows and Android emulator
receipts and the synthetic host receipt as negative examples. The
positive schema fixture is arithmetic unit-test data only; it is not
a checked-in device receipt.
