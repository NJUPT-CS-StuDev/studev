# Windows /world/next/ capture

Use Windows PowerShell 5.1 x64 STA with a local WebView2 SDK (default 1.0.3719.77), Node 24, and Python 3 for the summary. Run on an interactive, unobstructed desktop. Keep the benchmark window visible and untouched. The suite creates a separate temporary WebView2 profile for each cell. It needs no GPU flags, public deployment, native app modification, or screen-wide capture.

1. Stage the P17 Astro preview with the matching P14 checkpoint and continuous ground per the web branch. Archive the static root with `world/next/index.html`, `world/next/assets/manifest.json`, the verified assets, and matching `_astro` files. Use a trusted archive; supply its independently pinned hash and the manifest hash.
2. From this folder: `powershell.exe -NoProfile -STA -File run.ps1 -SiteArchive SITE.tar.gz -ArchiveSha256 HASH -ManifestSha256 MANIFEST_HASH -WebSha WEB_SHA -PilotSha PILOT_SHA -Output NEW_DIRECTORY`. The host serves only a local loopback origin, with gzip level 6 when smaller; there is no network latency simulation. A single cell can be rerun with `-Cases W1-webgpu`.
3. With all four cells in the directory, run `python analyze.py DIRECTORY`. The script cross-checks the backend, manifest, spawn, visibility, errors, trace integrity, path movement, and server/browser body-byte totals. Exit without a summary means the audit failed.

Timing details:

- W1/P4 are the walking spawns selected by the page, not the separately lit P14 art capture or an overhead camera. The rider settles onto the page's support geometry. `observe.js` is registered at document creation, observes the actual post-render `data-eye` attribute, and only drives normal page key handlers. It never substitutes a scene, animation loop, renderer or physics result. The isolated replay suppresses unrelated physical clicks and key input inside the test page, not OS controls. A real WebView2 JPEG is captured during warm-up, outside the timing windows.
- Each cell uses a cold profile and no-store responses. The clock starts at the document's navigation time origin (WebView2 already initialized, not application launch). First scene presentation is the first compositor frame submitted after the post-render marker with a matching display event. Appearance may continue attaching later. The separate stream milestone is the first presentation after the last initial warm-up block-state change, not the first time pending goes to zero.
- Trace categories: `benchmark` and `blink.user_timing`. Raw system-wide logs and unrestricted traces are **not** in this package. `extract.cjs` keeps only test marks, display timestamps and per-renderer frame timing/state records. For each window, count distinct renderer `STATE_PRESENTED_ALL` timestamps from `SwapEndToPresentationCompositorFrame` that match `Display::FrameDisplayed` exactly. Exclude partial and dropped records; do not double count concurrent compositor stages. FPS is this count divided by the precise window duration. Median, nearest-rank P95, and worst are differences between consecutive accepted timestamps wholly inside the window. This measures Chromium presentation feedback, not optical panel scanout. The page's separate render callback count is not used as FPS.
- After a five-second warm-up, hold each spawn still for ten seconds. W1 then uses S for six seconds, W for six seconds at the existing heading. The page's own Rapier walker supplies sampled positions; path length is the sum of horizontal steps, not key duration times advertised speed. Verify distance and endpoint repeatability across backends.
- Encoded bytes mean successful HTTP response bodies, excluding request and response headers. `atFirstRender` is the Resource Timing snapshot available to the callback, which can lag completed requests. `atFirstPresentation` uses response-end timestamps from the final timeline. `total` is the audited server sum; `resourceTimingTransferEstimate` includes the browser's estimated overhead. These are local scene costs, not a formal production-network or campus-wide gate. One sample per cell is not a confidence interval.

## Native replay: original layout vs full viewport

This test-only entry point compares the pinned layout review pair
`80b28fa` → `92f932a` on **exactly one scene pack**. It is not a new layout
approval, a release or a proxy for M1 device measurements. Use the two
production builds described in [the independent review](../native-immersive-review/README.md);
not the lighting DEV build, a staging/production URL, or a seam fixture.
From the respective build dirs, archive the contents of each `dist`:
`tar -czf /path/to/layout-base.tgz -C dist .` (repeat for head). Archive
layout is checked, hashes for all scene payload files must agree, and each
run checks its supplied archive digest again. Archive digests identify
the actual builds used; record the corresponding clean checkout SHAs when
building them.

Windows: on the authorized target with the desktop unlocked, stable
display settings, the same power mode and no concurrent GPU work, use
64-bit Windows PowerShell, Python 3, Node, WebView2 and the same SDK as
above. Choose native client pixel dimensions that fit within the display
working area, leaving room for the host frame. Do not resize or interact
with the host while it runs.

```powershell
powershell.exe -STA -NoProfile -File .\run-viewport-matrix.ps1 `
  -BaseArchive C:\evidence\layout-base.tgz -HeadArchive C:\evidence\layout-head.tgz `
  -Output C:\evidence\viewport-device-01 -ClientWidth 1440 -ClientHeight 900 -Blocks 2
```

Use `-Cases W1-webgl2 -Blocks 1` to qualify the setup first. Each block
runs ABBA under one condition and BAAB under the other; the next block
reverses both the condition order and each condition's layout order.
Every camera/backend sample navigates with a fresh WebView2 profile.
`plan.json` is written before the first capture. The default four cases
include W1 and P4 stationary on both forced backends and the same W1
6 s S / 6 s W walk. Renderer backend fallback is not scored. Matrix
captures omit in-band screenshots; collect them separately if needed.

- **Natural:** the real product layout, no canvas CSS override. The actual
  head canvas must fill the WebView viewport, and its buffer must be
  larger than the base. Record both buffer sizes and CSS rectangles,
  viewport, DPR, Windows DPI, runtime/SDK version and power state.
- **Matched:** both canvases are set to 480×270 **CSS pixels** by the
  preload, without changing the shipped bundle. Their actual buffers
  must match at the renderer's normal DPR cap, and the entire canvas
  must be visible. Both conditions wait for the renderer-sized buffer,
  not the canvas default 300×150. The natural case includes aspect
  ratio and framing changes, so do not infer a pure per-pixel cost
  from the difference.

The existing WebView2 trace filter is the timing source; RAF/eye updates
are input/pose evidence only. `viewport-report.json` contains per-run
first compositor presentation after the scene marker, the existing
nearby-settled presentation estimate, download body bytes as of
presentation and at steady state, stationary / walk median, P95 and
worst interval, and head-minus-base paired deltas by condition. Body bytes
are local gzip/identity and cross-checked against the loopback server
receipts, not CDN bytes. W1 also records the first confirmed 5 cm movement
**after the warm walk begins**; that is not cold-start input latency.
Trace loss, focus loss, mismatched sizes or device metadata, missing
samples, and response/body accounting mismatches invalidate the report.
Do not silently discard invalid runs or infer optical scanout.

Linux can validate the archives and report logic and exercise the same
DOM observer against the two exact browser builds; it cannot run the
WinForms WebView2 host. Android does not use this WinForms runner.
No simulator or cloud-browser number satisfies the M1 hardware gate.

The locked production-build [browser preflight](viewport-browser-preflight.json)
verified all eight initial buffer/backend combinations at 960×760 CSS,
DPR 1.25: natural baseline 1147×588, full viewport 1200×950, matched
600×337 on both. This contains no frame-rate claim. Run
`python test-viewport-matrix.py` for the eight archive/pairing checks.
