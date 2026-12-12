# Windows WebView2 graphics capability receipt

Run: 2026-12-12 18:05–18:06 UTC, interactive Windows x64 build 26300,
WebView2 Runtime **158.0.4370.61**, SDK 1.0.3719.77. A standalone visible
WinForms WebView2 hosted the **unchanged P17 probe page** at
`/world/next/probe/` over trusted loopback. No GPU flags, certificate bypass,
public deployment, standalone Edge browser, or production StuDev host.
The page verified a secure context without requiring COOP/COEP or SAB.

| Mode | Actual backend | Status | Submitted / 10 s | Submissions/s | p95 interval | Original evidence |
|---|---|---|---:|---:|---:|---|
| Default | WebGPU | complete | 592 | 59.20 | 17.1 ms | [PNG](auto.png) · [JSON](auto.json) |
| Forced WebGPU | WebGPU | complete | 598 | 59.90 | 17.0 ms | [PNG](webgpu.png) · [JSON](webgpu.json) |
| Forced WebGL2 | WebGL2 | complete | 601 | 60.00 | 17.1 ms | [PNG](webgl2.png) · [JSON](webgl2.json) |

Page visible/focused in all three runs. Client and PNG: 1280×800 physical
pixels. At DPR 2.5 the viewport is 512×320 CSS px; the probe caps its
draw-buffer scale at 1.5, so all three draw buffers were 768×480 pixels.
The images are WebView captures, not desktop screenshots. The Rapier
ball made contact and settled at y≈0.250 m in all three runs. A separate
WebGL2 context reported ANGLE/D3D11 on NVIDIA GeForce RTX 5060 Laptop GPU;
the WebGPU adapter identity was not measured for the active WebGPU device.

These numbers are one 2 s warm-up + ~10 s submission sample per mode,
**not displayed FPS, campus FPS, a cold-start result, or an M1 gate**.
No forced automatic fallback test: default selected WebGPU; WebGL2 was
verified by explicit selection. Android and the full campus scene remain unmeasured.

## Reproduce

- Web source: `twin-world-three-web@4e774615129e4d6d1ba289f69b4dddd01c927a8c`.
  Use Node 24.24.0 and dependencies installed from its package lock.
- From the native checkout, run
  `scripts/world/build-windows-webview-probe.sh WEB_CHECKOUT FULL_WEB_SHA OUTPUT_TAR_GZ`.
  This builds only that Astro route from the exact web sources. Rebuild
  verified all four served files byte-identical to [site-files.json](site-files.json).
  The original transfer archive and the canonical rebuild archive can differ
  in tar metadata. Pin the SHA of the archive actually transferred.
- On interactive Windows x64 with Node and the WebView2 SDK, run
  `powershell.exe -NoProfile -STA -File windows-webview-probe.ps1 -SiteArchive ARCHIVE -ArchiveSha256 SHA256 -WebSha FULL_WEB_SHA -Output NEW_DIRECTORY`.
  The loopback server is temporary, the WebView profile is isolated, and the
  production app is untouched. Keep the probe window visible while sampling.
- [Host](host.json) · [Provenance](provenance.json) ·
  [WebGL2 adapter hint](adapter-hint.json).
