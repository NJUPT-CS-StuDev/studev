# v0.2.1 overview A/B handoff

This test does not modify or publish either build. Build StuDev **ca7e73b**
(baseline, raster overview) and **911b245** (candidate, tilted 3D overview
and daylight fill) as separate production sites. Use the released v0.2.1
archive in both: source **c9836e9**, **3,144,182 B**, SHA-256
`af077d3cf5f58a68e6a4ba74d8f2812d0719a2144ca8f787c2b058d12de74966`.
The two sites must return the same manifest bytes, SHA-256
`cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`.
Do not use the teaching-building candidate or an unmatched CDN edge.

Serve each unmodified build at a separate origin under identical headers,
content encoding and network conditions. Use a secure context (HTTPS or
device loopback); fetching an HTTPS skin over plain LAN HTTP is not
equivalent to production. Keep viewport, scale, GPU and thermal/power
settings the same within one run. Verify hardware rendering on the test
device; fail rather than silently falling back to a different backend.
Use one foreground browser with no parallel runs on the device.

On an authorized Windows test device with Chrome installed:

```powershell
$env:CHROME_BIN='C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:WORLD_AB_BASE='https://baseline.example/world/next/'
$env:WORLD_AB_CANDIDATE='https://candidate.example/world/next/'
$env:WORLD_AB_MANIFEST='cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be'
$env:WORLD_AB_BACKEND='webgl2'
$env:WORLD_AB_SITE='same network and encoding, production builds'
$env:WORLD_AB_GPU='actual adapter and driver from device diagnostics'
$env:WORLD_AB_DEVICE='physical device, OS/device configuration'
$env:WORLD_AB_OUT='C:\Temp\world-overview-ab'
node scripts/smoke/world-next-overview-ab.mjs
```

Run again with WebGPU if the hardware/browser supports it. For an
authorized CDP target set `WORLD_AB_CDP` to its HTTP or WebSocket endpoint
instead of `CHROME_BIN`. Only use a target on which a clean browser
context can be created. If the actual app WebView cannot create clean
CDP contexts, perform the same route manually there and label it a
separate platform smoke test. A Chrome run is not WebView2 or Android
system WebView certification.

Every sample opens a fresh browser context, uses the South Gate public
start, sends a trusted W input until 0.10 m of displacement, switches to
overview, waits for the raster or all 239 geometry entries and 38 attached
tree tiles as appropriate, and checks return to the walking position
within 25 mm horizontally. Four A/B pairs alternate order by default.
Receipts retain timeouts and record raw metrics per run. Report separately:

- Navigation to first runtime frame marker and W dispatch to displacement.
- Early walk and overview **browser rAF** intervals; not GPU timestamps or
  a replacement for the native hardware/thermal measurement.
- Click to complete overview. The raster and 3D completion states have
  different payloads: compare user waiting time, not rendered detail parity.
- Actual screenshot and whether the complete 3D view or return was blocked.

No current physical-device timing or release sign-off is implied by the script.
